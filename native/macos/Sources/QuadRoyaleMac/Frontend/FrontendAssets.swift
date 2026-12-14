import AppKit
import CoreGraphics
import CoreText
import Foundation
import SceneKit

// MARK: - Frontend Asset Image Cache (Loads & Renders NSImage from Backend URLs)

@MainActor
final class FrontendAssetCache {
    let repository: AssetRepository
    private var imageCache: [String: NSImage] = [:]

    init(repository: AssetRepository) {
        self.repository = repository
    }

    func cardImage(for cardId: CardId) -> NSImage {
        let key = "card:\(cardId.rawValue)"
        if let cached = imageCache[key] {
            return cached
        }
        if let url = repository.cardArtURL(for: cardId), let img = NSImage(contentsOf: url) {
            imageCache[key] = img
            return img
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
        if let url = repository.spriteURL(named: name), let img = NSImage(contentsOf: url) {
            imageCache[key] = img
            return img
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
        guard let url = repository.arenaCampusURL(), let img = NSImage(contentsOf: url) else {
            return nil
        }
        imageCache[key] = img
        return img
    }

    func loadingSplashImage() -> NSImage? {
        let key = "splash:loading"
        if let cached = imageCache[key] {
            return cached
        }
        guard let url = repository.loadingSplashURL(), let img = NSImage(contentsOf: url) else {
            return nil
        }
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

// MARK: - NSColor Hex Utilities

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

// MARK: - SceneKit World-to-Scene Elevation Projection

extension GameConstants {
    static func worldToScene(wx: Double, wy: Double, elevation: Double = 0.0) -> SCNVector3 {
        SCNVector3(CGFloat(wx - 9.0), CGFloat(elevation), CGFloat(wy - 16.0))
    }
}
