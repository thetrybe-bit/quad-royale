import AppKit
import Foundation

@MainActor
final class MainWindowController: NSWindowController,
    NSWindowDelegate,
    NetworkClientDelegate,
    LobbyOverlayDelegate,
    BattleHUDDelegate,
    ArenaSceneViewDelegate
{
    private let config: LaunchConfig
    private let assets: AssetRepository
    private let audio: AudioEngine
    private let network: NetworkClient

    // Views (layered bottom-to-top in root contentView)
    private let arenaView: ArenaSceneView
    private let hudOverlay: ArenaHUDOverlayView
    private let overtimeBorderView: OvertimeBorderView
    private let flyingCrownOverlay: FlyingCrownOverlayView
    private let battleTopBar: BattleTopBarView
    private let battleBottomBar: BattleBottomBarView
    private let finalCountdownView: FinalCountdownView
    private let disconnectWifiView: DisconnectWifiView
    private let sandboxBar: SandboxPreviewBarView
    private let eventBanner: FloatingBannerView
    private let lobbyOverlay: LobbyOverlayView
    private let waitingModal: WaitingModalView
    private let resultModal: ResultModalView
    private let dragGhost: DragGhostCardView
    private let toastBanner: FloatingBannerView

    // Game & Interaction State
    private var deck: [CardId]
    private var infiniteElixirEnabled: Bool
    private var botDifficulty: BotDifficulty
    private var graphicsSettings: GraphicsQualitySettings
    private var playerRecord: PlayerRecord
    private var lastRequestedMode: String = "bot" // "bot", "quick", "room"
    private var currentMatchMode: MatchMode = .bot
    private var currentMySide: Side = 0
    private var inActiveMatch: Bool = false
    private var inWaitingModal: Bool = false
    private var inSandboxPreview: Bool = false
    private var awaitingResumedSync: Bool = false

    private var snapshot: GameStateSnapshot?
    private var showcaseSnapshot: GameStateSnapshot
    private var selectedSlot: Int?
    private var activePreview: DeployPreview?
    private var isDraggingCard: Bool = false
    private var lastCountdownSecond: Int?
    private var lastCountdownPhase: MatchPhase?

    // Audio Combat Tracking
    private struct TrackedTowerShot {
        let role: TowerRole
        let owner: Side
        var lastProgress: Double
        var targetX: Double
    }
    private var seenAudioVfxIds: Set<String> = []
    private var seenAudioVfxOrder: [String] = []
    private var prevTowerAttackAnim: [String: Double] = [:]
    private var trackedTowerShots: [String: TrackedTowerShot] = [:]
    private var announcedDouble: Bool = false
    private var announcedOvertime: Bool = false

    // Frame Loop & Key Monitor
    private var frameTimer: Timer?
    private var lastFrameUptime: TimeInterval = ProcessInfo.processInfo.systemUptime
    private var idleThrottleCounter: Int = 0
    private var keyMonitor: Any?

    init(config: LaunchConfig) {
        let assetRepo = AssetRepository(publicRoot: config.assetsRoot)
        let savedMuted = ClientStorage.loadMuted()
        let initialDeck = ClientStorage.loadDeck()
        let initialInfinite = ClientStorage.loadInfiniteElixir()
        let initialDifficulty = ClientStorage.loadBotDifficulty()
        let initialGraphics = ClientStorage.loadGraphicsSettings()
        let initialRecord = ClientStorage.loadPlayerRecord()
        let sessionId = ClientStorage.loadOrCreateSessionId()
        let resumeToken = ClientStorage.loadResumeToken()

        self.config = config
        self.assets = assetRepo
        self.audio = AudioEngine(assets: assetRepo, muted: savedMuted)
        self.deck = initialDeck
        self.infiniteElixirEnabled = initialInfinite
        self.botDifficulty = initialDifficulty
        self.graphicsSettings = initialGraphics
        self.playerRecord = initialRecord
        self.network = NetworkClient(
            serverAddress: config.serverAddress,
            sessionId: sessionId,
            resumeToken: resumeToken
        )
        self.showcaseSnapshot = GameConstants.makeLobbyShowcaseSnapshot()

        let initialRect = NSRect(x: 0, y: 0, width: 1140, height: 800)
        self.arenaView = ArenaSceneView(frame: initialRect, assets: assetRepo)
        self.hudOverlay = ArenaHUDOverlayView(frame: initialRect)
        self.overtimeBorderView = OvertimeBorderView(frame: initialRect)
        self.flyingCrownOverlay = FlyingCrownOverlayView(frame: initialRect)
        self.battleTopBar = BattleTopBarView(frame: .zero)
        self.battleBottomBar = BattleBottomBarView(assets: assetRepo)
        self.finalCountdownView = FinalCountdownView(frame: initialRect)
        self.disconnectWifiView = DisconnectWifiView(frame: initialRect)
        self.sandboxBar = SandboxPreviewBarView(frame: .zero)
        self.eventBanner = FloatingBannerView(bgHex: 0x0F172A, borderHex: 0x38BDF8, fontSize: 14.0)
        self.lobbyOverlay = LobbyOverlayView(
            assets: assetRepo,
            initialServer: config.serverAddress,
            initialDeck: initialDeck,
            initialInfinite: initialInfinite,
            initialDifficulty: initialDifficulty,
            initialMuted: savedMuted,
            initialGraphics: initialGraphics,
            initialPlayerRecord: initialRecord
        )
        self.waitingModal = WaitingModalView(frame: .zero)
        self.resultModal = ResultModalView(frame: .zero)
        self.dragGhost = DragGhostCardView(frame: .zero)
        self.toastBanner = FloatingBannerView(bgHex: 0x111827, borderHex: 0x60A5FA, fontSize: 13.0)

        let window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Quad Royale — Native macOS 3D"
        window.minSize = NSSize(width: 820, height: 620)
        window.appearance = NSAppearance(named: .darkAqua)
        window.center()

        super.init(window: window)
        window.delegate = self

        setupRootHierarchy(in: window)
        bindDelegates()
        applyGraphicsSettings(initialGraphics)
        installKeyboardShortcuts()
        startFrameLoop()

        if config.assetsRoot == nil {
            showToast("未找到 public/ 资产目录，已启用程序化 3D 模型与合成音效回退")
        }

        audio.playBgm(.lobby)
        network.connect(to: config.serverAddress)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func shutdown() {
        frameTimer?.invalidate()
        frameTimer = nil
        if let monitor = keyMonitor {
            NSEvent.removeMonitor(monitor)
            keyMonitor = nil
        }
        network.disconnect()
        audio.shutdown()
    }

    func windowWillClose(_ notification: Notification) {
        shutdown()
    }

    // MARK: - View Hierarchy & Layering (Toast strictly topmost above all modals)

    private func setupRootHierarchy(in window: NSWindow) {
        let root = NSView(frame: window.contentRect(forFrameRect: window.frame))
        root.wantsLayer = true
        window.contentView = root

        func pinFill(_ subview: NSView) {
            subview.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(subview)
            NSLayoutConstraint.activate([
                subview.topAnchor.constraint(equalTo: root.topAnchor),
                subview.bottomAnchor.constraint(equalTo: root.bottomAnchor),
                subview.leadingAnchor.constraint(equalTo: root.leadingAnchor),
                subview.trailingAnchor.constraint(equalTo: root.trailingAnchor)
            ])
        }

        // 1 & 2: 3D Metal Scene + Projected 2D HUD Overlay
        pinFill(arenaView)
        pinFill(hudOverlay)

        // 3: Overtime Golden Pulsing Border
        pinFill(overtimeBorderView)

        // 4 & 5: Battle Top & Bottom Bars
        battleTopBar.translatesAutoresizingMaskIntoConstraints = false
        battleTopBar.isHidden = true
        root.addSubview(battleTopBar)

        battleBottomBar.translatesAutoresizingMaskIntoConstraints = false
        battleBottomBar.isHidden = true
        root.addSubview(battleBottomBar)

        NSLayoutConstraint.activate([
            battleTopBar.topAnchor.constraint(equalTo: root.topAnchor),
            battleTopBar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            battleTopBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            battleTopBar.heightAnchor.constraint(equalToConstant: 64),

            battleBottomBar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            battleBottomBar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            battleBottomBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            battleBottomBar.heightAnchor.constraint(equalToConstant: 164)
        ])

        // 6, 7, 8: Flying Crown Overlay (above BattleTopBar so crown visibly lands on counter), Final 10..1 Countdown, Red Wi-Fi
        pinFill(flyingCrownOverlay)
        pinFill(finalCountdownView)
        pinFill(disconnectWifiView)

        // 9: Sandbox 3D Orbit Preview Bar
        sandboxBar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(sandboxBar)
        NSLayoutConstraint.activate([
            sandboxBar.topAnchor.constraint(equalTo: root.topAnchor, constant: 14),
            sandboxBar.centerXAnchor.constraint(equalTo: root.centerXAnchor)
        ])

        // 10: Event Banner
        eventBanner.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(eventBanner)

        NSLayoutConstraint.activate([
            eventBanner.topAnchor.constraint(equalTo: root.topAnchor, constant: 72),
            eventBanner.centerXAnchor.constraint(equalTo: root.centerXAnchor)
        ])

        // 11, 12, 13: Lobby, Waiting Modal, Result Modal
        pinFill(lobbyOverlay)
        pinFill(waitingModal)
        pinFill(resultModal)

        // 14: Drag Ghost Card
        root.addSubview(dragGhost)

        // 15: Topmost Toast (always above Lobby, Waiting, Result & Battle HUD)
        toastBanner.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(toastBanner)
        NSLayoutConstraint.activate([
            toastBanner.topAnchor.constraint(equalTo: root.topAnchor, constant: 20),
            toastBanner.centerXAnchor.constraint(equalTo: root.centerXAnchor)
        ])
    }

    private func bindDelegates() {
        network.delegate = self
        lobbyOverlay.delegate = self
        battleTopBar.delegate = self
        battleBottomBar.delegate = self
        arenaView.interactionDelegate = self
        arenaView.onTowerDestroyed = { [weak self] towerId, towerOwner, screenPt in
            guard let self, self.inActiveMatch else { return }
            let scorerIsMine = (towerOwner != self.currentMySide)
            let startPt = screenPt
                ?? self.arenaView.getTowerScreenPos(towerId: towerId)
                ?? CGPoint(x: self.flyingCrownOverlay.bounds.midX, y: self.flyingCrownOverlay.bounds.midY)
            let endPt = self.battleTopBar.crownAnchorInView(self.flyingCrownOverlay, isMine: scorerIsMine)
            self.flyingCrownOverlay.launch(from: startPt, to: endPt, isMine: scorerIsMine) { [weak self] in
                self?.battleTopBar.popCrownScore(isMine: scorerIsMine)
            }
        }

        waitingModal.onCancel = { [weak self] in
            guard let self else { return }
            _ = self.network.send(.cancelMatch)
            self.inWaitingModal = false
            self.waitingModal.isHidden = true
            self.lobbyOverlay.isHidden = false
        }
        waitingModal.onCopyCode = { [weak self] code in
            self?.showToast("已复制好友房号：\(code)")
        }

        resultModal.onPlayAgain = { [weak self] in
            self?.handlePlayAgain()
        }
        resultModal.onReturnLobby = { [weak self] in
            self?.returnToLobby(sendLeave: true)
        }

        sandboxBar.onResetCamera = { [weak self] in
            self?.arenaView.setPreviewOrbit(true)
        }
        sandboxBar.onExit = { [weak self] in
            self?.setSandboxPreview(false)
        }
    }

    private func installKeyboardShortcuts() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let win = self.window, win.isKeyWindow else {
                return event
            }
            // Do not hijack typing inside server address or room code fields
            if win.firstResponder is NSTextView {
                return event
            }

            if event.keyCode == 53 { // Escape
                if self.inSandboxPreview {
                    self.setSandboxPreview(false)
                    return nil
                }
                if self.selectedSlot != nil || self.isDraggingCard {
                    self.cancelCardInteraction()
                    return nil
                }
                return event
            }

            if let chars = event.charactersIgnoringModifiers?.lowercased() {
                if chars == "m" && !event.modifierFlags.contains(.command) {
                    self.toggleMuteAll()
                    return nil
                }
                if self.inActiveMatch && self.resultModal.isHidden {
                    switch chars {
                    case "1": self.toggleSlotSelection(0); return nil
                    case "2": self.toggleSlotSelection(1); return nil
                    case "3": self.toggleSlotSelection(2); return nil
                    case "4": self.toggleSlotSelection(3); return nil
                    default: break
                    }
                }
            }
            return event
        }
    }

    // MARK: - 60Hz Frame Loop (@MainActor)

    private func startFrameLoop() {
        let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.tickFrame()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.frameTimer = timer
    }

    private func tickFrame() {
        let now = ProcessInfo.processInfo.systemUptime
        let dt = min(0.05, max(0.001, now - lastFrameUptime))
        lastFrameUptime = now

        // Throttle background rendering gently while lobby overlay covers screen
        if !inActiveMatch && !inSandboxPreview {
            idleThrottleCounter += 1
            if idleThrottleCounter % 3 != 0 {
                return
            }
        }

        let activeSnap: GameStateSnapshot? = inActiveMatch ? snapshot : showcaseSnapshot
        let selectedCardId: CardId?
        if let slot = selectedSlot, let snap = snapshot, slot >= 0, slot < snap.hand.count {
            selectedCardId = snap.hand[slot]
        } else {
            selectedCardId = nil
        }

        let frameData = arenaView.stepFrame(
            snapshot: activeSnap,
            selectedCard: inActiveMatch ? selectedCardId : nil,
            preview: inActiveMatch ? activePreview : nil,
            dt: dt,
            timeSec: now
        )
        hudOverlay.update(frameData: inActiveMatch ? frameData : ArenaOverlayFrameData())
    }

    // MARK: - NetworkClientDelegate

    func networkClient(_ client: NetworkClient, didChangeConnection connected: Bool, reconnecting: Bool) {
        lobbyOverlay.setConnectionState(connected: connected, reconnecting: reconnecting)

        if connected {
            disconnectWifiView.hide()
            refreshReplays(showLoading: false)
        } else {
            if inActiveMatch {
                disconnectWifiView.show(attempt: client.reconnectAttempt)
            }
            if inWaitingModal {
                inWaitingModal = false
                waitingModal.isHidden = true
                lobbyOverlay.isHidden = false
                showToast("网络连接断开，已退出等待")
            }
        }
    }

    func networkClient(_ client: NetworkClient, didUpdateServerInfo info: ServerInfoResponse?) {
        lobbyOverlay.updateServerInfo(info)
    }

    func networkClient(_ client: NetworkClient, didEncounterError text: String) {
        showToast(text)
    }

    func networkClient(_ client: NetworkClient, didReceive message: ServerMessage) {
        switch message {
        case .sessionReady(_, let resumed, _):
            if !resumed && inActiveMatch {
                inActiveMatch = false
                showToast("对局已结束，已返回大厅")
                returnToLobby(sendLeave: false)
            } else if !resumed && inWaitingModal {
                inWaitingModal = false
                waitingModal.isHidden = true
                lobbyOverlay.isHidden = false
                showToast("连接已刷新，请重新发起匹配")
            }

        case .opponentStatus(let connected, let graceSeconds):
            if !connected {
                let sec = Int((graceSeconds ?? 18.0).rounded())
                eventBanner.show(
                    text: "对手网络波动，等待重连（\(sec)秒）",
                    accentHex: 0xF59E0B,
                    autoHideAfter: 3.5
                )
            } else {
                showToast("对手已重新连接")
            }

        case .roomCreated(let roomCode):
            waitingModal.updateRoomCode(roomCode)

        case .matchWaiting(let mode, let roomCode):
            inWaitingModal = true
            setSandboxPreview(false)
            lobbyOverlay.isHidden = true
            resultModal.isHidden = true
            let hint = network.latestServerInfo?.lanUrls?.first ?? network.serverAddress
            waitingModal.show(mode: mode, roomCode: roomCode, serverHint: hint)

        case .matchStarted(let mySide, let mode, _, let resumed):
            inWaitingModal = false
            inActiveMatch = true
            currentMatchMode = mode
            currentMySide = mySide
            // Always clear previous authoritative snapshot so stale deltas can never apply across matches or reconnects
            snapshot = nil
            setSandboxPreview(false)
            cancelCardInteraction()

            arenaView.resetMatchState()
            arenaView.setMySide(mySide)

            lobbyOverlay.isHidden = true
            waitingModal.isHidden = true
            resultModal.isHidden = true
            disconnectWifiView.hide()
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
            flyingCrownOverlay.clearAll()
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            battleTopBar.isHidden = false
            battleBottomBar.isHidden = false
            battleTopBar.setMatchMode(mode)

            resetCombatAudioState()

            if resumed == true {
                awaitingResumedSync = true
                showToast("已恢复对局连接")
                audio.playBgm(.battle, restart: false)
            } else {
                awaitingResumedSync = false
                announcedDouble = false
                announcedOvertime = false
                let startMsg = (mode == .bot && infiniteElixirEnabled)
                    ? "1阶 · 摩登都市校园 — 无限圣水开战!"
                    : "1阶 · 摩登都市校园 — 开战!"
                eventBanner.show(text: startMsg, accentHex: 0x38BDF8, autoHideAfter: 2.2)
                audio.playBgm(.battle, restart: true)
            }

        case .stateSnapshot(let wireSnapshot):
            guard inActiveMatch else { return }
            let hydrated = SnapshotCodec.hydrateSnapshot(wireSnapshot, previous: snapshot)
            applyAuthoritativeSnapshot(hydrated)

        case .stateDelta(let delta):
            guard inActiveMatch, let prev = snapshot, delta.baseTick == prev.tick else {
                return // Out-of-sync baseTick or inactive match: wait safely for next server keyframe
            }
            let updated = SnapshotCodec.applyStateDelta(prev: prev, delta: delta)
            applyAuthoritativeSnapshot(updated)

        case .playRejected(let reason):
            showToast(reason)

        case .matchEnded(let winner, let crowns, let reason):
            inActiveMatch = false
            cancelCardInteraction()
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
            disconnectWifiView.hide()
            lastCountdownSecond = nil
            lastCountdownPhase = nil

            let mySide = snapshot?.mySide ?? currentMySide
            let myCrowns = mySide < crowns.count ? crowns[mySide] : 0
            let isDraw: Bool
            let didWin: Bool
            switch winner {
            case .draw:
                isDraw = true
                didWin = false
            case .side(let wSide):
                isDraw = false
                didWin = (wSide == mySide)
            }
            playerRecord.recordMatch(won: didWin, draw: isDraw, myCrowns: myCrowns)
            ClientStorage.savePlayerRecord(playerRecord)
            lobbyOverlay.updatePlayerRecord(playerRecord)

            snapshot = nil
            resultModal.show(winner: winner, mySide: mySide, crowns: crowns, reason: reason)
            if didWin {
                audio.playEnd(win: true)
            } else {
                audio.playEnd(win: false)
            }

        case .error(let msg):
            showToast(msg)
        }
    }

    private func applyAuthoritativeSnapshot(_ snap: GameStateSnapshot) {
        snapshot = snap
        currentMySide = snap.mySide
        if awaitingResumedSync {
            awaitingResumedSync = false
            announcedDouble = snap.doubleElixir
            announcedOvertime = (snap.phase == .overtime)
            if snap.phase == .overtime || snap.doubleElixir {
                audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
            }
        }
        processCombatAudio(snap: snap)
        updateBattleHUD(snap: snap)
    }

    // MARK: - LobbyOverlayDelegate

    func lobbyDidRequestReconnect(serverAddress: String) {
        network.connect(to: serverAddress)
        showToast("正在连接 \(serverAddress)…")
    }

    func lobbyDidRequestStartBot() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "bot"
        _ = network.send(.startBot(deck: deck, infiniteElixir: infiniteElixirEnabled, difficulty: botDifficulty))
    }

    func lobbyDidRequestQuickMatch() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "quick"
        _ = network.send(.quickMatch(deck: deck))
    }

    func lobbyDidRequestCreateRoom() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.createRoom(deck: deck))
    }

    func lobbyDidRequestJoinRoom(code: String) {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.joinRoom(roomCode: code, deck: deck))
    }

    func lobbyDidToggleInfiniteElixir() {
        infiniteElixirEnabled.toggle()
        ClientStorage.saveInfiniteElixir(infiniteElixirEnabled)
        lobbyOverlay.setInfiniteElixir(infiniteElixirEnabled)
        showToast(infiniteElixirEnabled ? "人机无限圣水已开启" : "人机无限圣水已关闭")
    }

    func lobbyDidSelectBotDifficulty(_ difficulty: BotDifficulty) {
        botDifficulty = difficulty
        ClientStorage.saveBotDifficulty(difficulty)
        lobbyOverlay.setBotDifficulty(difficulty)
        showToast("人机难度已切换为：\(difficulty.displayName)")
    }

    func lobbyDidToggleMute() {
        toggleMuteAll()
    }

    func lobbyDidToggleSandboxPreview() {
        setSandboxPreview(!inSandboxPreview)
    }

    func lobbyDidChangeDeck(_ newDeck: [CardId]) {
        self.deck = newDeck
    }

    func lobbyDidRequestRefreshReplays() {
        refreshReplays(showLoading: true)
    }

    func lobbyDidChangeGraphicsSettings(_ settings: GraphicsQualitySettings) {
        self.graphicsSettings = settings
        applyGraphicsSettings(settings)
        showToast("画质已切换：\(settings.preset.displayName)")
    }

    func lobbyDidEmitToast(_ message: String) {
        showToast(message)
    }

    // MARK: - BattleHUDDelegate

    func battleHudDidToggleMute() {
        toggleMuteAll()
    }

    func battleHudDidToggleInfiniteElixir() {
        guard inActiveMatch, currentMatchMode == .bot else { return }
        let nextState = !(snapshot?.infiniteElixir ?? infiniteElixirEnabled)
        infiniteElixirEnabled = nextState
        ClientStorage.saveInfiniteElixir(nextState)
        lobbyOverlay.setInfiniteElixir(nextState)
        _ = network.send(.setInfiniteElixir(enabled: nextState))
    }

    func battleHudDidRequestLeave() {
        returnToLobby(sendLeave: true)
    }

    func battleHudDidSelectSlot(_ slotIndex: Int?) {
        selectedSlot = slotIndex
        if slotIndex == nil {
            activePreview = nil
        }
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        }
    }

    func battleHudDidDragSlot(_ slotIndex: Int, windowPoint: NSPoint) {
        guard inActiveMatch, let snap = snapshot, slotIndex >= 0, slotIndex < snap.hand.count else { return }
        isDraggingCard = true
        selectedSlot = slotIndex
        let cardId = snap.hand[slotIndex]
        if let root = window?.contentView {
            let rootPt = root.convert(windowPoint, from: nil)
            dragGhost.show(cardId: cardId, image: assets.cardImage(for: cardId), at: rootPt)
        }
        let arenaPt = arenaView.convert(windowPoint, from: nil)
        let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
        activePreview = DeployPreview(cardId: cardId, worldX: wx, worldY: wy)
        battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
    }

    func battleHudDidReleaseDrag(_ slotIndex: Int, windowPoint: NSPoint, didMoveAsDrag: Bool) {
        dragGhost.hide()
        let wasDragging = isDraggingCard || didMoveAsDrag
        isDraggingCard = false

        guard inActiveMatch, let snap = snapshot, slotIndex >= 0, slotIndex < snap.hand.count else {
            activePreview = nil
            return
        }

        if wasDragging {
            let dockRect = battleBottomBar.dockRectInWindow()
            if dockRect.contains(windowPoint) {
                // Dropped back inside card dock -> cancel
                selectedSlot = nil
                activePreview = nil
                battleBottomBar.update(snapshot: snap, selectedSlot: nil)
                return
            }
            let arenaPt = arenaView.convert(windowPoint, from: nil)
            let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
            attemptPlayCard(slot: slotIndex, wx: wx, wy: wy)
        } else {
            // Short click -> toggle card selection for click-to-deploy
            toggleSlotSelection(slotIndex)
        }
    }

    // MARK: - ArenaSceneViewDelegate

    func arenaSceneView(_ view: ArenaSceneView, didHoverWorld wx: Double, wy: Double) {
        guard inActiveMatch, !isDraggingCard,
              let slot = selectedSlot,
              let snap = snapshot,
              slot >= 0, slot < snap.hand.count else {
            if !isDraggingCard {
                activePreview = nil
            }
            return
        }
        activePreview = DeployPreview(cardId: snap.hand[slot], worldX: wx, worldY: wy)
    }

    func arenaSceneViewDidExitHover(_ view: ArenaSceneView) {
        if !isDraggingCard {
            activePreview = nil
        }
    }

    func arenaSceneView(_ view: ArenaSceneView, didClickWorld wx: Double, wy: Double) {
        guard inActiveMatch, let slot = selectedSlot else { return }
        attemptPlayCard(slot: slot, wx: wx, wy: wy)
    }

    func arenaSceneViewDidRightClick(_ view: ArenaSceneView) {
        cancelCardInteraction()
    }

    // MARK: - Actions & Helpers

    private func toggleSlotSelection(_ slot: Int) {
        if selectedSlot == slot {
            selectedSlot = nil
            activePreview = nil
        } else {
            selectedSlot = slot
        }
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        }
    }

    private func cancelCardInteraction() {
        selectedSlot = nil
        activePreview = nil
        isDraggingCard = false
        dragGhost.hide()
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: nil)
        }
    }

    private func attemptPlayCard(slot: Int, wx: Double, wy: Double) {
        guard let snap = snapshot, slot >= 0, slot < snap.hand.count else { return }
        guard network.isConnected else {
            showToast("网络已断开，等待重连…")
            return
        }
        let cardId = snap.hand[slot]
        let card = CardCatalog.card(for: cardId)
        let isInf = snap.infiniteElixir ?? false
        if !isInf && snap.elixir + 1e-4 < Double(card.cost) {
            showToast("圣水不足（需要 \(card.cost) 圣水）")
            return
        }
        let check = GameConstants.isValidDeployPosition(
            side: snap.mySide,
            x: wx,
            y: wy,
            card: card,
            towers: snap.towers,
            units: snap.units,
            traps: snap.traps
        )
        if !check.ok {
            showToast(check.reason ?? "不可部署在此位置")
            return
        }

        // <16ms immediate client-side optimistic deploy ring before server round-trip
        let optimisticRadius = card.spell?.radius ?? card.trap?.triggerRadius ?? card.unit.map { $0.radius + 0.45 } ?? 1.15
        arenaView.addOptimisticDeployRing(wx: wx, wy: wy, radius: optimisticRadius, isMine: true)
        audio.playDeploy()
        _ = network.send(.playCard(slotIndex: slot, x: wx, y: wy))
        cancelCardInteraction()
    }

    private func updateBattleHUD(snap: GameStateSnapshot) {
        battleTopBar.update(snapshot: snap)
        battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        overtimeBorderView.setActive(snap.phase == .overtime)

        if snap.phase == .overtime && !announcedOvertime {
            announcedOvertime = true
            eventBanner.show(text: "加时赛 · 突然死亡 ×2", accentHex: 0xEF4444, autoHideAfter: 2.2)
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        } else if snap.doubleElixir && !announcedDouble && snap.phase != .overtime {
            announcedDouble = true
            eventBanner.show(text: "最后 1 分钟 · 双倍圣水 ×2", accentHex: 0xC084FC, autoHideAfter: 2.2)
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        }

        if snap.phase == .playing || snap.phase == .overtime {
            if lastCountdownPhase != snap.phase {
                lastCountdownPhase = snap.phase
                lastCountdownSecond = nil
            }
            let secLeft = Int(ceil(snap.timeRemaining))
            if secLeft >= 1 && secLeft <= 10 && lastCountdownSecond != secLeft {
                lastCountdownSecond = secLeft
                finalCountdownView.trigger(number: secLeft, isOvertime: snap.phase == .overtime)
                audio.playCountdownTick()
            } else if secLeft > 10 {
                lastCountdownSecond = nil
            }
        }
    }

    private func applyGraphicsSettings(_ settings: GraphicsQualitySettings) {
        arenaView.applyGraphicsSettings(settings)
        lobbyOverlay.applyGlassBlur(settings.glassBlur)
        battleTopBar.applyGlassBlur(settings.glassBlur)
        battleBottomBar.applyGlassBlur(settings.glassBlur)
    }

    private func refreshReplays(showLoading: Bool) {
        if showLoading {
            lobbyOverlay.updateReplays(nil, loading: true)
        }
        network.fetchReplays { [weak self] replays in
            self?.lobbyOverlay.updateReplays(replays, loading: false)
        }
    }

    private func processCombatAudio(snap: GameStateSnapshot) {
        for v in snap.vfx {
            guard !seenAudioVfxIds.contains(v.id) else { continue }
            seenAudioVfxIds.insert(v.id)
            seenAudioVfxOrder.append(v.id)

            switch v.kind {
            case .spikePop: audio.playTrapPop()
            case .empBlast: audio.playEmpBlast()
            case .summonBurst: audio.playSummon()
            case .biteSlash: audio.playBite()
            case .crownExplosion: audio.playCrown()
            default: break
            }
        }
        while seenAudioVfxOrder.count > 400 {
            let old = seenAudioVfxOrder.removeFirst()
            seenAudioVfxIds.remove(old)
        }

        // Tower firing SFX detection
        for t in snap.towers {
            let prev = prevTowerAttackAnim[t.id] ?? 0.0
            if !t.destroyed && t.attackAnim > prev + 0.05 {
                audio.playTowerFire(
                    role: t.role,
                    pan: arenaXToPan(x: t.x, mySide: snap.mySide),
                    isMine: t.owner == snap.mySide
                )
            }
            prevTowerAttackAnim[t.id] = t.attackAnim
        }

        // Tower shot impact SFX detection
        var activeShots = Set<String>()
        for p in snap.projectiles where p.style == .towerShot {
            activeShots.insert(p.id)
            if var tracked = trackedTowerShots[p.id] {
                tracked.lastProgress = p.progress
                tracked.targetX = p.targetX
                trackedTowerShots[p.id] = tracked
            } else {
                var nearestRole: TowerRole = .princessLeft
                var bestDist = Double.infinity
                for t in snap.towers where t.owner == p.owner && !t.destroyed {
                    let d = hypot(t.x - p.x, t.y - p.y)
                    if d < bestDist {
                        bestDist = d
                        nearestRole = t.role
                    }
                }
                trackedTowerShots[p.id] = TrackedTowerShot(
                    role: nearestRole,
                    owner: p.owner,
                    lastProgress: p.progress,
                    targetX: p.targetX
                )
            }
        }
        for (id, shot) in trackedTowerShots where !activeShots.contains(id) {
            trackedTowerShots.removeValue(forKey: id)
            if shot.lastProgress >= 0.4 {
                audio.playTowerHit(
                    role: shot.role,
                    pan: arenaXToPan(x: shot.targetX, mySide: snap.mySide),
                    isMine: shot.owner == snap.mySide
                )
            }
        }
    }

    private func arenaXToPan(x: Double, mySide: Side) -> Float {
        let sign = (mySide == 0) ? 1.0 : -1.0
        let norm = ((x / GameConstants.arenaWidth) * 2.0 - 1.0) * sign
        return Float(max(-0.42, min(0.42, norm * 0.42)))
    }

    private func resetCombatAudioState() {
        seenAudioVfxIds.removeAll()
        seenAudioVfxOrder.removeAll()
        prevTowerAttackAnim.removeAll()
        trackedTowerShots.removeAll()
    }

    private func handlePlayAgain() {
        resultModal.isHidden = true
        if lastRequestedMode == "quick" {
            lobbyDidRequestQuickMatch()
        } else if lastRequestedMode == "room" {
            returnToLobby(sendLeave: true)
        } else {
            lobbyDidRequestStartBot()
        }
    }

    private func returnToLobby(sendLeave: Bool) {
        if sendLeave && network.isConnected {
            _ = network.send(.leaveRoom)
        }
        inActiveMatch = false
        inWaitingModal = false
        awaitingResumedSync = false
        snapshot = nil
        cancelCardInteraction()
        resetCombatAudioState()

        battleTopBar.isHidden = true
        battleBottomBar.isHidden = true
        waitingModal.isHidden = true
        resultModal.isHidden = true
        eventBanner.hide()
        disconnectWifiView.hide()
        overtimeBorderView.setActive(false)
        finalCountdownView.reset()
        flyingCrownOverlay.clearAll()
        lastCountdownSecond = nil
        lastCountdownPhase = nil
        setSandboxPreview(false)

        lobbyOverlay.isHidden = false
        arenaView.resetMatchState()
        arenaView.setMySide(0)
        audio.playBgm(.lobby, restart: false)
        if network.isConnected {
            refreshReplays(showLoading: false)
        }
    }

    private func setSandboxPreview(_ enabled: Bool) {
        inSandboxPreview = enabled
        arenaView.setPreviewOrbit(enabled)
        sandboxBar.isHidden = !enabled
        if !inActiveMatch && !inWaitingModal {
            lobbyOverlay.isHidden = enabled
        }
    }

    private func toggleMuteAll() {
        let muted = audio.toggleMute()
        lobbyOverlay.setMuted(muted)
        battleTopBar.setMuted(muted)
        showToast(muted ? "音频已静音" : "音频已开启")
    }

    private func ensureDeckValid() -> Bool {
        guard deck.count == 8 else {
            showToast("请先在卡组编组选满 8 张卡牌（当前 \(deck.count)/8）")
            return false
        }
        return true
    }

    private func ensureConnected() -> Bool {
        guard network.isConnected else {
            showToast("尚未连接到服务器 \(network.serverAddress)")
            return false
        }
        return true
    }

    private func showToast(_ text: String) {
        toastBanner.show(text: text, accentHex: 0x60A5FA, autoHideAfter: 2.0)
    }
}
