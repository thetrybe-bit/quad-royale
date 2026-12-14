import Foundation

@MainActor
protocol NetworkClientDelegate: AnyObject {
    func networkClient(_ client: NetworkClient, didChangeConnection connected: Bool, reconnecting: Bool)
    func networkClient(_ client: NetworkClient, didReceive message: ServerMessage)
    func networkClient(_ client: NetworkClient, didUpdateServerInfo info: ServerInfoResponse?)
    func networkClient(_ client: NetworkClient, didEncounterError text: String)
}

private final class WebSocketDelegateProxy: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    var onOpen: ((Int) -> Void)?
    var onClose: ((Int, URLSessionWebSocketTask.CloseCode, String?) -> Void)?
    var onCompleteError: ((Int, Error) -> Void)?
    let generation: Int

    init(generation: Int) {
        self.generation = generation
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol negotiatedProtocol: String?
    ) {
        let gen = generation
        onOpen?(gen)
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        let gen = generation
        let reasonStr = reason.flatMap { String(data: $0, encoding: .utf8) }
        onClose?(gen, closeCode, reasonStr)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let err = error {
            let gen = generation
            onCompleteError?(gen, err)
        }
    }
}

@MainActor
final class NetworkClient {
    weak var delegate: NetworkClientDelegate?

    private(set) var serverAddress: String
    private(set) var sessionId: String
    private(set) var resumeToken: String?
    private(set) var isConnected: Bool = false
    private(set) var isReconnecting: Bool = false
    private(set) var reconnectAttempt: Int = 0
    private(set) var latestServerInfo: ServerInfoResponse?

    private var session: URLSession?
    private var webSocketTask: URLSessionWebSocketTask?
    private var delegateProxy: WebSocketDelegateProxy?
    private var connectionGeneration: Int = 0
    private var intentionallyDisconnected: Bool = false

    private var reconnectDelay: TimeInterval = 1.0
    private let maxReconnectDelay: TimeInterval = 10.0
    private var reconnectTimer: Timer?
    private var pingTimer: Timer?

    private let encoder: JSONEncoder = {
        let enc = JSONEncoder()
        return enc
    }()

    private let decoder: JSONDecoder = {
        let dec = JSONDecoder()
        return dec
    }()

    init(serverAddress: String, sessionId: String, resumeToken: String? = nil) {
        self.serverAddress = serverAddress
        self.sessionId = sessionId
        self.resumeToken = resumeToken
    }

    func updateSessionId(_ newId: String) {
        self.sessionId = newId
    }

    func connect(to address: String? = nil) {
        if let addr = address?.trimmingCharacters(in: .whitespacesAndNewlines), !addr.isEmpty {
            self.serverAddress = addr
        }
        intentionallyDisconnected = false
        reconnectDelay = 1.0
        reconnectAttempt = 0
        reconnectTimer?.invalidate()
        reconnectTimer = nil

        openSocket()
        fetchServerInfo()
    }

    func disconnect() {
        intentionallyDisconnected = true
        reconnectAttempt = 0
        reconnectTimer?.invalidate()
        reconnectTimer = nil
        pingTimer?.invalidate()
        pingTimer = nil
        tearDownCurrentSocket()
        setConnectionState(connected: false, reconnecting: false)
    }

    @discardableResult
    func send(_ message: ClientMessage) -> Bool {
        guard isConnected, let task = webSocketTask else {
            return false
        }
        do {
            let data = try encoder.encode(message)
            guard let jsonString = String(data: data, encoding: .utf8) else {
                return false
            }
            let gen = connectionGeneration
            task.send(.string(jsonString)) { [weak self] error in
                if let error {
                    Task { @MainActor [weak self] in
                        self?.handleSocketFailure(generation: gen, error: error)
                    }
                }
            }
            return true
        } catch {
            delegate?.networkClient(self, didEncounterError: "协议编码失败: \(error.localizedDescription)")
            return false
        }
    }

    func normalizedWebSocketURL(from rawAddress: String) -> URL? {
        var trimmed = rawAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            trimmed = "127.0.0.1:3000"
        }
        if trimmed.lowercased().hasPrefix("http://") {
            trimmed = "ws://" + trimmed.dropFirst("http://".count)
        } else if trimmed.lowercased().hasPrefix("https://") {
            trimmed = "wss://" + trimmed.dropFirst("https://".count)
        } else if !trimmed.lowercased().hasPrefix("ws://") && !trimmed.lowercased().hasPrefix("wss://") {
            trimmed = "ws://" + trimmed
        }

        guard var comps = URLComponents(string: trimmed),
              let host = comps.host, !host.isEmpty else {
            return nil
        }
        if comps.path.isEmpty || comps.path == "/" {
            comps.path = "/ws"
        }
        return comps.url
    }

    func normalizedHTTPInfoURL(from rawAddress: String) -> URL? {
        guard let wsURL = normalizedWebSocketURL(from: rawAddress),
              var comps = URLComponents(url: wsURL, resolvingAgainstBaseURL: false) else {
            return nil
        }
        comps.scheme = (comps.scheme == "wss") ? "https" : "http"
        comps.path = "/api/info"
        comps.query = nil
        return comps.url
    }

    func normalizedHTTPReplaysURL(from rawAddress: String) -> URL? {
        guard let wsURL = normalizedWebSocketURL(from: rawAddress),
              var comps = URLComponents(url: wsURL, resolvingAgainstBaseURL: false) else {
            return nil
        }
        comps.scheme = (comps.scheme == "wss") ? "https" : "http"
        comps.path = "/api/replays"
        comps.query = nil
        return comps.url
    }

    func fetchReplays(completion: @escaping @MainActor ([ReplaySummary]?) -> Void) {
        guard let url = normalizedHTTPReplaysURL(from: serverAddress) else {
            completion(nil)
            return
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 4.0
        req.cachePolicy = .reloadIgnoringLocalCacheData

        let task = URLSession.shared.dataTask(with: req) { data, response, _ in
            guard let http = response as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  let data,
                  let decoded = try? JSONDecoder().decode(ReplaysListResponse.self, from: data) else {
                Task { @MainActor in
                    completion(nil)
                }
                return
            }
            Task { @MainActor in
                completion(decoded.replays)
            }
        }
        task.resume()
    }

    func fetchServerInfo() {
        guard let infoURL = normalizedHTTPInfoURL(from: serverAddress) else {
            latestServerInfo = nil
            delegate?.networkClient(self, didUpdateServerInfo: nil)
            return
        }
        var req = URLRequest(url: infoURL)
        req.timeoutInterval = 3.0
        req.cachePolicy = .reloadIgnoringLocalCacheData

        let task = URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            guard let http = response as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  let data else {
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.latestServerInfo = nil
                    self.delegate?.networkClient(self, didUpdateServerInfo: nil)
                }
                return
            }
            let parsed = try? JSONDecoder().decode(ServerInfoResponse.self, from: data)
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.latestServerInfo = parsed
                self.delegate?.networkClient(self, didUpdateServerInfo: parsed)
            }
        }
        task.resume()
    }

    // MARK: - Internal Socket Lifecycle

    private func tearDownCurrentSocket() {
        pingTimer?.invalidate()
        pingTimer = nil
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        session?.invalidateAndCancel()
        session = nil
        delegateProxy = nil
    }

    private func openSocket() {
        tearDownCurrentSocket()
        connectionGeneration += 1
        let gen = connectionGeneration

        guard let wsURL = normalizedWebSocketURL(from: serverAddress) else {
            setConnectionState(connected: false, reconnecting: false)
            delegate?.networkClient(self, didEncounterError: "服务器地址格式无效: \(serverAddress)")
            return
        }

        let proxy = WebSocketDelegateProxy(generation: gen)
        proxy.onOpen = { [weak self] openedGen in
            Task { @MainActor [weak self] in
                self?.handleSocketOpened(generation: openedGen)
            }
        }
        proxy.onClose = { [weak self] closedGen, _, _ in
            Task { @MainActor [weak self] in
                self?.handleSocketClosed(generation: closedGen)
            }
        }
        proxy.onCompleteError = { [weak self] errGen, error in
            Task { @MainActor [weak self] in
                self?.handleSocketFailure(generation: errGen, error: error)
            }
        }

        let config = URLSessionConfiguration.default
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = 10.0

        let urlSession = URLSession(configuration: config, delegate: proxy, delegateQueue: nil)
        let wsTask = urlSession.webSocketTask(with: wsURL)
        wsTask.maximumMessageSize = 4 * 1024 * 1024

        self.delegateProxy = proxy
        self.session = urlSession
        self.webSocketTask = wsTask

        wsTask.resume()
        receiveNextMessage(for: wsTask, generation: gen)
    }

    private func handleSocketOpened(generation: Int) {
        guard generation == connectionGeneration else { return }
        reconnectDelay = 1.0
        reconnectAttempt = 0
        reconnectTimer?.invalidate()
        reconnectTimer = nil
        setConnectionState(connected: true, reconnecting: false)
        _ = send(.hello(sessionId: sessionId, resumeToken: resumeToken))
        startPingKeepalive(generation: generation)
        fetchServerInfo()
    }

    private func handleSocketClosed(generation: Int) {
        guard generation == connectionGeneration else { return }
        tearDownCurrentSocket()
        if intentionallyDisconnected {
            setConnectionState(connected: false, reconnecting: false)
            return
        }
        scheduleReconnect()
    }

    private func handleSocketFailure(generation: Int, error: Error) {
        guard generation == connectionGeneration else { return }
        _ = error
        tearDownCurrentSocket()
        if intentionallyDisconnected {
            setConnectionState(connected: false, reconnecting: false)
            return
        }
        scheduleReconnect()
    }

    private func setConnectionState(connected: Bool, reconnecting: Bool) {
        let changed = (isConnected != connected) || (isReconnecting != reconnecting)
        isConnected = connected
        isReconnecting = reconnecting
        if changed {
            delegate?.networkClient(self, didChangeConnection: connected, reconnecting: reconnecting)
        }
    }

    private func receiveNextMessage(for task: URLSessionWebSocketTask, generation: Int) {
        task.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self, generation == self.connectionGeneration else { return }
                switch result {
                case .success(let wsMessage):
                    self.handleIncomingPayload(wsMessage)
                    if let activeTask = self.webSocketTask, activeTask === task {
                        self.receiveNextMessage(for: activeTask, generation: generation)
                    }
                case .failure(let error):
                    self.handleSocketFailure(generation: generation, error: error)
                }
            }
        }
    }

    private func handleIncomingPayload(_ payload: URLSessionWebSocketTask.Message) {
        let data: Data
        switch payload {
        case .string(let text):
            guard let encoded = text.data(using: .utf8) else { return }
            data = encoded
        case .data(let raw):
            data = raw
        @unknown default:
            return
        }

        do {
            let decoded = try decoder.decode(ServerMessage.self, from: data)
            if case .sessionReady(let newSessionId, _, let newToken) = decoded {
                self.sessionId = newSessionId
                ClientStorage.saveSessionId(newSessionId)
                if let newToken {
                    self.resumeToken = newToken
                    ClientStorage.saveResumeToken(newToken)
                }
            }
            delegate?.networkClient(self, didReceive: decoded)
        } catch {
            delegate?.networkClient(self, didEncounterError: "收到无法解析的服务端消息")
        }
    }

    private func startPingKeepalive(generation: Int) {
        pingTimer?.invalidate()
        pingTimer = Timer.scheduledTimer(withTimeInterval: 20.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, generation == self.connectionGeneration,
                      self.isConnected, let task = self.webSocketTask else {
                    return
                }
                task.sendPing { [weak self] error in
                    if let error {
                        Task { @MainActor [weak self] in
                            self?.handleSocketFailure(generation: generation, error: error)
                        }
                    }
                }
            }
        }
    }

    private func scheduleReconnect() {
        guard !intentionallyDisconnected, reconnectTimer == nil else { return }
        reconnectAttempt += 1
        isConnected = false
        isReconnecting = true
        delegate?.networkClient(self, didChangeConnection: false, reconnecting: true)
        let wait = reconnectDelay
        reconnectDelay = min(maxReconnectDelay, reconnectDelay * 1.5)
        reconnectTimer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.reconnectTimer = nil
                guard !self.intentionallyDisconnected else { return }
                self.openSocket()
            }
        }
    }
}
