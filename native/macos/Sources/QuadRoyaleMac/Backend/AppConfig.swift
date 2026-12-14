import Foundation

// MARK: - Launch Configuration & Asset Discovery

struct LaunchConfig {
    let serverAddress: String
    let assetsRoot: URL?

    static func parse(arguments: [String] = CommandLine.arguments) -> LaunchConfig {
        var cliServer: String?
        var cliAssets: String?

        var idx = 1
        while idx < arguments.count {
            let arg = arguments[idx]
            if arg == "--server", idx + 1 < arguments.count {
                cliServer = arguments[idx + 1]
                idx += 2
                continue
            } else if arg.hasPrefix("--server=") {
                cliServer = String(arg.dropFirst("--server=".count))
            } else if arg == "--assets", idx + 1 < arguments.count {
                cliAssets = arguments[idx + 1]
                idx += 2
                continue
            } else if arg.hasPrefix("--assets=") {
                cliAssets = String(arg.dropFirst("--assets=".count))
            }
            idx += 1
        }

        let persistedServer = UserDefaults.standard.string(forKey: DefaultsKey.serverAddress)
        let resolvedServer = (cliServer ?? persistedServer ?? "127.0.0.1:3000")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let finalServer = resolvedServer.isEmpty ? "127.0.0.1:3000" : resolvedServer

        let assetsURL = resolveAssetsRoot(overridePath: cliAssets)
        return LaunchConfig(serverAddress: finalServer, assetsRoot: assetsURL)
    }

    static func resolveAssetsRoot(overridePath: String?) -> URL? {
        let fm = FileManager.default

        func isValidPublicDir(_ url: URL) -> Bool {
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
                return false
            }
            let modelsDir = url.appendingPathComponent("models", isDirectory: true)
            let artDir = url.appendingPathComponent("art", isDirectory: true)
            let audioDir = url.appendingPathComponent("audio", isDirectory: true)
            return fm.fileExists(atPath: modelsDir.path)
                || fm.fileExists(atPath: artDir.path)
                || fm.fileExists(atPath: audioDir.path)
        }

        // 1. Explicit --assets path
        if let raw = overridePath?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
            let expanded = (raw as NSString).expandingTildeInPath
            let direct = URL(fileURLWithPath: expanded, isDirectory: true)
            if isValidPublicDir(direct) {
                return direct
            }
            let nested = direct.appendingPathComponent("public", isDirectory: true)
            if isValidPublicDir(nested) {
                return nested
            }
        }

        // 2. App bundle Contents/Resources/public
        if let resURL = Bundle.main.resourceURL {
            let bundledPublic = resURL.appendingPathComponent("public", isDirectory: true)
            if isValidPublicDir(bundledPublic) {
                return bundledPublic
            }
            if isValidPublicDir(resURL) {
                return resURL
            }
        }

        // 3. Walk upwards from current working directory and executable directory
        var searchStarts: [URL] = [
            URL(fileURLWithPath: fm.currentDirectoryPath, isDirectory: true)
        ]
        if let execURL = Bundle.main.executableURL {
            searchStarts.append(execURL.deletingLastPathComponent())
        }
        if let firstArg = CommandLine.arguments.first, !firstArg.isEmpty {
            let argURL = URL(fileURLWithPath: firstArg).deletingLastPathComponent()
            searchStarts.append(argURL)
        }

        for start in searchStarts {
            var cursor = start.standardizedFileURL
            for _ in 0..<8 {
                let candidate = cursor.appendingPathComponent("public", isDirectory: true)
                if isValidPublicDir(candidate) {
                    return candidate
                }
                let parent = cursor.deletingLastPathComponent()
                if parent.path == cursor.path {
                    break
                }
                cursor = parent
            }
        }

        return nil
    }
}

// MARK: - UserDefaults Keys & Persistence

enum DefaultsKey {
    static let serverAddress = "quadRoyale.serverAddress"
    static let infiniteElixir = "quadRoyale.infiniteElixir"
    static let botDifficulty = "quadRoyale.botDifficulty"
    static let deck = "quadRoyale.deck"
    static let sessionId = "quadRoyale.sessionId"
    static let resumeToken = "quadRoyale.resumeToken"
    static let muted = "quadRoyale.muted"
    static let graphicsSettings = "quadRoyale.graphicsQualityV1"
    static let playerRecord = "quadRoyale.playerRecordV1"
    static let trayTheme = "qr_tray_theme"
}

enum BattleTrayTheme: String, CaseIterable, Codable, Hashable, Sendable {
    case wood
    case royal
    case obsidian

    var displayName: String {
        switch self {
        case .wood: return "经典橡木"
        case .royal: return "皇家钴蓝"
        case .obsidian: return "曜石金边"
        }
    }
}

// MARK: - Player-Controllable Graphics Quality Settings (Default: .high 100% lossless)

enum QualityPreset: String, CaseIterable, Codable, Hashable {
    case ultra
    case high
    case medium
    case low
    case custom

    var displayName: String {
        switch self {
        case .ultra: return "极致"
        case .high: return "高 (默认)"
        case .medium: return "中"
        case .low: return "低"
        case .custom: return "自定义"
        }
    }
}

enum ShadowQuality: String, CaseIterable, Codable, Hashable {
    case high
    case medium
    case off

    var displayName: String {
        switch self {
        case .high: return "高 (2048²)"
        case .medium: return "中 (1024²)"
        case .off: return "关"
        }
    }
}

enum ParticleDensity: String, CaseIterable, Codable, Hashable {
    case full
    case reduced

    var displayName: String {
        switch self {
        case .full: return "完整 (180)"
        case .reduced: return "精简 (60)"
        }
    }

    var maxParticles: Int {
        self == .full ? 180 : 60
    }
}

struct GraphicsQualitySettings: Codable, Equatable {
    var preset: QualityPreset
    var shadowQuality: ShadowQuality
    var antialias: Bool
    var renderScale: Double // 2.0, 1.5, or 1.0
    var glassBlur: Bool
    var particleDensity: ParticleDensity

    static let highDefault = GraphicsQualitySettings(
        preset: .high,
        shadowQuality: .high,
        antialias: true,
        renderScale: 2.0,
        glassBlur: true,
        particleDensity: .full
    )

    static func forPreset(_ preset: QualityPreset) -> GraphicsQualitySettings {
        switch preset {
        case .ultra:
            return GraphicsQualitySettings(
                preset: .ultra,
                shadowQuality: .high,
                antialias: true,
                renderScale: 2.0,
                glassBlur: true,
                particleDensity: .full
            )
        case .high, .custom:
            return highDefault
        case .medium:
            return GraphicsQualitySettings(
                preset: .medium,
                shadowQuality: .medium,
                antialias: true,
                renderScale: 1.5,
                glassBlur: true,
                particleDensity: .full
            )
        case .low:
            return GraphicsQualitySettings(
                preset: .low,
                shadowQuality: .off,
                antialias: false,
                renderScale: 1.0,
                glassBlur: false,
                particleDensity: .reduced
            )
        }
    }
}

// MARK: - Local Persistent Player Record

struct PlayerRecord: Codable, Equatable {
    var wins: Int
    var losses: Int
    var draws: Int
    var totalCrowns: Int
    var trophies: Int

    static let empty = PlayerRecord(wins: 0, losses: 0, draws: 0, totalCrowns: 0, trophies: 0)

    var level: Int {
        max(1, 1 + totalCrowns / 6 + wins / 3)
    }

    mutating func recordMatch(won: Bool, draw: Bool, myCrowns: Int) {
        let clampedCrowns = max(0, min(3, myCrowns))
        totalCrowns += clampedCrowns
        if draw {
            draws += 1
            trophies += 5
        } else if won {
            wins += 1
            trophies += 30
        } else {
            losses += 1
            trophies = max(0, trophies - 15)
        }
    }
}

enum ClientStorage {
    static func loadInfiniteElixir() -> Bool {
        // Explicitly default to false when unset
        if UserDefaults.standard.object(forKey: DefaultsKey.infiniteElixir) == nil {
            return false
        }
        return UserDefaults.standard.bool(forKey: DefaultsKey.infiniteElixir)
    }

    static func saveInfiniteElixir(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: DefaultsKey.infiniteElixir)
    }

    static func loadBotDifficulty() -> BotDifficulty {
        guard let raw = UserDefaults.standard.string(forKey: DefaultsKey.botDifficulty),
              let parsed = BotDifficulty(rawValue: raw) else {
            return .normal
        }
        return parsed
    }

    static func saveBotDifficulty(_ difficulty: BotDifficulty) {
        UserDefaults.standard.set(difficulty.rawValue, forKey: DefaultsKey.botDifficulty)
    }

    static func loadServerAddress(fallback: String) -> String {
        if let saved = UserDefaults.standard.string(forKey: DefaultsKey.serverAddress),
           !saved.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return saved
        }
        return fallback
    }

    static func saveServerAddress(_ address: String) {
        UserDefaults.standard.set(address, forKey: DefaultsKey.serverAddress)
    }

    static func loadDeck() -> [CardId] {
        guard let raw = UserDefaults.standard.stringArray(forKey: DefaultsKey.deck) else {
            return GameConstants.defaultDeck
        }
        return GameConstants.validateDeck(raw)
    }

    static func saveDeck(_ deck: [CardId]) {
        UserDefaults.standard.set(deck.map { $0.rawValue }, forKey: DefaultsKey.deck)
    }

    static func loadOrCreateSessionId() -> String {
        if let existing = UserDefaults.standard.string(forKey: DefaultsKey.sessionId),
           !existing.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return existing
        }
        let generated = "mac_\(UUID().uuidString.lowercased())"
        UserDefaults.standard.set(generated, forKey: DefaultsKey.sessionId)
        return generated
    }

    static func saveSessionId(_ id: String) {
        UserDefaults.standard.set(id, forKey: DefaultsKey.sessionId)
    }

    static func loadResumeToken() -> String? {
        guard let token = UserDefaults.standard.string(forKey: DefaultsKey.resumeToken),
              !token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return token
    }

    static func saveResumeToken(_ token: String?) {
        if let token, !token.isEmpty {
            UserDefaults.standard.set(token, forKey: DefaultsKey.resumeToken)
        } else {
            UserDefaults.standard.removeObject(forKey: DefaultsKey.resumeToken)
        }
    }

    static func loadMuted() -> Bool {
        UserDefaults.standard.bool(forKey: DefaultsKey.muted)
    }

    static func saveMuted(_ muted: Bool) {
        UserDefaults.standard.set(muted, forKey: DefaultsKey.muted)
    }

    static func loadGraphicsSettings() -> GraphicsQualitySettings {
        guard let data = UserDefaults.standard.data(forKey: DefaultsKey.graphicsSettings),
              var decoded = try? JSONDecoder().decode(GraphicsQualitySettings.self, from: data) else {
            return .highDefault
        }
        if ![1.0, 1.5, 2.0].contains(decoded.renderScale) {
            decoded.renderScale = 2.0
        }
        return decoded
    }

    static func saveGraphicsSettings(_ settings: GraphicsQualitySettings) {
        if let data = try? JSONEncoder().encode(settings) {
            UserDefaults.standard.set(data, forKey: DefaultsKey.graphicsSettings)
        }
    }

    static func loadTrayTheme() -> BattleTrayTheme {
        guard let raw = UserDefaults.standard.string(forKey: DefaultsKey.trayTheme),
              let parsed = BattleTrayTheme(rawValue: raw) else {
            return .wood
        }
        return parsed
    }

    static func saveTrayTheme(_ theme: BattleTrayTheme) {
        UserDefaults.standard.set(theme.rawValue, forKey: DefaultsKey.trayTheme)
    }

    static func loadPlayerRecord() -> PlayerRecord {
        guard let data = UserDefaults.standard.data(forKey: DefaultsKey.playerRecord),
              let decoded = try? JSONDecoder().decode(PlayerRecord.self, from: data) else {
            return .empty
        }
        return decoded
    }

    static func savePlayerRecord(_ record: PlayerRecord) {
        if let data = try? JSONEncoder().encode(record) {
            UserDefaults.standard.set(data, forKey: DefaultsKey.playerRecord)
        }
    }
}

// MARK: - Pure URL Asset Locator (Foundation-Only)

final class AssetRepository: Sendable {
    let publicRoot: URL?

    init(publicRoot: URL?) {
        self.publicRoot = publicRoot
    }

    func modelURL(id: String) -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("models/\(id).glb")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func audioURL(relativePath: String) -> URL? {
        guard let root = publicRoot else { return nil }
        let cleaned = relativePath.hasPrefix("/") ? String(relativePath.dropFirst()) : relativePath
        let url = root.appendingPathComponent(cleaned)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func cardArtURL(for cardId: CardId) -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/cards/\(cardId.rawValue).png")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func spriteURL(named name: String) -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/sprites/\(name).png")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func arenaCampusURL() -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/arena-campus.png")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func loadingSplashURL() -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/loading-splash.jpg")
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func fontURL(relativePath: String) -> URL? {
        guard let root = publicRoot else { return nil }
        let cleaned = relativePath.hasPrefix("/") ? String(relativePath.dropFirst()) : relativePath
        let url = root.appendingPathComponent(cleaned)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    func uiBundleURL() -> URL? {
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent(QuadUIGen.bundleRelativePath)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}
