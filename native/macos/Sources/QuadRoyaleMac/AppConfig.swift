import AppKit
import CoreText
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

// MARK: - Asset Locator & Card/Sprite Image Cache

@MainActor
final class AssetRepository {
    let publicRoot: URL?
    private var imageCache: [String: NSImage] = [:]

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

    func cardImage(for cardId: CardId) -> NSImage {
        let key = "card:\(cardId.rawValue)"
        if let cached = imageCache[key] {
            return cached
        }
        if let root = publicRoot {
            let url = root.appendingPathComponent("art/cards/\(cardId.rawValue).png")
            if let img = NSImage(contentsOf: url) {
                imageCache[key] = img
                return img
            }
        }
        let fallback = makePlaceholderCardImage(
            title: CardCatalog.card(for: cardId).name,
            accentHex: CardCatalog.card(for: cardId).accentHex
        )
        imageCache[key] = fallback
        return fallback
    }

    func spriteImage(named name: String, fallbackTitle: String, accentHex: UInt32) -> NSImage {
        let key = "sprite:\(name)"
        if let cached = imageCache[key] {
            return cached
        }
        if let root = publicRoot {
            let url = root.appendingPathComponent("art/sprites/\(name).png")
            if let img = NSImage(contentsOf: url) {
                imageCache[key] = img
                return img
            }
        }
        let fallback = makePlaceholderCardImage(title: fallbackTitle, accentHex: accentHex)
        imageCache[key] = fallback
        return fallback
    }

    func arenaCampusImage() -> NSImage? {
        let key = "art:arena-campus"
        if let cached = imageCache[key] {
            return cached
        }
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/arena-campus.png")
        guard let img = NSImage(contentsOf: url) else { return nil }
        imageCache[key] = img
        return img
    }

    func loadingSplashImage() -> NSImage? {
        let key = "splash:loading"
        if let cached = imageCache[key] {
            return cached
        }
        guard let root = publicRoot else { return nil }
        let url = root.appendingPathComponent("art/loading-splash.jpg")
        guard let img = NSImage(contentsOf: url) else { return nil }
        imageCache[key] = img
        return img
    }

    func preloadCardImages() {
        for cid in GameConstants.allCardIds {
            _ = cardImage(for: cid)
        }
        _ = arenaCampusImage()
        _ = loadingSplashImage()
    }

    private func makePlaceholderCardImage(title: String, accentHex: UInt32) -> NSImage {
        let size = NSSize(width: 160, height: 192)
        return NSImage(size: size, flipped: false) { bgRect in
            NSColor(hex: 0x161B26).setFill()
            NSBezierPath(roundedRect: bgRect, xRadius: 12, yRadius: 12).fill()

            NSColor(hex: accentHex, alpha: 0.35).setFill()
            NSBezierPath(ovalIn: NSRect(x: 26, y: 54, width: 108, height: 108)).fill()

            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 20, weight: .bold),
                .foregroundColor: NSColor.white
            ]
            let str = NSAttributedString(string: title, attributes: attrs)
            let strSize = str.size()
            str.draw(at: NSPoint(x: (bgRect.width - strSize.width) * 0.5, y: (bgRect.height - strSize.height) * 0.5))
            return true
        }
    }
}

// MARK: - Offline ZCOOL KuaiLe Display Font Loader (Zero External Deps via CoreText)

@MainActor
enum GameFont {
    private static var zcoolDescriptor: CTFontDescriptor?
    private static var loadedOnce: Bool = false

    static func registerFromAssets(publicRoot: URL?) {
        guard !loadedOnce else { return }
        loadedOnce = true
        guard let root = publicRoot else { return }
        // Probe uncompressed SFNT (.ttf/.otf) first for macOS 13 CoreText native support, then .woff2;
        // if CoreText cannot unpack a compressed WOFF2 container, GameFont.display falls back to SF Rounded.
        let candidates = [
            "fonts/zcool-kuaile.ttf",
            "fonts/zcool-kuaile.otf",
            "fonts/zcool-kuaile.woff2"
        ]
        for rel in candidates {
            let fontURL = root.appendingPathComponent(rel)
            guard let data = try? Data(contentsOf: fontURL) else { continue }
            if let descs = CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor],
               let first = descs.first {
                zcoolDescriptor = first
                return
            }
        }
    }

    /// Playful rounded display font (offline ZCOOL KuaiLe if available, else macOS SF Rounded)
    static func display(size: CGFloat, fallbackWeight: NSFont.Weight = .heavy) -> NSFont {
        if let desc = zcoolDescriptor {
            return CTFontCreateWithFontDescriptor(desc, size, nil) as NSFont
        }
        return rounded(size: size, weight: fallbackWeight)
    }

    static func rounded(size: CGFloat, weight: NSFont.Weight = .bold) -> NSFont {
        let base = NSFont.systemFont(ofSize: size, weight: weight)
        if let roundedDesc = base.fontDescriptor.withDesign(.rounded),
           let f = NSFont(descriptor: roundedDesc, size: size) {
            return f
        }
        return base
    }
}

// MARK: - NSColor Hex Helper

extension NSColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1.0) {
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        self.init(srgbRed: r, green: g, blue: b, alpha: alpha)
    }

    static func fromCSSHex(_ hexString: String?, fallback: NSColor = .white) -> NSColor {
        guard let raw = hexString?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return fallback
        }
        let cleaned = raw.hasPrefix("#") ? String(raw.dropFirst()) : raw
        guard cleaned.count == 6, let val = UInt32(cleaned, radix: 16) else {
            return fallback
        }
        return NSColor(hex: val)
    }
}
