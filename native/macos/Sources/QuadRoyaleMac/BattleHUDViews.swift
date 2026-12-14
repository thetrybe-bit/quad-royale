import AppKit
import CoreGraphics
import Foundation
import QuartzCore

private func safeHudRoundedPath(rect: CGRect, radius: CGFloat) -> CGPath {
    guard rect.origin.x.isFinite, rect.origin.y.isFinite,
          rect.size.width.isFinite, rect.size.height.isFinite,
          rect.size.width > 0.0, rect.size.height > 0.0 else {
        return CGMutablePath()
    }
    let clamped = max(0.0, min(radius, min(rect.width, rect.height) * 0.5))
    if clamped <= 0.0 {
        return CGPath(rect: rect, transform: nil)
    }
    return CGPath(roundedRect: rect, cornerWidth: clamped, cornerHeight: clamped, transform: nil)
}

private func makeCenteredScaleTransform(scale: CGFloat, bounds: CGRect) -> CATransform3D {
    let cx = bounds.midX
    let cy = bounds.midY
    var t = CATransform3DMakeTranslation(cx, cy, 0.0)
    t = CATransform3DScale(t, scale, scale, 1.0)
    t = CATransform3DTranslate(t, -cx, -cy, 0.0)
    return t
}

private func makeCenteredTransform(scale: CGFloat, tx: CGFloat, ty: CGFloat, bounds: CGRect) -> CATransform3D {
    let cx = bounds.midX
    let cy = bounds.midY
    var t = CATransform3DMakeTranslation(cx + tx, cy + ty, 0.0)
    t = CATransform3DScale(t, scale, scale, 1.0)
    t = CATransform3DTranslate(t, -cx, -cy, 0.0)
    return t
}

@MainActor
private final class CardGrayscaleCache {
    static var cache: [CardId: NSImage] = [:]

    static func grayscaleImage(for cardId: CardId, source: NSImage) -> NSImage {
        if let hit = cache[cardId] { return hit }
        let pxW = max(1, min(256, Int((source.size.width * 2.0).rounded())))
        let pxH = max(1, min(256, Int((source.size.height * 2.0).rounded())))
        let colorSpace = CGColorSpaceCreateDeviceGray()
        guard let ctx = CGContext(
            data: nil,
            width: pxW,
            height: pxH,
            bitsPerComponent: 8,
            bytesPerRow: pxW,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ) else {
            return source
        }
        var proposedRect = CGRect(x: 0, y: 0, width: source.size.width, height: source.size.height)
        guard let cg = source.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil) else {
            return source
        }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: pxW, height: pxH))
        guard let grayCG = ctx.makeImage() else { return source }
        let out = NSImage(cgImage: grayCG, size: source.size)
        cache[cardId] = out
        return out
    }
}

/// Draws Supercell thick-black-stroked bold display text centered at `center` (AppKit non-flipped coordinates)
@MainActor
private func drawSupercellStrokedText(
    _ text: String,
    center: CGPoint,
    fontSize: CGFloat,
    fillColor: NSColor,
    strokeColor: NSColor = NSColor(hex: 0x05070E),
    strokeWidth: CGFloat = -5.2,
    shadowBlur: CGFloat = 4.0
) {
    let font = GameFont.display(size: fontSize, fallbackWeight: .black)
    let shadow = NSShadow()
    shadow.shadowColor = NSColor(white: 0.0, alpha: 0.88)
    shadow.shadowBlurRadius = shadowBlur
    shadow.shadowOffset = NSSize(width: 0.0, height: -2.2)

    let attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: fillColor,
        .strokeColor: strokeColor,
        .strokeWidth: NSNumber(value: Double(strokeWidth)),
        .shadow: shadow
    ]
    let attrStr = NSAttributedString(string: text, attributes: attrs)
    let sz = attrStr.size()
    attrStr.draw(at: NSPoint(x: center.x - sz.width * 0.5, y: center.y - sz.height * 0.5))
}

/// Draws a lush 3D Clash Royale golden crown with cyan-blue (player) or crimson (opponent) jeweled band (non-flipped CG: +Y is up)
@MainActor
private func drawRoyalCrownVector(
    in ctx: CGContext,
    rect: CGRect,
    isBlueBand: Bool,
    earned: Bool
) {
    guard rect.width > 6.0, rect.height > 6.0 else { return }
    let space = CGColorSpaceCreateDeviceRGB()
    let cx = rect.midX
    let w = rect.width
    let h = rect.height
    let botY = rect.minY + h * 0.08
    let bandTopY = rect.minY + h * 0.36
    let topY = rect.maxY - h * 0.06
    let midY = rect.minY + h * 0.54

    // Crown golden silhouette (3 bold royal peaks with flared sides)
    let crown = CGMutablePath()
    crown.move(to: CGPoint(x: cx - w * 0.42, y: botY))
    crown.addLine(to: CGPoint(x: cx - w * 0.50, y: topY - h * 0.14))
    crown.addLine(to: CGPoint(x: cx - w * 0.21, y: midY))
    crown.addLine(to: CGPoint(x: cx, y: topY))
    crown.addLine(to: CGPoint(x: cx + w * 0.21, y: midY))
    crown.addLine(to: CGPoint(x: cx + w * 0.50, y: topY - h * 0.14))
    crown.addLine(to: CGPoint(x: cx + w * 0.42, y: botY))
    crown.closeSubpath()

    ctx.saveGState()
    if earned {
        ctx.setShadow(
            offset: CGSize(width: 0.0, height: -2.2),
            blur: 5.0,
            color: NSColor(hex: 0x05070E, alpha: 0.65).cgColor
        )
    }
    ctx.addPath(crown)
    ctx.setFillColor(earned ? NSColor(hex: 0xD97706).cgColor : NSColor(hex: 0x1E293B, alpha: 0.48).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    if !earned {
        ctx.saveGState()
        ctx.addPath(crown)
        ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.18).cgColor)
        ctx.setLineWidth(1.2)
        ctx.strokePath()
        ctx.restoreGState()
        return
    }

    // Metallic gold gradient body
    ctx.saveGState()
    ctx.addPath(crown)
    ctx.clip()
    let goldCols: CFArray = [
        NSColor(hex: 0xFFF9C4).cgColor,
        NSColor(hex: 0xFACC15).cgColor,
        NSColor(hex: 0xEA8C00).cgColor,
        NSColor(hex: 0xB45309).cgColor
    ] as CFArray
    if let grad = CGGradient(colorsSpace: space, colors: goldCols, locations: [0.0, 0.36, 0.72, 1.0]) {
        ctx.drawLinearGradient(
            grad,
            start: CGPoint(x: cx, y: topY),
            end: CGPoint(x: cx, y: botY),
            options: []
        )
    }

    // Jeweled royal band along base of crown (matching cr_ref_victory.png cyan-blue / crimson band)
    let bandRect = CGRect(x: cx - w * 0.48, y: botY, width: w * 0.96, height: bandTopY - botY)
    let bandCols: CFArray = isBlueBand
        ? [NSColor(hex: 0x38BDF8).cgColor, NSColor(hex: 0x0284C7).cgColor] as CFArray
        : [NSColor(hex: 0xFB7185).cgColor, NSColor(hex: 0xBE123C).cgColor] as CFArray
    if let bGrad = CGGradient(colorsSpace: space, colors: bandCols, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            bGrad,
            start: CGPoint(x: cx, y: bandRect.maxY),
            end: CGPoint(x: cx, y: bandRect.minY),
            options: []
        )
    }
    ctx.setFillColor(NSColor(white: 1.0, alpha: 0.32).cgColor)
    ctx.fill(CGRect(x: bandRect.minX, y: bandRect.maxY - 2.0, width: bandRect.width, height: 1.8))
    ctx.restoreGState()

    // Crisp brown-gold royal outline + center diamond jewel on the band
    ctx.saveGState()
    ctx.addPath(crown)
    ctx.setStrokeColor(NSColor(hex: 0x6B2D00).cgColor)
    ctx.setLineWidth(1.6)
    ctx.setLineJoin(.round)
    ctx.strokePath()

    let gSize = max(3.6, w * 0.14)
    let gY = (botY + bandTopY) * 0.5
    let diamond = CGMutablePath()
    diamond.move(to: CGPoint(x: cx, y: gY + gSize * 0.65))
    diamond.addLine(to: CGPoint(x: cx + gSize * 0.55, y: gY))
    diamond.addLine(to: CGPoint(x: cx, y: gY - gSize * 0.65))
    diamond.addLine(to: CGPoint(x: cx - gSize * 0.55, y: gY))
    diamond.closeSubpath()
    ctx.addPath(diamond)
    ctx.setFillColor(NSColor(hex: 0xFEF08A).cgColor)
    ctx.fillPath()
    ctx.addPath(diamond)
    ctx.setStrokeColor(NSColor(hex: 0x78350F).cgColor)
    ctx.setLineWidth(0.9)
    ctx.strokePath()
    ctx.restoreGState()
}

/// Layer-backed vibrant magenta-purple elixir bar gradient (safe parent for sheen & pip-flash NSView subviews)
@MainActor
private final class ElixirFillGradientView: NSView {
    private let gradLayer = CAGradientLayer()
    private let specularLayer = CALayer()
    private let edgeGlowLayer = CALayer()
    private var isInfMode: Bool = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = 4.5
        layer?.masksToBounds = true

        gradLayer.startPoint = CGPoint(x: 0.5, y: 1.0)
        gradLayer.endPoint = CGPoint(x: 0.5, y: 0.0)
        gradLayer.cornerRadius = 4.5
        gradLayer.masksToBounds = true
        layer?.insertSublayer(gradLayer, at: 0)

        specularLayer.backgroundColor = NSColor(hex: 0xFFD6FF, alpha: 0.44).cgColor
        gradLayer.addSublayer(specularLayer)

        edgeGlowLayer.backgroundColor = NSColor(hex: 0xFFFFFF, alpha: 0.72).cgColor
        gradLayer.addSublayer(edgeGlowLayer)

        applyPalette(infinite: false)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let w = bounds.width
        let h = bounds.height
        gradLayer.frame = bounds
        specularLayer.frame = CGRect(x: 0.0, y: max(0.0, h - 4.2), width: w, height: 3.2)
        edgeGlowLayer.frame = CGRect(x: max(0.0, w - 2.6), y: 0.0, width: 2.6, height: h)
        CATransaction.commit()
    }

    func applyPalette(infinite: Bool) {
        if infinite == isInfMode && gradLayer.colors != nil { return }
        isInfMode = infinite
        if infinite {
            gradLayer.colors = [
                NSColor(hex: 0xFDE047).cgColor,
                NSColor(hex: 0xF59E0B).cgColor,
                NSColor(hex: 0xB45309).cgColor
            ]
        } else {
            // Authentic saturated Clash Royale magenta-purple (#EC3AE8 -> #A617B4)
            gradLayer.colors = [
                NSColor(hex: 0xFA5CF4).cgColor,
                NSColor(hex: 0xEC3AE8).cgColor,
                NSColor(hex: 0xA617B4).cgColor
            ]
        }
        gradLayer.locations = [0.0, 0.45, 1.0]
    }
}

/// Pure layer-hosting gold-purple sheen sweep for Double-Elixir / Overtime on the rich magenta elixir bar
@MainActor
private final class ElixirSheenOverlayView: NSView {
    private let gradLayer = CAGradientLayer()
    private var isActiveSheen: Bool = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        gradLayer.colors = [
            NSColor(hex: 0xFDE047, alpha: 0.0).cgColor,
            NSColor(hex: 0xFEF08A, alpha: 0.56).cgColor,
            NSColor(hex: 0xF472B6, alpha: 0.52).cgColor,
            NSColor(hex: 0xFDE047, alpha: 0.36).cgColor,
            NSColor(hex: 0xA617B4, alpha: 0.0).cgColor
        ]
        gradLayer.locations = [0.0, 0.25, 0.5, 0.75, 1.0]
        gradLayer.startPoint = CGPoint(x: 0.0, y: 0.3)
        gradLayer.endPoint = CGPoint(x: 1.0, y: 0.7)
        self.layer = gradLayer
        self.wantsLayer = true
        self.isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func setActive(_ active: Bool) {
        guard active != isActiveSheen else { return }
        isActiveSheen = active
        if active {
            isHidden = false
            let sweep = CABasicAnimation(keyPath: "locations")
            sweep.fromValue = [-0.95, -0.70, -0.50, -0.30, -0.05] as [NSNumber]
            sweep.toValue = [1.05, 1.30, 1.50, 1.70, 1.95] as [NSNumber]
            sweep.duration = 1.15
            sweep.repeatCount = .infinity
            sweep.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            gradLayer.add(sweep, forKey: "doubleElixirSheen")
        } else {
            gradLayer.removeAnimation(forKey: "doubleElixirSheen")
            isHidden = true
        }
    }
}

/// Pure layer-hosting white-magenta flash overlay triggered whenever a whole elixir pip is gained
@MainActor
private final class ElixirPipFlashView: NSView {
    private let flashLayer = CALayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        flashLayer.backgroundColor = NSColor(hex: 0xFFF0FF).cgColor
        flashLayer.opacity = 0.0
        self.layer = flashLayer
        self.wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func triggerFlash() {
        flashLayer.removeAnimation(forKey: "pipGainFlash")
        let anim = CABasicAnimation(keyPath: "opacity")
        anim.fromValue = 0.62
        anim.toValue = 0.0
        anim.duration = 0.18
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        flashLayer.add(anim, forKey: "pipGainFlash")
    }

    func reset() {
        flashLayer.removeAnimation(forKey: "pipGainFlash")
        flashLayer.opacity = 0.0
    }
}

// MARK: - Battle Top HUD Bar (Mute, Bot ∞ Toggle, Leave, Blue/Red Crowns, Timer & Phase Pill)

@MainActor
protocol BattleHUDDelegate: AnyObject {
    func battleHudDidToggleMute()
    func battleHudDidToggleInfiniteElixir()
    func battleHudDidOpenSettings()
    func battleHudDidRequestLeave()
    func battleHudDidSelectSlot(_ slotIndex: Int?)
    func battleHudDidDragSlot(_ slotIndex: Int, windowPoint: NSPoint)
    func battleHudDidReleaseDrag(_ slotIndex: Int, windowPoint: NSPoint, didMoveAsDrag: Bool)
}

@MainActor
private final class ElixirTicksOverlayView: NSView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext, bounds.width > 20.0 else { return }
        ctx.setFillColor(NSColor(hex: 0x0A0F1E, alpha: 0.58).cgColor)
        let step = bounds.width / 10.0
        for i in 1..<10 {
            let x = (step * CGFloat(i)).rounded()
            ctx.fill(CGRect(x: x, y: 0.0, width: 1.0, height: bounds.height))
        }
    }
}

/// Glowing magenta ×2 Elixir Drop floating below the top-right timer plaque during Double Elixir / Overtime (cr_ref_victory.png)
@MainActor
private final class DoubleElixirDropBadgeView: NSView {
    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func setActive(_ active: Bool) {
        if active && isHidden {
            isHidden = false
            layoutSubtreeIfNeeded()
            if bounds.width > 4.0, let layer {
                let pop = CAKeyframeAnimation(keyPath: "transform")
                pop.values = [
                    NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.4, bounds: bounds)),
                    NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.24, bounds: bounds)),
                    NSValue(caTransform3D: CATransform3DIdentity)
                ]
                pop.keyTimes = [0.0, 0.55, 1.0]
                pop.duration = 0.34
                pop.timingFunction = CAMediaTimingFunction(name: .easeOut)
                layer.add(pop, forKey: "x2DropPop")
            }
        } else if !active && !isHidden {
            layer?.removeAllAnimations()
            isHidden = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 8.0, bounds.height > 8.0 else { return }

        let inset: CGFloat = 2.0
        let w = bounds.width - inset * 2.0
        let h = bounds.height - inset * 2.0
        let cx = bounds.midX
        let topY = bounds.maxY - inset
        let botY = bounds.minY + inset
        let r = min(w * 0.48, h * 0.34)
        let bellyY = botY + r

        let drop = CGMutablePath()
        drop.move(to: CGPoint(x: cx, y: topY))
        drop.addCurve(
            to: CGPoint(x: cx - r, y: bellyY),
            control1: CGPoint(x: cx - r * 0.18, y: topY - h * 0.22),
            control2: CGPoint(x: cx - r, y: bellyY + r * 0.74)
        )
        drop.addArc(center: CGPoint(x: cx, y: bellyY), radius: r, startAngle: .pi, endAngle: .pi * 2.0, clockwise: false)
        drop.addCurve(
            to: CGPoint(x: cx, y: topY),
            control1: CGPoint(x: cx + r, y: bellyY + r * 0.74),
            control2: CGPoint(x: cx + r * 0.18, y: topY - h * 0.22)
        )
        drop.closeSubpath()

        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: 7.0, color: NSColor(hex: 0xEC3AE8, alpha: 0.85).cgColor)
        ctx.addPath(drop)
        ctx.setFillColor(NSColor(hex: 0xC026D3).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(drop)
        ctx.clip()
        let space = CGColorSpaceCreateDeviceRGB()
        let cols: CFArray = [
            NSColor(hex: 0xFF9BFF).cgColor,
            NSColor(hex: 0xEC3AE8).cgColor,
            NSColor(hex: 0x7E1299).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: cols, locations: [0.0, 0.45, 1.0]) {
            ctx.drawLinearGradient(grad, start: CGPoint(x: cx, y: topY), end: CGPoint(x: cx, y: botY), options: [])
        }
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(drop)
        ctx.setStrokeColor(NSColor(hex: 0xFEF08A, alpha: 0.92).cgColor)
        ctx.setLineWidth(1.6)
        ctx.strokePath()
        ctx.restoreGState()

        drawSupercellStrokedText(
            "×2",
            center: CGPoint(x: cx, y: bellyY + 1.0),
            fontSize: 13.5,
            fillColor: NSColor(hex: 0xFEF08A),
            strokeColor: NSColor(hex: 0x3B0764),
            strokeWidth: -4.2,
            shadowBlur: 2.0
        )
    }
}

/// Floating Clash Royale Opponent Crest + Nameplate (top-left, borderless stroked text, cr_ref_start.png)
@MainActor
private final class FloatingOpponentBadgeView: NSView {
    var opponentName: String = "AI 指挥官 · 普通" {
        didSet {
            if opponentName != oldValue { needsDisplay = true }
        }
    }
    var subtitleText: String = "摩登都市校园" {
        didSet {
            if subtitleText != oldValue { needsDisplay = true }
        }
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 20.0, bounds.height > 16.0 else { return }

        // Mini gold-rimmed crest shield on the left
        let sSize: CGFloat = 24.0
        let sx: CGFloat = 2.0
        let sy = bounds.midY - sSize * 0.5
        let shield = CGMutablePath()
        shield.move(to: CGPoint(x: sx, y: sy + sSize * 0.88))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.5, y: sy + sSize))
        shield.addLine(to: CGPoint(x: sx + sSize, y: sy + sSize * 0.88))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.92, y: sy + sSize * 0.28))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.5, y: sy))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.08, y: sy + sSize * 0.28))
        shield.closeSubpath()

        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0.0, height: -1.5), blur: 3.0, color: NSColor(white: 0.0, alpha: 0.72).cgColor)
        ctx.addPath(shield)
        ctx.setFillColor(NSColor(hex: 0xC81D4E).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(shield)
        ctx.setStrokeColor(NSColor(hex: 0xFACC15).cgColor)
        ctx.setLineWidth(1.6)
        ctx.strokePath()
        ctx.restoreGState()

        // Mini star inside shield
        let dotRect = CGRect(x: sx + sSize * 0.34, y: sy + sSize * 0.38, width: sSize * 0.32, height: sSize * 0.32)
        ctx.setFillColor(NSColor(hex: 0xFEF08A).cgColor)
        ctx.fillEllipse(in: dotRect)

        // Crisp white-black-stroked opponent name (non-flipped CG: higher Y is top)
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(white: 0.0, alpha: 0.88)
        shadow.shadowBlurRadius = 2.2
        shadow.shadowOffset = NSSize(width: 0.0, height: -1.2)
        let nameAttr = NSAttributedString(
            string: opponentName,
            attributes: [
                .font: GameFont.display(size: 13.5, fallbackWeight: .heavy),
                .foregroundColor: NSColor(hex: 0xFEF3C7),
                .strokeColor: NSColor(hex: 0x05070E),
                .strokeWidth: NSNumber(value: -4.2),
                .shadow: shadow
            ]
        )
        nameAttr.draw(at: NSPoint(x: sx + sSize + 6.0, y: bounds.midY - 1.0))

        let subAttr = NSAttributedString(
            string: subtitleText,
            attributes: [
                .font: NSFont.systemFont(ofSize: 9.5, weight: .bold),
                .foregroundColor: NSColor(hex: 0xE2E8F0),
                .strokeColor: NSColor(hex: 0x05070E),
                .strokeWidth: NSNumber(value: -3.2),
                .shadow: shadow
            ]
        )
        subAttr.draw(at: NSPoint(x: sx + sSize + 6.0, y: bounds.minY + 1.0))
    }
}

/// Floating Transparent Clash Royale Top Corners (no heavy opaque top bar — 3D arena fills top edge!)
@MainActor
final class BattleTopBarView: NSView {
    weak var delegate: BattleHUDDelegate?

    private let leftCluster = NSView()
    private let opponentBadge = FloatingOpponentBadgeView(frame: .zero)
    private let muteBtn: StyledActionButton
    private let infiniteBtn: StyledActionButton
    private let settingsBtn: StyledActionButton
    private let leaveBtn: StyledActionButton

    private let timerPlaque = NSView()
    private let timerCaptionLabel = NSTextField(labelWithString: "剩余时间:")
    private let timerLabel = NSTextField(labelWithString: "3:00")
    private let doubleDropBadge = DoubleElixirDropBadgeView(frame: .zero)

    override init(frame frameRect: NSRect) {
        let circleBg = NSColor(hex: 0x0C1324, alpha: 0.72)
        let circleBorder = NSColor(white: 1.0, alpha: 0.24)
        self.muteBtn = StyledActionButton(title: "🔊", bgColor: circleBg, borderColor: circleBorder, fontSize: 12.0, cornerRadius: 13.0)
        self.infiniteBtn = StyledActionButton(title: "∞", bgColor: circleBg, borderColor: circleBorder, fontSize: 13.5, weight: .heavy, cornerRadius: 13.0)
        self.settingsBtn = StyledActionButton(title: "⚙", bgColor: circleBg, borderColor: circleBorder, fontSize: 13.0, weight: .bold, cornerRadius: 13.0)
        self.leaveBtn = StyledActionButton(title: "✕", bgColor: circleBg, borderColor: circleBorder, fontSize: 12.0, weight: .bold, cornerRadius: 13.0)
        super.init(frame: frameRect)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden else { return nil }
        let local = convert(point, from: superview)
        if leftCluster.frame.contains(local) {
            return super.hitTest(point)
        }
        return nil
    }

    private func setupViews() {
        leftCluster.translatesAutoresizingMaskIntoConstraints = false
        addSubview(leftCluster)

        opponentBadge.translatesAutoresizingMaskIntoConstraints = false
        leftCluster.addSubview(opponentBadge)

        muteBtn.target = self
        muteBtn.action = #selector(onMute)
        infiniteBtn.target = self
        infiniteBtn.action = #selector(onInfinite)
        settingsBtn.target = self
        settingsBtn.action = #selector(onSettings)
        settingsBtn.toolTip = "托盘皮肤与画质设置"
        leaveBtn.target = self
        leaveBtn.action = #selector(onLeave)
        leaveBtn.toolTip = "退出对局"

        let btnStack = NSStackView(views: [muteBtn, infiniteBtn, settingsBtn, leaveBtn])
        btnStack.translatesAutoresizingMaskIntoConstraints = false
        btnStack.orientation = .horizontal
        btnStack.spacing = 5
        leftCluster.addSubview(btnStack)

        muteBtn.widthAnchor.constraint(equalToConstant: 26).isActive = true
        muteBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true
        infiniteBtn.widthAnchor.constraint(equalToConstant: 26).isActive = true
        infiniteBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true
        settingsBtn.widthAnchor.constraint(equalToConstant: 26).isActive = true
        settingsBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true
        leaveBtn.widthAnchor.constraint(equalToConstant: 26).isActive = true
        leaveBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true

        // Top-Right dark-glass beveled timer plaque (cr_ref_start.png / cr_ref_victory.png)
        timerPlaque.translatesAutoresizingMaskIntoConstraints = false
        timerPlaque.wantsLayer = true
        timerPlaque.layer?.backgroundColor = NSColor(hex: 0x0B1020, alpha: 0.80).cgColor
        timerPlaque.layer?.cornerRadius = 10.0
        timerPlaque.layer?.borderWidth = 1.4
        timerPlaque.layer?.borderColor = NSColor(white: 1.0, alpha: 0.22).cgColor
        timerPlaque.layer?.shadowColor = NSColor.black.cgColor
        timerPlaque.layer?.shadowOpacity = 0.55
        timerPlaque.layer?.shadowRadius = 6.0
        timerPlaque.layer?.shadowOffset = CGSize(width: 0.0, height: -2.0)
        addSubview(timerPlaque)

        timerCaptionLabel.translatesAutoresizingMaskIntoConstraints = false
        timerCaptionLabel.font = NSFont.systemFont(ofSize: 9.5, weight: .bold)
        timerCaptionLabel.textColor = NSColor(hex: 0xCBD5E1)
        timerCaptionLabel.alignment = .center
        timerPlaque.addSubview(timerCaptionLabel)

        timerLabel.translatesAutoresizingMaskIntoConstraints = false
        timerLabel.font = GameFont.display(size: 19.0, fallbackWeight: .black)
        timerLabel.textColor = .white
        timerLabel.alignment = .center
        timerPlaque.addSubview(timerLabel)

        doubleDropBadge.translatesAutoresizingMaskIntoConstraints = false
        addSubview(doubleDropBadge)

        NSLayoutConstraint.activate([
            leftCluster.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            leftCluster.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            leftCluster.widthAnchor.constraint(lessThanOrEqualToConstant: 210),

            opponentBadge.topAnchor.constraint(equalTo: leftCluster.topAnchor),
            opponentBadge.leadingAnchor.constraint(equalTo: leftCluster.leadingAnchor),
            opponentBadge.trailingAnchor.constraint(equalTo: leftCluster.trailingAnchor),
            opponentBadge.widthAnchor.constraint(greaterThanOrEqualToConstant: 148),
            opponentBadge.heightAnchor.constraint(equalToConstant: 32),

            btnStack.topAnchor.constraint(equalTo: opponentBadge.bottomAnchor, constant: 4),
            btnStack.leadingAnchor.constraint(equalTo: leftCluster.leadingAnchor, constant: 2),
            btnStack.bottomAnchor.constraint(equalTo: leftCluster.bottomAnchor),

            timerPlaque.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            timerPlaque.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            timerPlaque.widthAnchor.constraint(equalToConstant: 88),
            timerPlaque.heightAnchor.constraint(equalToConstant: 44),

            timerCaptionLabel.topAnchor.constraint(equalTo: timerPlaque.topAnchor, constant: 4),
            timerCaptionLabel.leadingAnchor.constraint(equalTo: timerPlaque.leadingAnchor, constant: 4),
            timerCaptionLabel.trailingAnchor.constraint(equalTo: timerPlaque.trailingAnchor, constant: -4),

            timerLabel.topAnchor.constraint(equalTo: timerCaptionLabel.bottomAnchor, constant: -1),
            timerLabel.leadingAnchor.constraint(equalTo: timerPlaque.leadingAnchor, constant: 4),
            timerLabel.trailingAnchor.constraint(equalTo: timerPlaque.trailingAnchor, constant: -4),

            doubleDropBadge.topAnchor.constraint(equalTo: timerPlaque.bottomAnchor, constant: 4),
            doubleDropBadge.centerXAnchor.constraint(equalTo: timerPlaque.centerXAnchor),
            doubleDropBadge.widthAnchor.constraint(equalToConstant: 36),
            doubleDropBadge.heightAnchor.constraint(equalToConstant: 42)
        ])
    }

    func setMuted(_ muted: Bool) {
        muteBtn.setButtonTitle(muted ? "🔇" : "🔊")
    }

    func setOpponentName(_ name: String, subtitle: String = "摩登都市校园") {
        opponentBadge.opponentName = name
        opponentBadge.subtitleText = subtitle
    }

    func setMatchMode(_ mode: MatchMode) {
        infiniteBtn.isHidden = (mode != .bot)
        leaveBtn.setButtonTitle("✕")
    }

    func setReplayMode(_ isReplay: Bool) {
        if isReplay {
            infiniteBtn.isHidden = true
            leaveBtn.setButtonTitle("✕")
            opponentBadge.opponentName = "3D 战报回放"
            opponentBadge.subtitleText = "摩登都市校园"
        }
    }

    func applyGlassBlur(_ enabled: Bool) {
        timerPlaque.layer?.backgroundColor = NSColor(hex: 0x0B1020, alpha: enabled ? 0.78 : 0.94).cgColor
    }

    func update(snapshot: GameStateSnapshot) {
        let secs = max(0, Int(ceil(snapshot.timeRemaining)))
        let m = secs / 60
        let s = secs % 60
        let formatted = String(format: "%d:%02d", m, s)
        if timerLabel.stringValue != formatted {
            timerLabel.stringValue = formatted
        }

        if snapshot.phase == .overtime {
            timerCaptionLabel.stringValue = "加时赛:"
            timerCaptionLabel.textColor = NSColor(hex: 0xFCA5A5)
            timerLabel.textColor = NSColor(hex: 0xFF6B6B)
            timerPlaque.layer?.borderColor = NSColor(hex: 0xEF4444, alpha: 0.75).cgColor
        } else {
            timerCaptionLabel.stringValue = "剩余时间:"
            timerCaptionLabel.textColor = NSColor(hex: 0xCBD5E1)
            timerLabel.textColor = (secs <= 10) ? NSColor(hex: 0xFEF08A) : .white
            timerPlaque.layer?.borderColor = snapshot.doubleElixir
                ? NSColor(hex: 0xEC3AE8, alpha: 0.72).cgColor
                : NSColor(white: 1.0, alpha: 0.22).cgColor
        }

        let isInf = snapshot.infiniteElixir ?? false
        doubleDropBadge.setActive(!isInf && (snapshot.doubleElixir || snapshot.phase == .overtime))

        infiniteBtn.updatePalette(
            bgColor: isInf ? NSColor(hex: 0x9333EA) : NSColor(hex: 0x0C1324, alpha: 0.72),
            borderColor: isInf ? NSColor(hex: 0xF5D0FE, alpha: 0.85) : NSColor(white: 1.0, alpha: 0.24)
        )
    }

    @objc private func onMute() { delegate?.battleHudDidToggleMute() }
    @objc private func onInfinite() { delegate?.battleHudDidToggleInfiniteElixir() }
    @objc private func onSettings() { delegate?.battleHudDidOpenSettings() }
    @objc private func onLeave() { delegate?.battleHudDidRequestLeave() }
}

/// Floating Red (top) / Blue (bottom) Crown Score Shields hugging the right river edge (cr_gameplay_3crown.mp4)
@MainActor
private final class SingleRiverCrownBadgeView: NSView {
    private let isMine: Bool
    var count: Int = 0 {
        didSet {
            if count != oldValue { needsDisplay = true }
        }
    }

    init(isMine: Bool) {
        self.isMine = isMine
        super.init(frame: .zero)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func popScale() {
        guard let layer, bounds.width > 4.0 else { return }
        let anim = CAKeyframeAnimation(keyPath: "transform")
        anim.values = [
            NSValue(caTransform3D: CATransform3DIdentity),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.38, bounds: bounds)),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.94, bounds: bounds)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        anim.keyTimes = [0.0, 0.36, 0.72, 1.0]
        anim.duration = 0.30
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(anim, forKey: "riverCrownPop")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 8.0, bounds.height > 8.0 else { return }

        let rect = bounds.insetBy(dx: 1.5, dy: 1.5)
        let path = safeHudRoundedPath(rect: rect, radius: 9.0)
        let space = CGColorSpaceCreateDeviceRGB()

        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0.0, height: -1.5), blur: 4.0, color: NSColor(white: 0.0, alpha: 0.65).cgColor)
        ctx.addPath(path)
        ctx.setFillColor(NSColor(hex: isMine ? 0x1D4ED8 : 0xB91C1C).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        let cols: CFArray = isMine
            ? [NSColor(hex: 0x3B82F6).cgColor, NSColor(hex: 0x1D4ED8).cgColor, NSColor(hex: 0x0F2D6B).cgColor] as CFArray
            : [NSColor(hex: 0xF43F5E).cgColor, NSColor(hex: 0xBE123C).cgColor, NSColor(hex: 0x7F1D1D).cgColor] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: cols, locations: [0.0, 0.5, 1.0]) {
            ctx.drawLinearGradient(grad, start: CGPoint(x: rect.midX, y: rect.maxY), end: CGPoint(x: rect.midX, y: rect.minY), options: [])
        }
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(path)
        ctx.setStrokeColor(NSColor(hex: isMine ? 0x93C5FD : 0xFDA4AF, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.4)
        ctx.strokePath()
        ctx.restoreGState()

        // Mini crown top + bold stroked digit bottom
        let crownRect = CGRect(x: rect.midX - 9.0, y: rect.maxY - 13.5, width: 18.0, height: 11.5)
        drawRoyalCrownVector(in: ctx, rect: crownRect, isBlueBand: isMine, earned: true)

        drawSupercellStrokedText(
            "\(count)",
            center: CGPoint(x: rect.midX, y: rect.minY + 11.5),
            fontSize: 15.0,
            fillColor: .white,
            strokeColor: NSColor(hex: 0x05070E),
            strokeWidth: -4.2,
            shadowBlur: 1.5
        )
    }
}

@MainActor
final class RightEdgeCrownBadgesView: NSView {
    private let enemyBadge = SingleRiverCrownBadgeView(isMine: false)
    private let myBadge = SingleRiverCrownBadgeView(isMine: true)

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true

        enemyBadge.translatesAutoresizingMaskIntoConstraints = false
        myBadge.translatesAutoresizingMaskIntoConstraints = false
        addSubview(enemyBadge)
        addSubview(myBadge)

        NSLayoutConstraint.activate([
            enemyBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            enemyBadge.bottomAnchor.constraint(equalTo: centerYAnchor, constant: -30),
            enemyBadge.widthAnchor.constraint(equalToConstant: 36),
            enemyBadge.heightAnchor.constraint(equalToConstant: 38),

            myBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            myBadge.topAnchor.constraint(equalTo: centerYAnchor, constant: -16),
            myBadge.widthAnchor.constraint(equalToConstant: 36),
            myBadge.heightAnchor.constraint(equalToConstant: 38)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func update(myCrowns: Int, enemyCrowns: Int) {
        myBadge.count = myCrowns
        enemyBadge.count = enemyCrowns
    }

    func resetCounts() {
        myBadge.count = 0
        enemyBadge.count = 0
    }

    func crownAnchorInView(_ targetView: NSView, isMine: Bool) -> CGPoint {
        let badge = isMine ? myBadge : enemyBadge
        let centerInBadge = NSPoint(x: badge.bounds.midX, y: badge.bounds.midY)
        return targetView.convert(centerInBadge, from: badge)
    }

    func popCrownScore(isMine: Bool) {
        (isMine ? myBadge : enemyBadge).popScale()
    }
}

// MARK: - Interactive Hand Card Slot (Royal Frame, Grayscale->Liquid Rise->Color Flash, Bottom-Center Purple Teardrop)

@MainActor
final class HandCardSlotView: NSView {
    let slotIndex: Int
    var onDragMove: ((Int, NSPoint) -> Void)?
    var onDragRelease: ((Int, NSPoint, Bool) -> Void)?
    var onCardCycled: (() -> Void)?
    var onCardBecameReady: (() -> Void)?

    private let cardFrame = NSView()
    private let imageView = NSImageView()
    private let nameBanner = NSView()
    private let nameLabel = NSTextField(labelWithString: "")
    private let costDrop = ElixirTeardropBadgeView(costText: "", fontSize: 12.0)
    private let keyBadge = NSTextField(labelWithString: "")
    private let chargeFillView = NSView()
    private let chargeMeniscusLine = NSView()
    private var chargeFillHeightConstraint: NSLayoutConstraint?
    private var lastChargeRatio: Double = 0.0

    private(set) var currentCardId: CardId?
    private var colorImage: NSImage?
    private var grayImage: NSImage?
    private var isAffordable: Bool = false
    private var isSelected: Bool = false
    private var isPressedDown: Bool = false
    private var dealSeq: Int = 0
    private var mouseDownPoint: NSPoint = .zero
    private var draggedBeyondThreshold: Bool = false

    init(slotIndex: Int) {
        self.slotIndex = slotIndex
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = false
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews() {
        cardFrame.translatesAutoresizingMaskIntoConstraints = false
        cardFrame.wantsLayer = true
        cardFrame.layer?.cornerRadius = 9.0
        cardFrame.layer?.masksToBounds = true
        cardFrame.layer?.backgroundColor = NSColor(hex: 0x0F1C36, alpha: 0.98).cgColor
        cardFrame.layer?.borderWidth = 2.0
        cardFrame.layer?.borderColor = NSColor(hex: 0xCBD5E1, alpha: 0.82).cgColor
        addSubview(cardFrame)

        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.imageScaling = .scaleProportionallyUpOrDown
        imageView.wantsLayer = true
        imageView.layer?.cornerRadius = 6.5
        imageView.layer?.masksToBounds = true
        cardFrame.addSubview(imageView)

        // Bottom-to-top translucent liquid charge fill when elixir < cost (cr_gameplay_3crown.mp4 00:34-00:49)
        chargeFillView.translatesAutoresizingMaskIntoConstraints = false
        chargeFillView.wantsLayer = true
        chargeFillView.layer?.backgroundColor = NSColor(hex: 0xEC3AE8, alpha: 0.30).cgColor
        chargeFillView.isHidden = true
        cardFrame.addSubview(chargeFillView)

        chargeMeniscusLine.translatesAutoresizingMaskIntoConstraints = false
        chargeMeniscusLine.wantsLayer = true
        chargeMeniscusLine.layer?.backgroundColor = NSColor(hex: 0xF9A8FF, alpha: 0.96).cgColor
        chargeFillView.addSubview(chargeMeniscusLine)

        let chargeH = chargeFillView.heightAnchor.constraint(equalTo: cardFrame.heightAnchor, multiplier: 0.01)
        self.chargeFillHeightConstraint = chargeH

        nameBanner.translatesAutoresizingMaskIntoConstraints = false
        nameBanner.wantsLayer = true
        nameBanner.layer?.backgroundColor = NSColor(hex: 0x081022, alpha: 0.86).cgColor
        cardFrame.addSubview(nameBanner)

        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.font = NSFont.systemFont(ofSize: 9.5, weight: .bold)
        nameLabel.textColor = .white
        nameLabel.alignment = .center
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        nameBanner.addSubview(nameLabel)

        keyBadge.translatesAutoresizingMaskIntoConstraints = false
        keyBadge.stringValue = "\(slotIndex + 1)"
        keyBadge.font = NSFont.monospacedDigitSystemFont(ofSize: 8.0, weight: .bold)
        keyBadge.textColor = NSColor(hex: 0xE2E8F0, alpha: 0.85)
        keyBadge.alignment = .center
        keyBadge.wantsLayer = true
        keyBadge.layer?.backgroundColor = NSColor(hex: 0x080F1E, alpha: 0.62).cgColor
        keyBadge.layer?.cornerRadius = 4.0
        cardFrame.addSubview(keyBadge)

        // Glossy Purple Teardrop Cost Badge centered at BOTTOM EDGE protruding slightly below frame (cr_ref_start.png)
        costDrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(costDrop)

        NSLayoutConstraint.activate([
            cardFrame.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            cardFrame.leadingAnchor.constraint(equalTo: leadingAnchor),
            cardFrame.trailingAnchor.constraint(equalTo: trailingAnchor),
            cardFrame.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),

            nameBanner.leadingAnchor.constraint(equalTo: cardFrame.leadingAnchor),
            nameBanner.trailingAnchor.constraint(equalTo: cardFrame.trailingAnchor),
            nameBanner.bottomAnchor.constraint(equalTo: cardFrame.bottomAnchor, constant: -13),
            nameBanner.heightAnchor.constraint(equalToConstant: 14),

            nameLabel.leadingAnchor.constraint(equalTo: nameBanner.leadingAnchor, constant: 2),
            nameLabel.trailingAnchor.constraint(equalTo: nameBanner.trailingAnchor, constant: -2),
            nameLabel.centerYAnchor.constraint(equalTo: nameBanner.centerYAnchor),

            imageView.topAnchor.constraint(equalTo: cardFrame.topAnchor, constant: 2.5),
            imageView.leadingAnchor.constraint(equalTo: cardFrame.leadingAnchor, constant: 2.5),
            imageView.trailingAnchor.constraint(equalTo: cardFrame.trailingAnchor, constant: -2.5),
            imageView.bottomAnchor.constraint(equalTo: nameBanner.topAnchor),

            chargeFillView.bottomAnchor.constraint(equalTo: cardFrame.bottomAnchor),
            chargeFillView.leadingAnchor.constraint(equalTo: cardFrame.leadingAnchor),
            chargeFillView.trailingAnchor.constraint(equalTo: cardFrame.trailingAnchor),
            chargeH,

            chargeMeniscusLine.topAnchor.constraint(equalTo: chargeFillView.topAnchor),
            chargeMeniscusLine.leadingAnchor.constraint(equalTo: chargeFillView.leadingAnchor),
            chargeMeniscusLine.trailingAnchor.constraint(equalTo: chargeFillView.trailingAnchor),
            chargeMeniscusLine.heightAnchor.constraint(equalToConstant: 2.2),

            keyBadge.topAnchor.constraint(equalTo: cardFrame.topAnchor, constant: 3),
            keyBadge.trailingAnchor.constraint(equalTo: cardFrame.trailingAnchor, constant: -3),
            keyBadge.widthAnchor.constraint(equalToConstant: 13),
            keyBadge.heightAnchor.constraint(equalToConstant: 13),

            costDrop.centerXAnchor.constraint(equalTo: cardFrame.centerXAnchor),
            costDrop.centerYAnchor.constraint(equalTo: cardFrame.bottomAnchor),
            costDrop.widthAnchor.constraint(equalToConstant: 22),
            costDrop.heightAnchor.constraint(equalToConstant: 26)
        ])
    }

    private func restTransform() -> CATransform3D {
        let b = bounds
        guard b.width > 4.0, b.height > 4.0 else { return CATransform3DIdentity }
        let liftY: CGFloat = isSelected ? 9.0 : 0.0 // AppKit non-flipped: +Y lifts card UPWARD
        let scale: CGFloat = isPressedDown ? 0.955 : 1.0
        if liftY == 0.0 && scale == 1.0 { return CATransform3DIdentity }
        return makeCenteredTransform(scale: scale, tx: 0.0, ty: liftY, bounds: b)
    }

    private func applyTransformAnimated(duration: CFTimeInterval, key: String) {
        guard let layer, bounds.width > 4.0, bounds.height > 4.0 else { return }
        let target = restTransform()
        let anim = CABasicAnimation(keyPath: "transform")
        anim.fromValue = NSValue(caTransform3D: layer.presentation()?.transform ?? layer.transform)
        anim.toValue = NSValue(caTransform3D: target)
        anim.duration = duration
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.transform = target
        layer.add(anim, forKey: key)
    }

    func resetSlot() {
        dealSeq += 1
        currentCardId = nil
        colorImage = nil
        grayImage = nil
        isAffordable = false
        isSelected = false
        isPressedDown = false
        draggedBeyondThreshold = false
        lastChargeRatio = 0.0
        layer?.removeAllAnimations()
        cardFrame.layer?.removeAllAnimations()
        layer?.transform = CATransform3DIdentity
        layer?.opacity = 1.0
        layer?.shadowOpacity = 0.0
    }

    /// Staggered Clash Royale starting 4-card deal-in flip (0.06s stagger, cr_live_match1.mp4 00:16)
    func playInitialDealIn(delay: Double) {
        dealSeq += 1
        let seq = dealSeq
        guard let layer else { return }
        layer.removeAnimation(forKey: "cardDealIn")
        layer.opacity = 0.0

        Task { @MainActor [weak self] in
            if delay > 0.001 {
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            }
            guard let self, self.dealSeq == seq, let layer = self.layer else { return }
            self.layoutSubtreeIfNeeded()
            let b = self.bounds
            layer.opacity = 1.0
            if b.width > 4.0, b.height > 4.0 {
                let endT = self.restTransform()
                let tAnim = CAKeyframeAnimation(keyPath: "transform")
                tAnim.values = [
                    NSValue(caTransform3D: makeCenteredTransform(scale: 0.62, tx: -26.0, ty: -18.0, bounds: b)),
                    NSValue(caTransform3D: makeCenteredTransform(scale: 1.06, tx: 2.0, ty: 3.0, bounds: b)),
                    NSValue(caTransform3D: endT)
                ]
                tAnim.keyTimes = [0.0, 0.65, 1.0]

                let opAnim = CABasicAnimation(keyPath: "opacity")
                opAnim.fromValue = 0.0
                opAnim.toValue = 1.0
                opAnim.duration = 0.14

                let group = CAAnimationGroup()
                group.animations = [tAnim, opAnim]
                group.duration = 0.24
                group.timingFunction = CAMediaTimingFunction(controlPoints: 0.20, 1.24, 0.36, 1.0)
                layer.transform = endT
                layer.add(group, forKey: "cardDealIn")
            }
            self.onCardCycled?()
        }
    }

    func update(cardId: CardId, image: NSImage, elixir: Double, isInfinite: Bool, selected: Bool) {
        let card = CardCatalog.card(for: cardId)
        let prevCardId = currentCardId
        let cardChanged = (prevCardId != cardId)
        if cardChanged {
            currentCardId = cardId
            colorImage = image
            grayImage = CardGrayscaleCache.grayscaleImage(for: cardId, source: image)
            costDrop.costText = "\(card.cost)"
            nameLabel.stringValue = card.name
        }

        let costDouble = max(1.0, Double(card.cost))
        let affordable = isInfinite || (elixir + 1e-4 >= costDouble)
        let becameAffordable = (!cardChanged && !isAffordable && affordable)
        let selectionChanged = (isSelected != selected)
        isAffordable = affordable
        isSelected = selected
        costDrop.dimmed = !affordable

        // Grayscale when unaffordable + bottom-to-top rising liquid curtain; snaps to vibrant color on affordable!
        if affordable {
            if imageView.image !== colorImage {
                imageView.image = colorImage ?? image
            }
            imageView.alphaValue = 1.0
            chargeFillView.isHidden = true
        } else {
            if imageView.image !== grayImage {
                imageView.image = grayImage ?? image
            }
            imageView.alphaValue = 0.80
            chargeFillView.isHidden = false
            let chargeRatio = max(0.01, min(0.99, elixir / costDouble))
            if abs(chargeRatio - lastChargeRatio) > 0.005 {
                lastChargeRatio = chargeRatio
                chargeFillHeightConstraint?.isActive = false
                let nextC = chargeFillView.heightAnchor.constraint(
                    equalTo: cardFrame.heightAnchor,
                    multiplier: CGFloat(chargeRatio)
                )
                nextC.isActive = true
                chargeFillHeightConstraint = nextC
            }
        }

        if selected {
            cardFrame.layer?.borderWidth = 2.6
            cardFrame.layer?.borderColor = NSColor(hex: 0xFEF08A).cgColor
            cardFrame.layer?.backgroundColor = NSColor(hex: 0x1E3A5F, alpha: 0.99).cgColor
            layer?.shadowColor = NSColor(hex: 0xFEF08A).cgColor
            layer?.shadowOpacity = 0.85
            layer?.shadowRadius = 8.0
            layer?.shadowOffset = .zero
        } else if affordable {
            cardFrame.layer?.borderWidth = 2.0
            let rimHex: UInt32 = (card.rarity == .common) ? 0xD8E3F2 : card.rarity.accentHex
            cardFrame.layer?.borderColor = NSColor(hex: rimHex, alpha: 0.95).cgColor
            cardFrame.layer?.backgroundColor = NSColor(hex: 0x102042, alpha: 0.98).cgColor
            layer?.shadowColor = NSColor.black.cgColor
            layer?.shadowOpacity = 0.45
            layer?.shadowRadius = 4.0
            layer?.shadowOffset = CGSize(width: 0.0, height: -2.0)
        } else {
            cardFrame.layer?.borderWidth = 1.6
            cardFrame.layer?.borderColor = NSColor(hex: 0x64748B, alpha: 0.65).cgColor
            cardFrame.layer?.backgroundColor = NSColor(hex: 0x0B1324, alpha: 0.94).cgColor
            layer?.shadowOpacity = 0.25
        }

        if selectionChanged && !isPressedDown {
            applyTransformAnimated(duration: 0.14, key: "cardSelectLift")
        }

        if cardChanged && prevCardId != nil {
            playCycleSlideIn()
            onCardCycled?()
        } else if becameAffordable {
            playReadyBounce()
            onCardBecameReady?()
        }
    }

    private func playCycleSlideIn() {
        guard let layer else { return }
        let b = bounds
        guard b.width > 4.0, b.height > 4.0 else { return }

        // "下一张" sits on the LEFT column — slide newly drawn card smoothly in from the LEFT!
        let endT = restTransform()
        let transformAnim = CAKeyframeAnimation(keyPath: "transform")
        transformAnim.values = [
            NSValue(caTransform3D: makeCenteredTransform(scale: 0.78, tx: -34.0, ty: -4.0, bounds: b)),
            NSValue(caTransform3D: makeCenteredTransform(scale: 1.04, tx: 3.0, ty: 2.0, bounds: b)),
            NSValue(caTransform3D: endT)
        ]
        transformAnim.keyTimes = [0.0, 0.68, 1.0]

        let opacityAnim = CABasicAnimation(keyPath: "opacity")
        opacityAnim.fromValue = 0.28
        opacityAnim.toValue = 1.0
        opacityAnim.duration = 0.18

        let group = CAAnimationGroup()
        group.animations = [transformAnim, opacityAnim]
        group.duration = 0.24
        group.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1.24, 0.36, 1.0)
        layer.transform = endT
        layer.add(group, forKey: "cardCycleSlide")
    }

    private func setPressVisual(_ pressed: Bool) {
        guard pressed != isPressedDown else { return }
        isPressedDown = pressed
        applyTransformAnimated(duration: pressed ? 0.07 : 0.14, key: "cardPressScale")
    }

    private func playReadyBounce() {
        guard let layer, bounds.width > 4.0 else { return }
        let b = bounds
        let endT = restTransform()
        let liftY: CGFloat = isSelected ? 9.0 : 0.0
        let scaleAnim = CAKeyframeAnimation(keyPath: "transform")
        scaleAnim.values = [
            NSValue(caTransform3D: endT),
            NSValue(caTransform3D: makeCenteredTransform(scale: 1.08, tx: 0.0, ty: liftY + 2.0, bounds: b)),
            NSValue(caTransform3D: endT)
        ]
        scaleAnim.keyTimes = [0.0, 0.45, 1.0]
        scaleAnim.duration = 0.25
        scaleAnim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(scaleAnim, forKey: "cardReadyBounce")

        if let fLayer = cardFrame.layer {
            let glowAnim = CABasicAnimation(keyPath: "borderColor")
            glowAnim.fromValue = NSColor(hex: 0xFEF9C3).cgColor
            glowAnim.toValue = fLayer.borderColor
            glowAnim.duration = 0.28
            fLayer.add(glowAnim, forKey: "cardReadyGlow")
        }
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        mouseDownPoint = event.locationInWindow
        draggedBeyondThreshold = false
        setPressVisual(true)
    }

    override func mouseDragged(with event: NSEvent) {
        let pt = event.locationInWindow
        let dist = hypot(pt.x - mouseDownPoint.x, pt.y - mouseDownPoint.y)
        if dist > 6.0 {
            if !draggedBeyondThreshold {
                draggedBeyondThreshold = true
                setPressVisual(false)
            }
        }
        if draggedBeyondThreshold {
            onDragMove?(slotIndex, pt)
        }
    }

    override func mouseUp(with event: NSEvent) {
        setPressVisual(false)
        let pt = event.locationInWindow
        onDragRelease?(slotIndex, pt, draggedBeyondThreshold)
        draggedBeyondThreshold = false
    }
}

/// 3-Theme Authentic Clash Royale Bottom Tray (Classic Walnut Oak default / Royal Cobalt Blue / Obsidian Gold)
@MainActor
private final class RoyalTrayBackgroundView: NSView {
    var dividerX: CGFloat = 76.0 {
        didSet { needsDisplay = true }
    }
    var theme: BattleTrayTheme = .wood {
        didSet {
            if theme != oldValue { needsDisplay = true }
        }
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 20.0, bounds.height > 20.0 else { return }

        let space = CGColorSpaceCreateDeviceRGB()

        let trayCols: CFArray
        let topLipDark: NSColor
        let topBevelHighlight: NSColor
        let wellColor: NSColor
        let leftBayShade: NSColor
        let grooveDark: NSColor
        let grooveLight: NSColor

        switch theme {
        case .wood:
            // Classic Walnut Oak Wooden Tray (cr_live_match1.mp4 / cr_multi_arenas.mp4)
            trayCols = [
                NSColor(hex: 0x7A563C).cgColor,
                NSColor(hex: 0x674730).cgColor,
                NSColor(hex: 0x462F1E).cgColor,
                NSColor(hex: 0x322014).cgColor
            ] as CFArray
            topLipDark = NSColor(hex: 0x1E1109)
            topBevelHighlight = NSColor(hex: 0xA87C58, alpha: 0.96)
            wellColor = NSColor(hex: 0x362215, alpha: 0.88)
            leftBayShade = NSColor(hex: 0x26180F, alpha: 0.50)
            grooveDark = NSColor(hex: 0x1E1109, alpha: 0.88)
            grooveLight = NSColor(hex: 0xB88B66, alpha: 0.30)

        case .royal:
            // Modern Ranked Royal Cobalt Blue Tray (cr_ref_start.png)
            trayCols = [
                NSColor(hex: 0x246ED6).cgColor,
                NSColor(hex: 0x1D63C6).cgColor,
                NSColor(hex: 0x103A7E).cgColor,
                NSColor(hex: 0x0A2557).cgColor
            ] as CFArray
            topLipDark = NSColor(hex: 0x06193B)
            topBevelHighlight = NSColor(hex: 0x55ADFF, alpha: 0.94)
            wellColor = NSColor(hex: 0x0A2454, alpha: 0.65)
            leftBayShade = NSColor(hex: 0x081E47, alpha: 0.42)
            grooveDark = NSColor(hex: 0x071C42, alpha: 0.78)
            grooveLight = NSColor(hex: 0x60A5FA, alpha: 0.28)

        case .obsidian:
            // High Arena Obsidian Slate & Brushed Gold Tray
            trayCols = [
                NSColor(hex: 0x2F394D).cgColor,
                NSColor(hex: 0x232B3B).cgColor,
                NSColor(hex: 0x161C28).cgColor,
                NSColor(hex: 0x0E121B).cgColor
            ] as CFArray
            topLipDark = NSColor(hex: 0x090C12)
            topBevelHighlight = NSColor(hex: 0xDFB256, alpha: 0.95)
            wellColor = NSColor(hex: 0x0F141F, alpha: 0.78)
            leftBayShade = NSColor(hex: 0x0B0F18, alpha: 0.50)
            grooveDark = NSColor(hex: 0x080B12, alpha: 0.85)
            grooveLight = NSColor(hex: 0xDFB256, alpha: 0.34)
        }

        if let grad = CGGradient(colorsSpace: space, colors: trayCols, locations: [0.0, 0.20, 0.78, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: bounds.maxY),
                end: CGPoint(x: 0.0, y: bounds.minY),
                options: []
            )
        }

        // Subtle walnut oak horizontal wood grain lines on .wood theme
        if theme == .wood {
            ctx.saveGState()
            let grainYs: [CGFloat] = [14, 28, 46, 66, 86, 108, 128]
            for (idx, gy) in grainYs.enumerated() where gy < bounds.height - 6.0 {
                let col = (idx % 2 == 0)
                    ? NSColor(hex: 0x24140A, alpha: 0.14).cgColor
                    : NSColor(hex: 0xC6976E, alpha: 0.09).cgColor
                ctx.setFillColor(col)
                ctx.fill(CGRect(x: 0.0, y: gy, width: bounds.width, height: idx % 3 == 0 ? 2.0 : 1.2))
            }
            ctx.restoreGState()
        }

        // Left dark-slate/wood "下一张" recessed bay
        let gx = dividerX.rounded()
        ctx.setFillColor(leftBayShade.cgColor)
        ctx.fill(CGRect(x: 0.0, y: 0.0, width: gx, height: max(0.0, bounds.height - 5.0)))

        // Recessed card well behind the 4 hand cards
        let wellRect = CGRect(x: gx + 6.0, y: 36.0, width: max(20.0, bounds.width - gx - 14.0), height: max(20.0, bounds.height - 44.0))
        let wellPath = safeHudRoundedPath(rect: wellRect, radius: 10.0)
        ctx.saveGState()
        ctx.addPath(wellPath)
        ctx.setFillColor(wellColor.cgColor)
        ctx.fillPath()
        ctx.addPath(wellPath)
        ctx.setStrokeColor(grooveDark.cgColor)
        ctx.setLineWidth(1.2)
        ctx.strokePath()
        ctx.restoreGState()

        // Top dark shadow lip + signature themed beveled top edge
        ctx.setFillColor(topLipDark.cgColor)
        ctx.fill(CGRect(x: 0.0, y: bounds.maxY - 2.0, width: bounds.width, height: 2.0))
        ctx.setFillColor(topBevelHighlight.cgColor)
        ctx.fill(CGRect(x: 0.0, y: bounds.maxY - 4.8, width: bounds.width, height: 2.8))

        // Vertical carved divider groove separating left "下一张" bay from right deck bay
        ctx.setFillColor(grooveDark.cgColor)
        ctx.fill(CGRect(x: gx, y: 8.0, width: 2.0, height: max(4.0, bounds.height - 16.0)))
        ctx.setFillColor(grooveLight.cgColor)
        ctx.fill(CGRect(x: gx + 2.0, y: 8.0, width: 1.0, height: max(4.0, bounds.height - 16.0)))
    }
}

/// Pulsing thick-black-stroked white "圣水已满!" label centered directly on the 10-Elixir bar (cr_live_match1.mp4 00:25)
@MainActor
private final class ElixirFullPulseLabelView: NSView {
    private var activePulse: Bool = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func setActive(_ active: Bool) {
        guard active != activePulse else { return }
        activePulse = active
        if active {
            isHidden = false
            needsDisplay = true
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.65
            pulse.toValue = 1.0
            pulse.duration = 0.48
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            layer?.add(pulse, forKey: "elixirFullTextPulse")
        } else {
            layer?.removeAnimation(forKey: "elixirFullTextPulse")
            isHidden = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 40.0, bounds.height > 8.0 else { return }
        drawSupercellStrokedText(
            "圣水已满!",
            center: CGPoint(x: bounds.midX, y: bounds.midY),
            fontSize: 11.5,
            fillColor: .white,
            strokeColor: NSColor(hex: 0x05070E),
            strokeWidth: -4.2,
            shadowBlur: 1.6
        )
    }
}

// MARK: - Battle Bottom Dock (1:1 Clash Royale Multi-Theme Tray: Left Next + Right 4 Cards Top & Full-Width Magenta Elixir Bottom)

@MainActor
final class BattleBottomBarView: NSView {
    weak var delegate: BattleHUDDelegate?
    var onElixirBecameFull: (() -> Void)?
    var onCardCycled: (() -> Void)?
    var onCardBecameReady: (() -> Void)?

    private let assets: AssetRepository
    private let dockCard = RoyalTrayBackgroundView(frame: .zero)
    private let elixirDrop = ElixirTeardropBadgeView(costText: "5", fontSize: 14.5)
    private let maxElixirLabel = NSTextField(labelWithString: "最大: 10")
    private let elixirTrack = NSView()
    private let elixirFill = ElixirFillGradientView(frame: .zero)
    private let doubleSheenView = ElixirSheenOverlayView(frame: .zero)
    private let pipFlashView = ElixirPipFlashView(frame: .zero)
    private let elixirTicks = ElixirTicksOverlayView(frame: .zero)
    private let elixirFullLabel = ElixirFullPulseLabelView(frame: .zero)
    private var elixirFillWidthConstraint: NSLayoutConstraint?
    private var lastElixirRatio: Double = 0.5
    private var lastWholeElixir: Int = -1
    private var isOverflowPulsing: Bool = false
    private var isDoubleSheenActive: Bool = false
    private var pendingInitialDeal: Bool = false

    private var handSlotViews: [HandCardSlotView] = []
    private let nextCardFrame = NSView()
    private let nextCardImage = NSImageView()
    private let nextCostDrop = ElixirTeardropBadgeView(costText: "", fontSize: 10.0)
    private var lastNextCard: CardId?

    init(assets: AssetRepository) {
        self.assets = assets
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = false
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden else { return nil }
        let local = convert(point, from: superview)
        // Include 12pt headroom above dockCard so lifted selected hand cards remain clickable
        let hitBand = CGRect(
            x: dockCard.frame.minX,
            y: dockCard.frame.minY,
            width: dockCard.frame.width,
            height: dockCard.frame.height + 12.0
        )
        return hitBand.contains(local) ? super.hitTest(point) : nil
    }

    func dockRectInWindow() -> NSRect {
        dockCard.convert(dockCard.bounds, to: nil)
    }

    func applyGlassBlur(_ enabled: Bool) {
        dockCard.alphaValue = enabled ? 0.98 : 1.0
    }

    private func setupViews() {
        dockCard.translatesAutoresizingMaskIntoConstraints = false
        dockCard.dividerX = 76.0
        addSubview(dockCard)

        // LEFT ~17% COLUMN: "下一张" label + small portrait preview card (cr_ref_start.png)
        let nextTitle = NSTextField(labelWithString: "下一张:")
        nextTitle.translatesAutoresizingMaskIntoConstraints = false
        nextTitle.font = NSFont.systemFont(ofSize: 10.5, weight: .heavy)
        nextTitle.textColor = NSColor(hex: 0xE2E8F0)
        nextTitle.alignment = .center
        addSubview(nextTitle)

        nextCardFrame.translatesAutoresizingMaskIntoConstraints = false
        nextCardFrame.wantsLayer = true
        nextCardFrame.layer?.backgroundColor = NSColor(hex: 0x0A152E, alpha: 0.96).cgColor
        nextCardFrame.layer?.cornerRadius = 7.5
        nextCardFrame.layer?.borderWidth = 1.6
        nextCardFrame.layer?.borderColor = NSColor(hex: 0x94A3B8, alpha: 0.78).cgColor
        nextCardFrame.layer?.masksToBounds = true
        addSubview(nextCardFrame)

        nextCardImage.translatesAutoresizingMaskIntoConstraints = false
        nextCardImage.imageScaling = .scaleProportionallyUpOrDown
        nextCardFrame.addSubview(nextCardImage)

        nextCostDrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(nextCostDrop)

        // RIGHT ~83% MAIN BAY — TOP: 4 Large Portrait Hand Card Slots
        let cardsRow = NSStackView()
        cardsRow.translatesAutoresizingMaskIntoConstraints = false
        cardsRow.orientation = .horizontal
        cardsRow.distribution = .fillEqually
        cardsRow.spacing = 6
        cardsRow.wantsLayer = true
        cardsRow.layer?.masksToBounds = false
        addSubview(cardsRow)

        for idx in 0..<4 {
            let slot = HandCardSlotView(slotIndex: idx)
            slot.onDragMove = { [weak self] sIdx, winPt in
                self?.delegate?.battleHudDidDragSlot(sIdx, windowPoint: winPt)
            }
            slot.onDragRelease = { [weak self] sIdx, winPt, moved in
                self?.delegate?.battleHudDidReleaseDrag(sIdx, windowPoint: winPt, didMoveAsDrag: moved)
            }
            slot.onCardCycled = { [weak self] in
                self?.onCardCycled?()
            }
            slot.onCardBecameReady = { [weak self] in
                self?.onCardBecameReady?()
            }
            handSlotViews.append(slot)
            cardsRow.addArrangedSubview(slot)
        }

        // RIGHT ~83% MAIN BAY — BOTTOM: Full-Width Saturated Magenta Elixir Bar + Left Overlapping Large Purple Drop + "最大: 10"
        elixirTrack.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.wantsLayer = true
        elixirTrack.layer?.backgroundColor = NSColor(hex: 0x10152B).cgColor
        elixirTrack.layer?.cornerRadius = 6.5
        elixirTrack.layer?.borderWidth = 1.6
        elixirTrack.layer?.borderColor = NSColor(hex: 0x070B18).cgColor
        elixirTrack.layer?.masksToBounds = true
        addSubview(elixirTrack)

        elixirFill.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.addSubview(elixirFill)

        doubleSheenView.translatesAutoresizingMaskIntoConstraints = false
        elixirFill.addSubview(doubleSheenView)

        pipFlashView.translatesAutoresizingMaskIntoConstraints = false
        elixirFill.addSubview(pipFlashView)

        elixirTicks.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.addSubview(elixirTicks)

        elixirFullLabel.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.addSubview(elixirFullLabel)

        let widthC = elixirFill.widthAnchor.constraint(equalTo: elixirTrack.widthAnchor, multiplier: 0.5)
        self.elixirFillWidthConstraint = widthC

        elixirDrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(elixirDrop)

        maxElixirLabel.translatesAutoresizingMaskIntoConstraints = false
        maxElixirLabel.font = NSFont.systemFont(ofSize: 8.5, weight: .bold)
        maxElixirLabel.textColor = NSColor(hex: 0xE2E8F0, alpha: 0.90)
        addSubview(maxElixirLabel)

        NSLayoutConstraint.activate([
            // Full-width flush cobalt tray at bottom (150pt tall; BattleBottomBarView is 162pt giving 12pt top lift headroom)
            dockCard.leadingAnchor.constraint(equalTo: leadingAnchor),
            dockCard.trailingAnchor.constraint(equalTo: trailingAnchor),
            dockCard.bottomAnchor.constraint(equalTo: bottomAnchor),
            dockCard.heightAnchor.constraint(equalToConstant: 150),

            // Left "下一张" column (76pt wide)
            nextTitle.topAnchor.constraint(equalTo: dockCard.topAnchor, constant: 22),
            nextTitle.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 4),
            nextTitle.widthAnchor.constraint(equalToConstant: 68),

            nextCardFrame.topAnchor.constraint(equalTo: nextTitle.bottomAnchor, constant: 6),
            nextCardFrame.centerXAnchor.constraint(equalTo: nextTitle.centerXAnchor),
            nextCardFrame.widthAnchor.constraint(equalToConstant: 50),
            nextCardFrame.heightAnchor.constraint(equalToConstant: 62),

            nextCardImage.topAnchor.constraint(equalTo: nextCardFrame.topAnchor, constant: 2),
            nextCardImage.bottomAnchor.constraint(equalTo: nextCardFrame.bottomAnchor, constant: -2),
            nextCardImage.leadingAnchor.constraint(equalTo: nextCardFrame.leadingAnchor, constant: 2),
            nextCardImage.trailingAnchor.constraint(equalTo: nextCardFrame.trailingAnchor, constant: -2),

            nextCostDrop.centerXAnchor.constraint(equalTo: nextCardFrame.centerXAnchor),
            nextCostDrop.centerYAnchor.constraint(equalTo: nextCardFrame.bottomAnchor, constant: -1),
            nextCostDrop.widthAnchor.constraint(equalToConstant: 19),
            nextCostDrop.heightAnchor.constraint(equalToConstant: 22),

            // Right bay top: 4 hand cards above the full-width elixir bar
            cardsRow.topAnchor.constraint(equalTo: dockCard.topAnchor, constant: 8),
            cardsRow.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 84),
            cardsRow.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -10),
            cardsRow.bottomAnchor.constraint(equalTo: elixirTrack.topAnchor, constant: -10),

            // Right bay bottom: full-width magenta elixir bar (raised to y in [13..30] for clean "最大: 10" & teardrop clearance)
            elixirTrack.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 100),
            elixirTrack.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -10),
            elixirTrack.bottomAnchor.constraint(equalTo: dockCard.bottomAnchor, constant: -13),
            elixirTrack.heightAnchor.constraint(equalToConstant: 17),

            elixirFill.topAnchor.constraint(equalTo: elixirTrack.topAnchor),
            elixirFill.bottomAnchor.constraint(equalTo: elixirTrack.bottomAnchor),
            elixirFill.leadingAnchor.constraint(equalTo: elixirTrack.leadingAnchor),
            widthC,

            doubleSheenView.topAnchor.constraint(equalTo: elixirFill.topAnchor),
            doubleSheenView.bottomAnchor.constraint(equalTo: elixirFill.bottomAnchor),
            doubleSheenView.leadingAnchor.constraint(equalTo: elixirFill.leadingAnchor),
            doubleSheenView.trailingAnchor.constraint(equalTo: elixirFill.trailingAnchor),

            pipFlashView.topAnchor.constraint(equalTo: elixirFill.topAnchor),
            pipFlashView.bottomAnchor.constraint(equalTo: elixirFill.bottomAnchor),
            pipFlashView.leadingAnchor.constraint(equalTo: elixirFill.leadingAnchor),
            pipFlashView.trailingAnchor.constraint(equalTo: elixirFill.trailingAnchor),

            elixirTicks.topAnchor.constraint(equalTo: elixirTrack.topAnchor),
            elixirTicks.bottomAnchor.constraint(equalTo: elixirTrack.bottomAnchor),
            elixirTicks.leadingAnchor.constraint(equalTo: elixirTrack.leadingAnchor),
            elixirTicks.trailingAnchor.constraint(equalTo: elixirTrack.trailingAnchor),

            elixirFullLabel.topAnchor.constraint(equalTo: elixirTrack.topAnchor),
            elixirFullLabel.bottomAnchor.constraint(equalTo: elixirTrack.bottomAnchor),
            elixirFullLabel.leadingAnchor.constraint(equalTo: elixirTrack.leadingAnchor),
            elixirFullLabel.trailingAnchor.constraint(equalTo: elixirTrack.trailingAnchor),

            // Large 3D purple elixir drop overlapping left end of the bar (y in [3.5..39.5], zero bottom clipping)
            elixirDrop.centerYAnchor.constraint(equalTo: elixirTrack.centerYAnchor),
            elixirDrop.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 80),
            elixirDrop.widthAnchor.constraint(equalToConstant: 32),
            elixirDrop.heightAnchor.constraint(equalToConstant: 36),

            maxElixirLabel.leadingAnchor.constraint(equalTo: elixirDrop.trailingAnchor, constant: 2),
            maxElixirLabel.bottomAnchor.constraint(equalTo: dockCard.bottomAnchor, constant: -1)
        ])
    }

    func applyTrayTheme(_ theme: BattleTrayTheme) {
        dockCard.theme = theme
        switch theme {
        case .wood:
            nextCardFrame.layer?.backgroundColor = NSColor(hex: 0x2B1A0F, alpha: 0.96).cgColor
            nextCardFrame.layer?.borderColor = NSColor(hex: 0xA87C58, alpha: 0.85).cgColor
        case .royal:
            nextCardFrame.layer?.backgroundColor = NSColor(hex: 0x0A152E, alpha: 0.96).cgColor
            nextCardFrame.layer?.borderColor = NSColor(hex: 0x93C5FD, alpha: 0.78).cgColor
        case .obsidian:
            nextCardFrame.layer?.backgroundColor = NSColor(hex: 0x0E121B, alpha: 0.96).cgColor
            nextCardFrame.layer?.borderColor = NSColor(hex: 0xDFB256, alpha: 0.82).cgColor
        }
    }

    func armInitialDealIn() {
        pendingInitialDeal = true
    }

    func resetState() {
        pendingInitialDeal = false
        lastWholeElixir = -1
        lastNextCard = nil
        setOverflowPulsing(false)
        elixirFullLabel.setActive(false)
        isDoubleSheenActive = false
        doubleSheenView.setActive(false)
        pipFlashView.reset()
        elixirTrack.layer?.borderWidth = 1.6
        elixirTrack.layer?.borderColor = NSColor(hex: 0x070B18).cgColor
        for slot in handSlotViews {
            slot.resetSlot()
        }
    }

    private func setOverflowPulsing(_ active: Bool) {
        guard active != isOverflowPulsing else { return }
        isOverflowPulsing = active
        if active {
            let b = elixirDrop.bounds
            if b.width > 4.0, b.height > 4.0 {
                let orbPulse = CABasicAnimation(keyPath: "transform")
                orbPulse.fromValue = NSValue(caTransform3D: CATransform3DIdentity)
                orbPulse.toValue = NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.09, bounds: b))
                orbPulse.duration = 0.50
                orbPulse.autoreverses = true
                orbPulse.repeatCount = .infinity
                orbPulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                elixirDrop.layer?.add(orbPulse, forKey: "elixirFullOrbPulse")
            }

            elixirTrack.layer?.borderWidth = 2.0
            elixirTrack.layer?.borderColor = NSColor(hex: 0xF9A8FF).cgColor
            let borderPulse = CABasicAnimation(keyPath: "borderColor")
            borderPulse.fromValue = NSColor(hex: 0xF9A8FF).cgColor
            borderPulse.toValue = NSColor(hex: 0xFEF08A).cgColor
            borderPulse.duration = 0.50
            borderPulse.autoreverses = true
            borderPulse.repeatCount = .infinity
            borderPulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            elixirTrack.layer?.add(borderPulse, forKey: "elixirFullBorderPulse")
        } else {
            elixirDrop.layer?.removeAnimation(forKey: "elixirFullOrbPulse")
            elixirTrack.layer?.removeAnimation(forKey: "elixirFullBorderPulse")
            elixirTrack.layer?.borderWidth = isDoubleSheenActive ? 2.0 : 1.6
            elixirTrack.layer?.borderColor = isDoubleSheenActive
                ? NSColor(hex: 0xFACC15, alpha: 0.92).cgColor
                : NSColor(hex: 0x070B18).cgColor
        }
    }

    private func playElixirPipPop() {
        pipFlashView.triggerFlash()
        let b = elixirDrop.bounds
        guard b.width > 4.0, b.height > 4.0, !isOverflowPulsing else { return }
        let pop = CAKeyframeAnimation(keyPath: "transform")
        pop.values = [
            NSValue(caTransform3D: CATransform3DIdentity),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.12, bounds: b)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        pop.keyTimes = [0.0, 0.42, 1.0]
        pop.duration = 0.18
        pop.timingFunction = CAMediaTimingFunction(name: .easeOut)
        elixirDrop.layer?.add(pop, forKey: "elixirPipPop")
    }

    func update(snapshot: GameStateSnapshot, selectedSlot: Int?) {
        let isInf = snapshot.infiniteElixir ?? false
        let ratio = isInf ? 1.0 : max(0.001, min(1.0, snapshot.elixir / max(1.0, snapshot.maxElixir)))
        let wholeElixir = Int(floor(snapshot.elixir + 1e-4))
        elixirDrop.costText = isInf ? "∞" : "\(wholeElixir)"
        elixirDrop.dimmed = false
        maxElixirLabel.stringValue = isInf ? "无限模式" : "最大: \(Int(snapshot.maxElixir.rounded()))"

        if abs(ratio - lastElixirRatio) > 0.002 {
            lastElixirRatio = ratio
            if let old = elixirFillWidthConstraint {
                old.isActive = false
            }
            let nextC = elixirFill.widthAnchor.constraint(equalTo: elixirTrack.widthAnchor, multiplier: CGFloat(ratio))
            nextC.isActive = true
            elixirFillWidthConstraint = nextC
        }

        // Rich magenta gradient stays saturated even in 2x Double Elixir or Full 10!
        elixirFill.applyPalette(infinite: isInf)

        let doubleActive = !isInf && (snapshot.doubleElixir || snapshot.phase == .overtime)
        if doubleActive != isDoubleSheenActive {
            isDoubleSheenActive = doubleActive
            doubleSheenView.setActive(doubleActive)
            if !isOverflowPulsing {
                elixirTrack.layer?.borderWidth = doubleActive ? 2.0 : 1.6
                elixirTrack.layer?.borderColor = doubleActive
                    ? NSColor(hex: 0xFACC15, alpha: 0.92).cgColor
                    : NSColor(hex: 0x070B18).cgColor
            }
        }

        let isFull = !isInf && (snapshot.elixir >= snapshot.maxElixir - 0.01)
        if !isInf && lastWholeElixir >= 0 && wholeElixir > lastWholeElixir {
            playElixirPipPop()
            if wholeElixir >= Int(snapshot.maxElixir.rounded()) && lastWholeElixir < Int(snapshot.maxElixir.rounded()) {
                onElixirBecameFull?()
            }
        }
        lastWholeElixir = isInf ? -1 : wholeElixir
        setOverflowPulsing(isFull)
        elixirFullLabel.setActive(isFull)

        let triggerDeal = pendingInitialDeal && snapshot.hand.count >= 4
        if triggerDeal {
            pendingInitialDeal = false
        }

        for idx in 0..<4 {
            guard idx < snapshot.hand.count else { continue }
            let cid = snapshot.hand[idx]
            handSlotViews[idx].update(
                cardId: cid,
                image: assets.cardImage(for: cid),
                elixir: snapshot.elixir,
                isInfinite: isInf,
                selected: selectedSlot == idx
            )
            if triggerDeal {
                handSlotViews[idx].playInitialDealIn(delay: Double(idx) * 0.06)
            }
        }

        if lastNextCard != snapshot.nextCard {
            lastNextCard = snapshot.nextCard
            nextCardImage.image = assets.cardImage(for: snapshot.nextCard)
            nextCostDrop.costText = "\(CardCatalog.card(for: snapshot.nextCard).cost)"
        }
    }
}

// MARK: - Drag Ghost Card View (follows cursor during card drag)

@MainActor
final class DragGhostCardView: NSView {
    private let imageView = NSImageView()
    private let costDrop = ElixirTeardropBadgeView(costText: "", fontSize: 12.0)

    override init(frame frameRect: NSRect) {
        super.init(frame: NSRect(x: 0, y: 0, width: 76, height: 92))
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x0F172A, alpha: 0.92).cgColor
        layer?.cornerRadius = 11.0
        layer?.borderWidth = 2.0
        layer?.borderColor = NSColor(hex: 0x5AC8FA).cgColor
        layer?.masksToBounds = true
        isHidden = true

        imageView.frame = NSRect(x: 5, y: 5, width: 66, height: 82)
        imageView.imageScaling = .scaleProportionallyUpOrDown
        addSubview(imageView)

        costDrop.frame = NSRect(x: 3, y: 63, width: 22, height: 26)
        addSubview(costDrop)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(cardId: CardId, image: NSImage, at parentPoint: NSPoint) {
        imageView.image = image
        costDrop.costText = "\(CardCatalog.card(for: cardId).cost)"
        frame.origin = NSPoint(x: parentPoint.x - bounds.width * 0.5, y: parentPoint.y - bounds.height * 0.3)
        isHidden = false
    }

    func hide() {
        isHidden = true
    }
}

// MARK: - Waiting Match / Friend Room Modal

@MainActor
final class WaitingModalView: NSView {
    var onCancel: (() -> Void)?
    var onCopyCode: ((String) -> Void)?

    private let titleLabel = NSTextField(labelWithString: "正在匹配对手...")
    private let codeLabel = NSTextField(labelWithString: "")
    private let copyBtn: StyledActionButton
    private let urlHintLabel = NSTextField(labelWithString: "")
    private var currentCode: String?

    override init(frame frameRect: NSRect) {
        self.copyBtn = StyledActionButton(title: "复制房号", bgColor: NSColor(hex: 0x334155), fontSize: 12.0, cornerRadius: 8.0)
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x050812, alpha: 0.72).cgColor
        isHidden = true
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews() {
        let box = NSView()
        box.translatesAutoresizingMaskIntoConstraints = false
        box.wantsLayer = true
        box.layer?.backgroundColor = NSColor(hex: 0x0F172A, alpha: 0.96).cgColor
        box.layer?.cornerRadius = 16.0
        box.layer?.borderWidth = 1.0
        box.layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        addSubview(box)

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = NSFont.systemFont(ofSize: 17.0, weight: .bold)
        titleLabel.textColor = .white
        titleLabel.alignment = .center
        box.addSubview(titleLabel)

        codeLabel.translatesAutoresizingMaskIntoConstraints = false
        codeLabel.font = NSFont.monospacedSystemFont(ofSize: 34.0, weight: .heavy)
        codeLabel.textColor = NSColor(hex: 0xFACC15)
        codeLabel.alignment = .center
        box.addSubview(codeLabel)

        copyBtn.translatesAutoresizingMaskIntoConstraints = false
        copyBtn.target = self
        copyBtn.action = #selector(handleCopy)
        box.addSubview(copyBtn)

        urlHintLabel.translatesAutoresizingMaskIntoConstraints = false
        urlHintLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        urlHintLabel.textColor = NSColor(hex: 0x94A3B8)
        urlHintLabel.alignment = .center
        urlHintLabel.lineBreakMode = .byTruncatingMiddle
        urlHintLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        box.addSubview(urlHintLabel)

        let cancelBtn = StyledActionButton(
            title: "取消匹配",
            bgColor: NSColor(hex: 0xB91C1C),
            fontSize: 13.5,
            cornerRadius: 10.0,
            target: self,
            action: #selector(handleCancel)
        )
        cancelBtn.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(cancelBtn)

        NSLayoutConstraint.activate([
            box.centerXAnchor.constraint(equalTo: centerXAnchor),
            box.centerYAnchor.constraint(equalTo: centerYAnchor),
            box.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 16),
            box.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -16),
            box.widthAnchor.constraint(lessThanOrEqualToConstant: 370),
            box.widthAnchor.constraint(equalTo: widthAnchor, constant: -32).withHudPriority(.defaultHigh),
            box.heightAnchor.constraint(equalToConstant: 236),

            titleLabel.topAnchor.constraint(equalTo: box.topAnchor, constant: 24),
            titleLabel.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 16),
            titleLabel.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -16),

            codeLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 14),
            codeLabel.centerXAnchor.constraint(equalTo: box.centerXAnchor),

            copyBtn.topAnchor.constraint(equalTo: codeLabel.bottomAnchor, constant: 6),
            copyBtn.centerXAnchor.constraint(equalTo: box.centerXAnchor),
            copyBtn.widthAnchor.constraint(equalToConstant: 96),
            copyBtn.heightAnchor.constraint(equalToConstant: 26),

            urlHintLabel.bottomAnchor.constraint(equalTo: cancelBtn.topAnchor, constant: -14),
            urlHintLabel.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 16),
            urlHintLabel.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -16),

            cancelBtn.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -18),
            cancelBtn.centerXAnchor.constraint(equalTo: box.centerXAnchor),
            cancelBtn.widthAnchor.constraint(equalToConstant: 140),
            cancelBtn.heightAnchor.constraint(equalToConstant: 36)
        ])
    }

    func show(mode: WaitingMode, roomCode: String?, serverHint: String) {
        currentCode = roomCode
        if mode == .room, let code = roomCode {
            titleLabel.stringValue = "好友房已创建 · 等待对手加入"
            codeLabel.stringValue = code
            codeLabel.isHidden = false
            copyBtn.isHidden = false
        } else {
            titleLabel.stringValue = "正在匹配局域网 / 在线对手..."
            codeLabel.stringValue = ""
            codeLabel.isHidden = true
            copyBtn.isHidden = true
        }
        urlHintLabel.stringValue = "服务器：\(serverHint)"
        isHidden = false
    }

    func updateRoomCode(_ code: String) {
        currentCode = code
        codeLabel.stringValue = code
        codeLabel.isHidden = false
        copyBtn.isHidden = false
    }

    @objc private func handleCancel() { onCancel?() }
    @objc private func handleCopy() {
        if let code = currentCode {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(code, forType: .string)
            onCopyCode?(code)
        }
    }
}

// MARK: - Match Result Overlay (Dual Folded Dovetail Ribbons + 3 Quilted Velvet Cushions + Falling Confetti, cr_ref_victory.png)

@MainActor
private final class ConfettiFallView: NSView {
    private var pieces: [CALayer] = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.masksToBounds = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func start(colors: [UInt32]) {
        stop()
        guard let root = layer else { return }
        let w = max(420.0, bounds.width)
        let h = max(700.0, bounds.height)
        guard !colors.isEmpty else { return }

        for i in 0..<28 {
            let strip = CALayer()
            let pw = CGFloat(6.0 + Double(i % 4) * 2.2)
            let ph = CGFloat(10.0 + Double((i * 3) % 5) * 2.4)
            let startX = CGFloat((Double(i) + 0.5) / 28.0) * w + CGFloat((i % 3 - 1) * 14)
            strip.bounds = CGRect(x: 0.0, y: 0.0, width: pw, height: ph)
            strip.position = CGPoint(x: startX, y: h + 24.0)
            strip.backgroundColor = NSColor(hex: colors[i % colors.count], alpha: 0.94).cgColor
            strip.cornerRadius = 1.8
            root.addSublayer(strip)
            pieces.append(strip)

            let dur = 2.6 + Double(i % 7) * 0.38
            let delay = Double(i % 11) * 0.22
            let sway = CGFloat((i % 2 == 0 ? 1.0 : -1.0) * (16.0 + Double(i % 5) * 7.0))

            let fallY = CABasicAnimation(keyPath: "position.y")
            fallY.fromValue = h + 26.0
            fallY.toValue = -30.0

            let swayX = CAKeyframeAnimation(keyPath: "position.x")
            swayX.values = [startX, startX + sway, startX - sway * 0.65, startX + sway * 0.35]

            let spinZ = CABasicAnimation(keyPath: "transform.rotation.z")
            spinZ.fromValue = 0.0
            spinZ.toValue = Double.pi * 2.0 * (i % 2 == 0 ? 2.0 : -2.0)

            let flipX = CABasicAnimation(keyPath: "transform.rotation.x")
            flipX.fromValue = 0.0
            flipX.toValue = Double.pi * 4.0

            let group = CAAnimationGroup()
            group.animations = [fallY, swayX, spinZ, flipX]
            group.duration = dur
            group.beginTime = CACurrentMediaTime() + delay
            group.repeatCount = .infinity
            group.timingFunction = CAMediaTimingFunction(name: .linear)
            strip.add(group, forKey: "confettiFall")
        }
    }

    func stop() {
        for p in pieces {
            p.removeAllAnimations()
            p.removeFromSuperlayer()
        }
        pieces.removeAll()
    }
}

/// Quilted Royal-Blue / Rose-Crimson Velvet Cushion holding a Stamping 3D Golden Crown (cr_ref_victory.png)
@MainActor
private final class VelvetCrownCushionView: NSView {
    private let isMine: Bool
    private var earned: Bool = false
    private let haloLayer = CALayer()

    init(isMine: Bool) {
        self.isMine = isMine
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = false

        haloLayer.backgroundColor = NSColor(hex: 0xFDE047, alpha: 0.42).cgColor
        haloLayer.borderColor = NSColor(hex: 0xFEF08A, alpha: 0.94).cgColor
        haloLayer.borderWidth = 2.4
        haloLayer.opacity = 0.0
        layer?.addSublayer(haloLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let side = min(bounds.width, bounds.height) * 0.92
        haloLayer.bounds = CGRect(x: 0.0, y: 0.0, width: side, height: side)
        haloLayer.position = CGPoint(x: bounds.midX, y: bounds.midY + 6.0)
        haloLayer.cornerRadius = side * 0.5
        CATransaction.commit()
    }

    func resetUnearned() {
        earned = false
        layer?.removeAllAnimations()
        haloLayer.removeAllAnimations()
        haloLayer.opacity = 0.0
        layer?.transform = CATransform3DIdentity
        needsDisplay = true
    }

    func stampEarned(animated: Bool = true) {
        earned = true
        needsDisplay = true
        guard animated, let layer else { return }
        let b = bounds
        if b.width > 4.0, b.height > 4.0 {
            let stamp = CAKeyframeAnimation(keyPath: "transform")
            stamp.values = [
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 2.2, bounds: b)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.88, bounds: b)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.06, bounds: b)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            stamp.keyTimes = [0.0, 0.50, 0.78, 1.0]
            stamp.duration = 0.30
            stamp.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(stamp, forKey: "crownStampPop")
        }

        let hScale = CABasicAnimation(keyPath: "transform.scale")
        hScale.fromValue = 0.82
        hScale.toValue = 1.72
        let hOp = CABasicAnimation(keyPath: "opacity")
        hOp.fromValue = 0.94
        hOp.toValue = 0.0
        let hGroup = CAAnimationGroup()
        hGroup.animations = [hScale, hOp]
        hGroup.duration = 0.44
        hGroup.timingFunction = CAMediaTimingFunction(name: .easeOut)
        haloLayer.add(hGroup, forKey: "crownHaloBurst")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 12.0, bounds.height > 12.0 else { return }

        let space = CGColorSpaceCreateDeviceRGB()

        // 1. Puffy Quilted Velvet Pillow Cushion at the bottom half (non-flipped CG: lower Y is bottom)
        let pillowH = bounds.height * 0.46
        let pillowRect = CGRect(
            x: 2.0,
            y: 2.0,
            width: bounds.width - 4.0,
            height: pillowH
        )
        let pillowPath = safeHudRoundedPath(rect: pillowRect, radius: pillowH * 0.48)

        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0.0, height: -2.0), blur: 4.0, color: NSColor(white: 0.0, alpha: 0.65).cgColor)
        ctx.addPath(pillowPath)
        ctx.setFillColor(NSColor(hex: isMine ? 0x1D4ED8 : 0xBE123C).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(pillowPath)
        ctx.clip()
        let pCols: CFArray = isMine
            ? [NSColor(hex: 0x60A5FA).cgColor, NSColor(hex: 0x2563EB).cgColor, NSColor(hex: 0x102A68).cgColor] as CFArray
            : [NSColor(hex: 0xFB7185).cgColor, NSColor(hex: 0xE11D48).cgColor, NSColor(hex: 0x7A0C2A).cgColor] as CFArray
        if let pGrad = CGGradient(colorsSpace: space, colors: pCols, locations: [0.0, 0.45, 1.0]) {
            ctx.drawLinearGradient(
                pGrad,
                start: CGPoint(x: pillowRect.midX, y: pillowRect.maxY),
                end: CGPoint(x: pillowRect.midX, y: pillowRect.minY),
                options: []
            )
        }
        // Quilted center button tuft dimple + glossy velvet highlight
        let dimpleW: CGFloat = 10.0
        let dimpleH: CGFloat = 5.0
        let dimpleRect = CGRect(
            x: pillowRect.midX - dimpleW * 0.5,
            y: pillowRect.midY - dimpleH * 0.5,
            width: dimpleW,
            height: dimpleH
        )
        ctx.setFillColor(NSColor(hex: isMine ? 0x0B1E4D : 0x4C0519, alpha: 0.52).cgColor)
        ctx.fillEllipse(in: dimpleRect)
        ctx.setFillColor(NSColor(white: 1.0, alpha: 0.28).cgColor)
        ctx.fillEllipse(in: CGRect(
            x: pillowRect.minX + 8.0,
            y: pillowRect.maxY - 7.5,
            width: max(8.0, pillowRect.width - 16.0),
            height: 4.5
        ))
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(pillowPath)
        ctx.setStrokeColor(NSColor(hex: isMine ? 0x93C5FD : 0xFDA4AF, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.4)
        ctx.strokePath()
        ctx.restoreGState()

        // 2. Oversized 3D Golden Crown seated snugly on the velvet cushion when earned
        if earned {
            let crownW = bounds.width * 0.86
            let crownH = bounds.height * 0.72
            let crownRect = CGRect(
                x: bounds.midX - crownW * 0.5,
                y: pillowRect.midY - 2.0,
                width: crownW,
                height: crownH
            )
            drawRoyalCrownVector(in: ctx, rect: crownRect, isBlueBand: isMine, earned: true)
        }
    }
}

/// Authentic Folded Dovetail/Swallowtail Cloth Ribbon Banner (cr_ref_victory.png)
@MainActor
private final class FoldedRibbonBannerView: NSView {
    private let isMine: Bool
    var playerName: String = "" { didSet { needsDisplay = true } }
    var subtitleText: String = "" { didSet { needsDisplay = true } }
    var trophyDeltaText: String? { didSet { needsDisplay = true } }
    var trophyDeltaPositive: Int = 0 { didSet { needsDisplay = true } } // +1, 0, -1

    init(isMine: Bool) {
        self.isMine = isMine
        super.init(frame: .zero)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 40.0, bounds.height > 20.0 else { return }

        let space = CGColorSpaceCreateDeviceRGB()
        let tailW: CGFloat = 24.0
        let bodyRect = CGRect(x: tailW * 0.72, y: 4.0, width: bounds.width - tailW * 1.44, height: bounds.height - 6.0)

        // 1. Left & Right folded swallowtail flaps tucked behind main ribbon
        let tailDark = NSColor(hex: isMine ? 0x0B245B : 0x6E0B29).cgColor
        let tailMid = NSColor(hex: isMine ? 0x133B8A : 0x99123B).cgColor

        let leftTail = CGMutablePath()
        leftTail.move(to: CGPoint(x: 2.0, y: bodyRect.maxY - 6.0))
        leftTail.addLine(to: CGPoint(x: bodyRect.minX + 6.0, y: bodyRect.maxY - 6.0))
        leftTail.addLine(to: CGPoint(x: bodyRect.minX + 6.0, y: 1.0))
        leftTail.addLine(to: CGPoint(x: 2.0, y: 1.0))
        leftTail.addLine(to: CGPoint(x: 11.0, y: (bodyRect.maxY - 5.0) * 0.5))
        leftTail.closeSubpath()

        let rightTail = CGMutablePath()
        rightTail.move(to: CGPoint(x: bounds.width - 2.0, y: bodyRect.maxY - 6.0))
        rightTail.addLine(to: CGPoint(x: bodyRect.maxX - 6.0, y: bodyRect.maxY - 6.0))
        rightTail.addLine(to: CGPoint(x: bodyRect.maxX - 6.0, y: 1.0))
        rightTail.addLine(to: CGPoint(x: bounds.width - 2.0, y: 1.0))
        rightTail.addLine(to: CGPoint(x: bounds.width - 11.0, y: (bodyRect.maxY - 5.0) * 0.5))
        rightTail.closeSubpath()

        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0.0, height: -3.0), blur: 6.0, color: NSColor(white: 0.0, alpha: 0.65).cgColor)
        ctx.addPath(leftTail)
        ctx.addPath(rightTail)
        ctx.setFillColor(tailMid)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(leftTail)
        ctx.addPath(rightTail)
        ctx.setStrokeColor(tailDark)
        ctx.setLineWidth(1.4)
        ctx.strokePath()
        ctx.restoreGState()

        // 2. Main center cloth ribbon body with royal gradient + top/bottom satin piping
        let bodyPath = safeHudRoundedPath(rect: bodyRect, radius: 6.0)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0.0, height: -3.0), blur: 8.0, color: NSColor(white: 0.0, alpha: 0.68).cgColor)
        ctx.addPath(bodyPath)
        ctx.setFillColor(NSColor(hex: isMine ? 0x1D63C6 : 0xC81D4E).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(bodyPath)
        ctx.clip()
        let ribCols: CFArray = isMine
            ? [NSColor(hex: 0x3B82F6).cgColor, NSColor(hex: 0x1D63C6).cgColor, NSColor(hex: 0x0F3A82).cgColor] as CFArray
            : [NSColor(hex: 0xF43F5E).cgColor, NSColor(hex: 0xC81D4E).cgColor, NSColor(hex: 0x831034).cgColor] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: ribCols, locations: [0.0, 0.48, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: bodyRect.midX, y: bodyRect.maxY),
                end: CGPoint(x: bodyRect.midX, y: bodyRect.minY),
                options: []
            )
        }
        // Satin top highlight band + subtle bottom bevel
        ctx.setFillColor(NSColor(white: 1.0, alpha: 0.24).cgColor)
        ctx.fill(CGRect(x: bodyRect.minX, y: bodyRect.maxY - 3.5, width: bodyRect.width, height: 2.5))
        ctx.setFillColor(NSColor(white: 0.0, alpha: 0.24).cgColor)
        ctx.fill(CGRect(x: bodyRect.minX, y: bodyRect.minY, width: bodyRect.width, height: 3.0))
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(bodyPath)
        ctx.setStrokeColor(NSColor(hex: isMine ? 0x93C5FD : 0xFDA4AF, alpha: 0.72).cgColor)
        ctx.setLineWidth(1.3)
        ctx.strokePath()
        ctx.restoreGState()

        // 3. Left emblem shield inside ribbon
        let sSize: CGFloat = 28.0
        let sx = bodyRect.minX + 12.0
        let sy = bodyRect.midY - sSize * 0.5
        let shield = CGMutablePath()
        shield.move(to: CGPoint(x: sx, y: sy + sSize * 0.88))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.5, y: sy + sSize))
        shield.addLine(to: CGPoint(x: sx + sSize, y: sy + sSize * 0.88))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.92, y: sy + sSize * 0.26))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.5, y: sy))
        shield.addLine(to: CGPoint(x: sx + sSize * 0.08, y: sy + sSize * 0.26))
        shield.closeSubpath()

        ctx.saveGState()
        ctx.addPath(shield)
        ctx.setFillColor(NSColor(hex: isMine ? 0x1E3A8A : 0x7F1D1D).cgColor)
        ctx.fillPath()
        ctx.addPath(shield)
        ctx.setStrokeColor(NSColor(hex: 0xFDE047).cgColor)
        ctx.setLineWidth(1.8)
        ctx.strokePath()

        let starDot = CGRect(x: sx + sSize * 0.31, y: sy + sSize * 0.34, width: sSize * 0.38, height: sSize * 0.38)
        ctx.setFillColor(NSColor(hex: isMine ? 0x60A5FA : 0xFDE047).cgColor)
        ctx.fillEllipse(in: starDot)
        ctx.restoreGState()

        // 4. Right-end embedded Trophy Delta Medal (player blue ribbon, matching cr_ref_victory.png)
        var textMaxX = bodyRect.maxX - 12.0
        if let deltaText = trophyDeltaText, !deltaText.isEmpty {
            let pillW: CGFloat = 74.0
            let pillH: CGFloat = 24.0
            let pillRect = CGRect(
                x: bodyRect.maxX - pillW - 10.0,
                y: bodyRect.midY - pillH * 0.5,
                width: pillW,
                height: pillH
            )
            let pillPath = safeHudRoundedPath(rect: pillRect, radius: 12.0)
            let bgHex: UInt32 = trophyDeltaPositive > 0 ? 0x14532D : (trophyDeltaPositive < 0 ? 0x450A0A : 0x1E293B)
            let rimHex: UInt32 = trophyDeltaPositive > 0 ? 0xFACC15 : (trophyDeltaPositive < 0 ? 0xF87171 : 0x94A3B8)
            let txtHex: UInt32 = trophyDeltaPositive > 0 ? 0xFEF08A : (trophyDeltaPositive < 0 ? 0xFECACA : 0xE2E8F0)

            ctx.saveGState()
            ctx.addPath(pillPath)
            ctx.setFillColor(NSColor(hex: bgHex, alpha: 0.90).cgColor)
            ctx.fillPath()
            ctx.addPath(pillPath)
            ctx.setStrokeColor(NSColor(hex: rimHex, alpha: 0.92).cgColor)
            ctx.setLineWidth(1.4)
            ctx.strokePath()
            ctx.restoreGState()

            drawSupercellStrokedText(
                deltaText,
                center: CGPoint(x: pillRect.midX, y: pillRect.midY),
                fontSize: 12.5,
                fillColor: NSColor(hex: txtHex),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -3.5,
                shadowBlur: 1.5
            )
            textMaxX = pillRect.minX - 8.0
        }

        // 5. Centered Bold White-Stroked Name + Subtle Subtitle inside available ribbon center
        let textCenterX = ((sx + sSize + 6.0) + textMaxX) * 0.5
        if subtitleText.isEmpty {
            drawSupercellStrokedText(
                playerName,
                center: CGPoint(x: textCenterX, y: bodyRect.midY),
                fontSize: 16.5,
                fillColor: .white,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -4.2,
                shadowBlur: 2.0
            )
        } else {
            drawSupercellStrokedText(
                playerName,
                center: CGPoint(x: textCenterX, y: bodyRect.midY + 6.0),
                fontSize: 15.5,
                fillColor: .white,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -4.2,
                shadowBlur: 2.0
            )
            drawSupercellStrokedText(
                subtitleText,
                center: CGPoint(x: textCenterX, y: bodyRect.midY - 10.5),
                fontSize: 10.5,
                fillColor: NSColor(hex: isMine ? 0xBAE6FD : 0xFECDD3),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -3.0,
                shadowBlur: 1.2
            )
        }
    }
}

/// Borderless Stroked Title View used for Result Outcome Header & Center VS
@MainActor
private final class StrokedHeadlineView: NSView {
    var text: String = "" { didSet { needsDisplay = true } }
    var fontSize: CGFloat = 34.0 { didSet { needsDisplay = true } }
    var fillColor: NSColor = NSColor(hex: 0xFEF08A) { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard !text.isEmpty, bounds.width > 10.0 else { return }
        drawSupercellStrokedText(
            text,
            center: CGPoint(x: bounds.midX, y: bounds.midY),
            fontSize: fontSize,
            fillColor: fillColor,
            strokeColor: NSColor(hex: 0x05070E),
            strokeWidth: -5.4,
            shadowBlur: 5.0
        )
    }
}

@MainActor
final class ResultModalView: NSView {
    var onPlayAgain: (() -> Void)?
    var onReturnLobby: (() -> Void)?
    var onCrownStamp: ((Int) -> Void)?

    private let confettiView = ConfettiFallView(frame: .zero)
    private let stageColumn = NSView()
    private let outcomeTitleView = StrokedHeadlineView(frame: .zero)
    private let reasonTitleView = StrokedHeadlineView(frame: .zero)

    private let enemyRibbon = FoldedRibbonBannerView(isMine: false)
    private let enemyCushions: [VelvetCrownCushionView] = [
        VelvetCrownCushionView(isMine: false),
        VelvetCrownCushionView(isMine: false),
        VelvetCrownCushionView(isMine: false)
    ]

    private let vsEmblemView = StrokedHeadlineView(frame: .zero)

    private let myRibbon = FoldedRibbonBannerView(isMine: true)
    private let myCushions: [VelvetCrownCushionView] = [
        VelvetCrownCushionView(isMine: true),
        VelvetCrownCushionView(isMine: true),
        VelvetCrownCushionView(isMine: true)
    ]

    private var showSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        // Transparent darkened 3D campus arena visible behind ribbons (zero dark box modal!)
        layer?.backgroundColor = NSColor(hex: 0x050812, alpha: 0.56).cgColor
        isHidden = true
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews() {
        confettiView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(confettiView)

        stageColumn.translatesAutoresizingMaskIntoConstraints = false
        stageColumn.wantsLayer = true
        stageColumn.layer?.masksToBounds = false
        addSubview(stageColumn)

        outcomeTitleView.translatesAutoresizingMaskIntoConstraints = false
        outcomeTitleView.fontSize = 36.0
        stageColumn.addSubview(outcomeTitleView)

        reasonTitleView.translatesAutoresizingMaskIntoConstraints = false
        reasonTitleView.fontSize = 13.0
        reasonTitleView.fillColor = NSColor(hex: 0xF1F5F9)
        stageColumn.addSubview(reasonTitleView)

        // Top Opponent Rose-Crimson Ribbon + 3 Quilted Rose Velvet Cushions seated on top edge
        enemyRibbon.translatesAutoresizingMaskIntoConstraints = false
        stageColumn.addSubview(enemyRibbon)

        let enemyCushionRow = NSView()
        enemyCushionRow.translatesAutoresizingMaskIntoConstraints = false
        stageColumn.addSubview(enemyCushionRow)
        for c in enemyCushions {
            c.translatesAutoresizingMaskIntoConstraints = false
            enemyCushionRow.addSubview(c)
        }

        // Center Bold Stroked VS
        vsEmblemView.translatesAutoresizingMaskIntoConstraints = false
        vsEmblemView.text = "VS"
        vsEmblemView.fontSize = 24.0
        vsEmblemView.fillColor = .white
        stageColumn.addSubview(vsEmblemView)

        // Bottom Player Royal-Blue Ribbon + 3 Quilted Blue Velvet Cushions seated on top edge
        myRibbon.translatesAutoresizingMaskIntoConstraints = false
        stageColumn.addSubview(myRibbon)

        let myCushionRow = NSView()
        myCushionRow.translatesAutoresizingMaskIntoConstraints = false
        stageColumn.addSubview(myCushionRow)
        for c in myCushions {
            c.translatesAutoresizingMaskIntoConstraints = false
            myCushionRow.addSubview(c)
        }

        // Supercell 3D Beveled Action Buttons ("再来一局" + "确定")
        let againBtn = StyledActionButton(
            title: "再来一局",
            bgColor: NSColor(hex: 0xF59E0B),
            hoverColor: NSColor(hex: 0xFBBF24),
            textColor: .white,
            borderColor: NSColor(hex: 0xFEF08A, alpha: 0.90),
            fontSize: 15.0,
            weight: .heavy,
            cornerRadius: 12.0,
            target: self,
            action: #selector(handleAgain)
        )
        let lobbyBtn = StyledActionButton(
            title: "确定",
            bgColor: NSColor(hex: 0x2563EB),
            hoverColor: NSColor(hex: 0x3B82F6),
            textColor: .white,
            borderColor: NSColor(hex: 0x93C5FD, alpha: 0.85),
            fontSize: 15.0,
            weight: .heavy,
            cornerRadius: 12.0,
            target: self,
            action: #selector(handleLobby)
        )
        let btnRow = NSStackView(views: [againBtn, lobbyBtn])
        btnRow.translatesAutoresizingMaskIntoConstraints = false
        btnRow.orientation = .horizontal
        btnRow.distribution = .fillEqually
        btnRow.spacing = 14
        stageColumn.addSubview(btnRow)

        NSLayoutConstraint.activate([
            confettiView.topAnchor.constraint(equalTo: topAnchor),
            confettiView.bottomAnchor.constraint(equalTo: bottomAnchor),
            confettiView.leadingAnchor.constraint(equalTo: leadingAnchor),
            confettiView.trailingAnchor.constraint(equalTo: trailingAnchor),

            stageColumn.centerXAnchor.constraint(equalTo: centerXAnchor),
            stageColumn.centerYAnchor.constraint(equalTo: centerYAnchor),
            stageColumn.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 12),
            stageColumn.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -12),
            stageColumn.widthAnchor.constraint(lessThanOrEqualToConstant: 384),
            stageColumn.widthAnchor.constraint(equalTo: widthAnchor, constant: -24).withHudPriority(.defaultHigh),

            outcomeTitleView.topAnchor.constraint(equalTo: stageColumn.topAnchor),
            outcomeTitleView.leadingAnchor.constraint(equalTo: stageColumn.leadingAnchor),
            outcomeTitleView.trailingAnchor.constraint(equalTo: stageColumn.trailingAnchor),
            outcomeTitleView.heightAnchor.constraint(equalToConstant: 44),

            reasonTitleView.topAnchor.constraint(equalTo: outcomeTitleView.bottomAnchor, constant: -2),
            reasonTitleView.leadingAnchor.constraint(equalTo: stageColumn.leadingAnchor),
            reasonTitleView.trailingAnchor.constraint(equalTo: stageColumn.trailingAnchor),
            reasonTitleView.heightAnchor.constraint(equalToConstant: 22),

            // Opponent cushions seated above & slightly overlapping enemyRibbon top edge
            enemyCushionRow.topAnchor.constraint(equalTo: reasonTitleView.bottomAnchor, constant: 10),
            enemyCushionRow.centerXAnchor.constraint(equalTo: stageColumn.centerXAnchor),
            enemyCushionRow.widthAnchor.constraint(equalToConstant: 252),
            enemyCushionRow.heightAnchor.constraint(equalToConstant: 56),

            enemyCushions[0].leadingAnchor.constraint(equalTo: enemyCushionRow.leadingAnchor, constant: 4),
            enemyCushions[0].bottomAnchor.constraint(equalTo: enemyCushionRow.bottomAnchor),
            enemyCushions[0].widthAnchor.constraint(equalToConstant: 78),
            enemyCushions[0].heightAnchor.constraint(equalToConstant: 52),

            enemyCushions[1].centerXAnchor.constraint(equalTo: enemyCushionRow.centerXAnchor),
            enemyCushions[1].bottomAnchor.constraint(equalTo: enemyCushionRow.bottomAnchor, constant: -4),
            enemyCushions[1].widthAnchor.constraint(equalToConstant: 82),
            enemyCushions[1].heightAnchor.constraint(equalToConstant: 54),

            enemyCushions[2].trailingAnchor.constraint(equalTo: enemyCushionRow.trailingAnchor, constant: -4),
            enemyCushions[2].bottomAnchor.constraint(equalTo: enemyCushionRow.bottomAnchor),
            enemyCushions[2].widthAnchor.constraint(equalToConstant: 78),
            enemyCushions[2].heightAnchor.constraint(equalToConstant: 52),

            enemyRibbon.topAnchor.constraint(equalTo: enemyCushionRow.bottomAnchor, constant: -6),
            enemyRibbon.leadingAnchor.constraint(equalTo: stageColumn.leadingAnchor),
            enemyRibbon.trailingAnchor.constraint(equalTo: stageColumn.trailingAnchor),
            enemyRibbon.heightAnchor.constraint(equalToConstant: 54),

            vsEmblemView.topAnchor.constraint(equalTo: enemyRibbon.bottomAnchor, constant: 2),
            vsEmblemView.centerXAnchor.constraint(equalTo: stageColumn.centerXAnchor),
            vsEmblemView.widthAnchor.constraint(equalToConstant: 72),
            vsEmblemView.heightAnchor.constraint(equalToConstant: 28),

            // Player cushions seated cleanly along myRibbon top edge (zero overlap with playerName)
            myCushionRow.topAnchor.constraint(equalTo: vsEmblemView.bottomAnchor, constant: 2),
            myCushionRow.centerXAnchor.constraint(equalTo: stageColumn.centerXAnchor),
            myCushionRow.widthAnchor.constraint(equalToConstant: 262),
            myCushionRow.heightAnchor.constraint(equalToConstant: 62),

            myCushions[0].leadingAnchor.constraint(equalTo: myCushionRow.leadingAnchor, constant: 2),
            myCushions[0].bottomAnchor.constraint(equalTo: myCushionRow.bottomAnchor),
            myCushions[0].widthAnchor.constraint(equalToConstant: 82),
            myCushions[0].heightAnchor.constraint(equalToConstant: 56),

            myCushions[1].centerXAnchor.constraint(equalTo: myCushionRow.centerXAnchor),
            myCushions[1].bottomAnchor.constraint(equalTo: myCushionRow.bottomAnchor, constant: -5),
            myCushions[1].widthAnchor.constraint(equalToConstant: 86),
            myCushions[1].heightAnchor.constraint(equalToConstant: 58),

            myCushions[2].trailingAnchor.constraint(equalTo: myCushionRow.trailingAnchor, constant: -2),
            myCushions[2].bottomAnchor.constraint(equalTo: myCushionRow.bottomAnchor),
            myCushions[2].widthAnchor.constraint(equalToConstant: 82),
            myCushions[2].heightAnchor.constraint(equalToConstant: 56),

            myRibbon.topAnchor.constraint(equalTo: myCushionRow.bottomAnchor, constant: -6),
            myRibbon.leadingAnchor.constraint(equalTo: stageColumn.leadingAnchor),
            myRibbon.trailingAnchor.constraint(equalTo: stageColumn.trailingAnchor),
            myRibbon.heightAnchor.constraint(equalToConstant: 58),

            btnRow.topAnchor.constraint(equalTo: myRibbon.bottomAnchor, constant: 22),
            btnRow.leadingAnchor.constraint(equalTo: stageColumn.leadingAnchor, constant: 28),
            btnRow.trailingAnchor.constraint(equalTo: stageColumn.trailingAnchor, constant: -28),
            btnRow.heightAnchor.constraint(equalToConstant: 42),
            btnRow.bottomAnchor.constraint(equalTo: stageColumn.bottomAnchor)
        ])
    }

    func hideAndReset() {
        showSeq += 1
        confettiView.stop()
        stageColumn.layer?.removeAllAnimations()
        for c in enemyCushions { c.resetUnearned() }
        for c in myCushions { c.resetUnearned() }
        isHidden = true
    }

    func show(
        winner: MatchWinner,
        mySide: Side,
        crowns: [Int],
        reason: String,
        trophyDelta: Int = 0,
        opponentName: String = "校园对手"
    ) {
        showSeq += 1
        let seq = showSeq

        let myC = max(0, min(3, mySide < crowns.count ? crowns[mySide] : 0))
        let enemyIdx = mySide == 0 ? 1 : 0
        let enemyC = max(0, min(3, enemyIdx < crowns.count ? crowns[enemyIdx] : 0))

        let confettiPalette: [UInt32]
        switch winner {
        case .draw:
            outcomeTitleView.text = "平局!"
            outcomeTitleView.fillColor = NSColor(hex: 0xFDE68A)
            reasonTitleView.text = reason.isEmpty ? "势均力敌 · 平局收场" : reason
            confettiPalette = [0xFDE047, 0xCBD5E1, 0x93C5FD]
        case .side(let wSide) where wSide == mySide:
            outcomeTitleView.text = "胜利!"
            outcomeTitleView.fillColor = NSColor(hex: 0x60A5FA)
            reasonTitleView.text = reason.isEmpty ? "漂亮推塔 · 获得胜利!" : reason
            confettiPalette = [0x38BDF8, 0x2563EB, 0xFACC15, 0xFFFFFF, 0x60A5FA]
        default:
            outcomeTitleView.text = "惜败"
            outcomeTitleView.fillColor = NSColor(hex: 0xFB7185)
            if enemyC >= 3 || reason.contains("国王塔") || reason.contains("主塔") {
                reasonTitleView.text = "我方国王塔被摧毁"
            } else if reason.contains("皇冠") {
                reasonTitleView.text = "皇冠数量落后 · 对局结束"
            } else {
                reasonTitleView.text = reason
            }
            confettiPalette = [0xFB7185, 0xE11D48, 0xF59E0B]
        }

        enemyRibbon.playerName = opponentName
        enemyRibbon.subtitleText = "红方 · \(enemyC) 冠"
        enemyRibbon.trophyDeltaText = nil

        myRibbon.playerName = "我方 · 校园指挥官"
        myRibbon.subtitleText = "蓝方 · \(myC) 冠"
        if trophyDelta > 0 {
            myRibbon.trophyDeltaText = "🏆 +\(trophyDelta)"
            myRibbon.trophyDeltaPositive = 1
        } else if trophyDelta < 0 {
            myRibbon.trophyDeltaText = "🏆 \(trophyDelta)"
            myRibbon.trophyDeltaPositive = -1
        } else {
            myRibbon.trophyDeltaText = "🏆 +0"
            myRibbon.trophyDeltaPositive = 0
        }

        for c in enemyCushions { c.resetUnearned() }
        for c in myCushions { c.resetUnearned() }

        isHidden = false
        layoutSubtreeIfNeeded()
        confettiView.start(colors: confettiPalette)

        if let sLayer = stageColumn.layer, stageColumn.bounds.width > 12.0 {
            let pop = CABasicAnimation(keyPath: "transform")
            pop.fromValue = NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.88, bounds: stageColumn.bounds))
            pop.toValue = NSValue(caTransform3D: CATransform3DIdentity)
            pop.duration = 0.24
            pop.timingFunction = CAMediaTimingFunction(name: .easeOut)
            sLayer.add(pop, forKey: "ribbonStagePop")
        }

        // Stamp enemy crowns lightly, then staggered 0.28s Clash Royale 3-Crown Slam on Player Velvet Cushions!
        if enemyC > 0 || myC > 0 {
            Task { @MainActor [weak self] in
                if enemyC > 0 {
                    try? await Task.sleep(nanoseconds: 120_000_000)
                    guard let self, self.showSeq == seq, !self.isHidden else { return }
                    for eIdx in 0..<enemyC {
                        self.enemyCushions[eIdx].stampEarned(animated: true)
                    }
                }
                for idx in 0..<myC {
                    let waitMs: UInt64 = (idx == 0) ? 180 : 280
                    try? await Task.sleep(nanoseconds: waitMs * 1_000_000)
                    guard let self, self.showSeq == seq, !self.isHidden else { return }
                    self.myCushions[idx].stampEarned(animated: true)
                    self.onCrownStamp?(idx)
                }
            }
        }
    }

    @objc private func handleAgain() { onPlayAgain?() }
    @objc private func handleLobby() { onReturnLobby?() }
}

// MARK: - Non-Blocking 3-Stage Match Start Ritual Banner (0..360ms Arena Flash -> 360..840ms VS Ribbons -> 840ms FIGHT!)

@MainActor
private final class ArenaIntroFlashView: NSView {
    var titleText: String = "⚔ 摩登都市校园" { didSet { needsDisplay = true } }
    var subText: String = "一阶竞技场" { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 40.0, bounds.height > 20.0 else { return }
        drawSupercellStrokedText(
            titleText,
            center: CGPoint(x: bounds.midX, y: bounds.midY + 14.0),
            fontSize: 28.0,
            fillColor: NSColor(hex: 0xFEF08A),
            strokeColor: NSColor(hex: 0x05070E),
            strokeWidth: -5.4,
            shadowBlur: 6.0
        )
        drawSupercellStrokedText(
            subText,
            center: CGPoint(x: bounds.midX, y: bounds.midY - 16.0),
            fontSize: 16.0,
            fillColor: .white,
            strokeColor: NSColor(hex: 0x05070E),
            strokeWidth: -4.0,
            shadowBlur: 4.0
        )
    }
}

@MainActor
final class MatchStartVSBannerView: NSView {
    private let arenaIntroView = ArenaIntroFlashView(frame: .zero)
    private let stackContainer = NSView()
    private let redRibbon = NSView()
    private let opponentTitleLabel = NSTextField(labelWithString: "人机 · 普通")
    private let redTagLabel = NSTextField(labelWithString: "红方")
    private let vsBadge = NSView()
    private let vsLabel = NSTextField(labelWithString: "VS")
    private let blueRibbon = NSView()
    private let playerTitleLabel = NSTextField(labelWithString: "我方 · 校园指挥官")
    private let trophyBadgeLabel = NSTextField(labelWithString: "🏆 0")
    private let arenaSubPill = NSView()
    private let arenaSubLabel = NSTextField(labelWithString: "一阶竞技场 · 摩登都市校园")
    private var showSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private func setupViews() {
        arenaIntroView.translatesAutoresizingMaskIntoConstraints = false
        arenaIntroView.isHidden = true
        addSubview(arenaIntroView)

        stackContainer.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stackContainer)

        redRibbon.translatesAutoresizingMaskIntoConstraints = false
        redRibbon.wantsLayer = true
        redRibbon.layer?.backgroundColor = NSColor(hex: 0x991B1B, alpha: 0.94).cgColor
        redRibbon.layer?.cornerRadius = 13.0
        redRibbon.layer?.borderWidth = 1.6
        redRibbon.layer?.borderColor = NSColor(hex: 0xFCA5A5, alpha: 0.85).cgColor
        redRibbon.layer?.shadowColor = NSColor.black.cgColor
        redRibbon.layer?.shadowOpacity = 0.55
        redRibbon.layer?.shadowRadius = 10.0
        redRibbon.layer?.shadowOffset = CGSize(width: 0.0, height: -3.0)
        stackContainer.addSubview(redRibbon)

        let redDot = NSView()
        redDot.translatesAutoresizingMaskIntoConstraints = false
        redDot.wantsLayer = true
        redDot.layer?.backgroundColor = NSColor(hex: 0xFF525A).cgColor
        redDot.layer?.cornerRadius = 5.0
        redRibbon.addSubview(redDot)

        opponentTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        opponentTitleLabel.font = GameFont.display(size: 16.5, fallbackWeight: .heavy)
        opponentTitleLabel.textColor = .white
        opponentTitleLabel.lineBreakMode = .byTruncatingTail
        opponentTitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        redRibbon.addSubview(opponentTitleLabel)

        redTagLabel.translatesAutoresizingMaskIntoConstraints = false
        redTagLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .heavy)
        redTagLabel.textColor = NSColor(hex: 0xFEE2E2)
        redTagLabel.alignment = .center
        redTagLabel.wantsLayer = true
        redTagLabel.layer?.backgroundColor = NSColor(hex: 0x450A0A, alpha: 0.72).cgColor
        redTagLabel.layer?.cornerRadius = 8.0
        redRibbon.addSubview(redTagLabel)

        blueRibbon.translatesAutoresizingMaskIntoConstraints = false
        blueRibbon.wantsLayer = true
        blueRibbon.layer?.backgroundColor = NSColor(hex: 0x1D4ED8, alpha: 0.94).cgColor
        blueRibbon.layer?.cornerRadius = 13.0
        blueRibbon.layer?.borderWidth = 1.6
        blueRibbon.layer?.borderColor = NSColor(hex: 0x93C5FD, alpha: 0.85).cgColor
        blueRibbon.layer?.shadowColor = NSColor.black.cgColor
        blueRibbon.layer?.shadowOpacity = 0.55
        blueRibbon.layer?.shadowRadius = 10.0
        blueRibbon.layer?.shadowOffset = CGSize(width: 0.0, height: -3.0)
        stackContainer.addSubview(blueRibbon)

        let blueDot = NSView()
        blueDot.translatesAutoresizingMaskIntoConstraints = false
        blueDot.wantsLayer = true
        blueDot.layer?.backgroundColor = NSColor(hex: 0x60A5FA).cgColor
        blueDot.layer?.cornerRadius = 5.0
        blueRibbon.addSubview(blueDot)

        playerTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        playerTitleLabel.font = GameFont.display(size: 16.5, fallbackWeight: .heavy)
        playerTitleLabel.textColor = .white
        playerTitleLabel.lineBreakMode = .byTruncatingTail
        playerTitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        blueRibbon.addSubview(playerTitleLabel)

        trophyBadgeLabel.translatesAutoresizingMaskIntoConstraints = false
        trophyBadgeLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .heavy)
        trophyBadgeLabel.textColor = NSColor(hex: 0xFDE047)
        trophyBadgeLabel.alignment = .center
        trophyBadgeLabel.wantsLayer = true
        trophyBadgeLabel.layer?.backgroundColor = NSColor(hex: 0x0F172A, alpha: 0.72).cgColor
        trophyBadgeLabel.layer?.cornerRadius = 8.0
        trophyBadgeLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        trophyBadgeLabel.setContentHuggingPriority(.required, for: .horizontal)
        blueRibbon.addSubview(trophyBadgeLabel)

        // Centered Golden VS Shield above both ribbons
        vsBadge.translatesAutoresizingMaskIntoConstraints = false
        vsBadge.wantsLayer = true
        vsBadge.layer?.backgroundColor = NSColor(hex: 0xF59E0B).cgColor
        vsBadge.layer?.cornerRadius = 27.0
        vsBadge.layer?.borderWidth = 2.6
        vsBadge.layer?.borderColor = NSColor(hex: 0xFEF08A).cgColor
        vsBadge.layer?.shadowColor = NSColor(hex: 0xF59E0B).cgColor
        vsBadge.layer?.shadowOpacity = 0.75
        vsBadge.layer?.shadowRadius = 12.0
        vsBadge.layer?.shadowOffset = .zero
        stackContainer.addSubview(vsBadge)

        vsLabel.translatesAutoresizingMaskIntoConstraints = false
        vsLabel.font = GameFont.display(size: 23.0, fallbackWeight: .black)
        vsLabel.textColor = .white
        vsLabel.alignment = .center
        vsBadge.addSubview(vsLabel)

        arenaSubPill.translatesAutoresizingMaskIntoConstraints = false
        arenaSubPill.wantsLayer = true
        arenaSubPill.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.88).cgColor
        arenaSubPill.layer?.cornerRadius = 11.0
        arenaSubPill.layer?.borderWidth = 1.0
        arenaSubPill.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.55).cgColor
        stackContainer.addSubview(arenaSubPill)

        arenaSubLabel.translatesAutoresizingMaskIntoConstraints = false
        arenaSubLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .bold)
        arenaSubLabel.textColor = NSColor(hex: 0xFDE68A)
        arenaSubLabel.alignment = .center
        arenaSubPill.addSubview(arenaSubLabel)

        NSLayoutConstraint.activate([
            arenaIntroView.centerXAnchor.constraint(equalTo: centerXAnchor),
            arenaIntroView.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -24),
            arenaIntroView.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
            arenaIntroView.widthAnchor.constraint(equalTo: widthAnchor, constant: -24).withHudPriority(.defaultHigh),
            arenaIntroView.heightAnchor.constraint(equalToConstant: 78),

            stackContainer.centerXAnchor.constraint(equalTo: centerXAnchor),
            stackContainer.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -24),
            stackContainer.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 18),
            stackContainer.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -18),
            stackContainer.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
            stackContainer.widthAnchor.constraint(equalTo: widthAnchor, constant: -36).withHudPriority(.defaultHigh),

            redRibbon.topAnchor.constraint(equalTo: stackContainer.topAnchor),
            redRibbon.leadingAnchor.constraint(equalTo: stackContainer.leadingAnchor),
            redRibbon.trailingAnchor.constraint(equalTo: stackContainer.trailingAnchor),
            redRibbon.heightAnchor.constraint(equalToConstant: 44),

            redDot.leadingAnchor.constraint(equalTo: redRibbon.leadingAnchor, constant: 12),
            redDot.centerYAnchor.constraint(equalTo: redRibbon.centerYAnchor),
            redDot.widthAnchor.constraint(equalToConstant: 10),
            redDot.heightAnchor.constraint(equalToConstant: 10),

            opponentTitleLabel.leadingAnchor.constraint(equalTo: redDot.trailingAnchor, constant: 9),
            opponentTitleLabel.centerYAnchor.constraint(equalTo: redRibbon.centerYAnchor),
            opponentTitleLabel.trailingAnchor.constraint(lessThanOrEqualTo: redTagLabel.leadingAnchor, constant: -8),

            redTagLabel.trailingAnchor.constraint(equalTo: redRibbon.trailingAnchor, constant: -10),
            redTagLabel.centerYAnchor.constraint(equalTo: redRibbon.centerYAnchor),
            redTagLabel.widthAnchor.constraint(equalToConstant: 42),
            redTagLabel.heightAnchor.constraint(equalToConstant: 20),

            blueRibbon.topAnchor.constraint(equalTo: redRibbon.bottomAnchor, constant: 34),
            blueRibbon.leadingAnchor.constraint(equalTo: stackContainer.leadingAnchor),
            blueRibbon.trailingAnchor.constraint(equalTo: stackContainer.trailingAnchor),
            blueRibbon.heightAnchor.constraint(equalToConstant: 44),

            blueDot.leadingAnchor.constraint(equalTo: blueRibbon.leadingAnchor, constant: 12),
            blueDot.centerYAnchor.constraint(equalTo: blueRibbon.centerYAnchor),
            blueDot.widthAnchor.constraint(equalToConstant: 10),
            blueDot.heightAnchor.constraint(equalToConstant: 10),

            playerTitleLabel.leadingAnchor.constraint(equalTo: blueDot.trailingAnchor, constant: 9),
            playerTitleLabel.centerYAnchor.constraint(equalTo: blueRibbon.centerYAnchor),
            playerTitleLabel.trailingAnchor.constraint(lessThanOrEqualTo: trophyBadgeLabel.leadingAnchor, constant: -8),

            trophyBadgeLabel.trailingAnchor.constraint(equalTo: blueRibbon.trailingAnchor, constant: -10),
            trophyBadgeLabel.centerYAnchor.constraint(equalTo: blueRibbon.centerYAnchor),
            trophyBadgeLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 56),
            trophyBadgeLabel.heightAnchor.constraint(equalToConstant: 20),

            vsBadge.centerXAnchor.constraint(equalTo: stackContainer.centerXAnchor),
            vsBadge.centerYAnchor.constraint(equalTo: redRibbon.bottomAnchor, constant: 17),
            vsBadge.widthAnchor.constraint(equalToConstant: 54),
            vsBadge.heightAnchor.constraint(equalToConstant: 54),

            vsLabel.centerXAnchor.constraint(equalTo: vsBadge.centerXAnchor),
            vsLabel.centerYAnchor.constraint(equalTo: vsBadge.centerYAnchor),

            arenaSubPill.topAnchor.constraint(equalTo: blueRibbon.bottomAnchor, constant: 10),
            arenaSubPill.centerXAnchor.constraint(equalTo: stackContainer.centerXAnchor),
            arenaSubPill.heightAnchor.constraint(equalToConstant: 22),
            arenaSubPill.bottomAnchor.constraint(equalTo: stackContainer.bottomAnchor),

            arenaSubLabel.leadingAnchor.constraint(equalTo: arenaSubPill.leadingAnchor, constant: 12),
            arenaSubLabel.trailingAnchor.constraint(equalTo: arenaSubPill.trailingAnchor, constant: -12),
            arenaSubLabel.centerYAnchor.constraint(equalTo: arenaSubPill.centerYAnchor)
        ])
    }

    func hideImmediately() {
        showSeq += 1
        arenaIntroView.layer?.removeAllAnimations()
        arenaIntroView.isHidden = true
        stackContainer.isHidden = false
        redRibbon.layer?.removeAllAnimations()
        blueRibbon.layer?.removeAllAnimations()
        vsBadge.layer?.removeAllAnimations()
        layer?.removeAllAnimations()
        alphaValue = 1.0
        isHidden = true
    }

    func show(opponentTitle: String, playerTrophies: Int, subtitle: String = "一阶竞技场 · 摩登都市校园") {
        showSeq += 1
        let seq = showSeq

        opponentTitleLabel.stringValue = opponentTitle
        trophyBadgeLabel.stringValue = " 🏆 \(playerTrophies) "
        arenaSubLabel.stringValue = subtitle
        arenaIntroView.titleText = "⚔ 摩登都市校园"
        arenaIntroView.subText = subtitle.contains("无限") ? "一阶竞技场 · 无限圣水 ∞" : "一阶竞技场"

        arenaIntroView.layer?.removeAllAnimations()
        redRibbon.layer?.removeAllAnimations()
        blueRibbon.layer?.removeAllAnimations()
        vsBadge.layer?.removeAllAnimations()
        layer?.removeAllAnimations()

        // Stage 1 (0..360ms): Borderless Arena Emblem Flash (cr_live_match1.mp4 00:13)
        alphaValue = 1.0
        isHidden = false
        arenaIntroView.isHidden = false
        stackContainer.isHidden = true
        layoutSubtreeIfNeeded()

        if arenaIntroView.bounds.width > 12.0 {
            let introPop = CAKeyframeAnimation(keyPath: "transform")
            introPop.values = [
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.65, bounds: arenaIntroView.bounds)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.08, bounds: arenaIntroView.bounds)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            introPop.keyTimes = [0.0, 0.55, 1.0]
            introPop.duration = 0.24
            introPop.timingFunction = CAMediaTimingFunction(name: .easeOut)
            arenaIntroView.layer?.add(introPop, forKey: "arenaIntroPop")
        }

        // Stage 2 (360..820ms): Red & Blue Opponent/Player Ribbons + Gold VS -> Stage 3 (820ms fade out for FIGHT!)
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 360_000_000)
            guard let self, self.showSeq == seq, !self.isHidden else { return }

            self.arenaIntroView.isHidden = true
            self.stackContainer.isHidden = false
            self.layoutSubtreeIfNeeded()

            let redSlide = CABasicAnimation(keyPath: "transform.translation.x")
            redSlide.fromValue = 120.0
            redSlide.toValue = 0.0
            redSlide.duration = 0.24
            redSlide.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.30, 1.0)
            self.redRibbon.layer?.add(redSlide, forKey: "vsRedSlide")

            let blueSlide = CABasicAnimation(keyPath: "transform.translation.x")
            blueSlide.fromValue = -120.0
            blueSlide.toValue = 0.0
            blueSlide.duration = 0.24
            blueSlide.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.30, 1.0)
            self.blueRibbon.layer?.add(blueSlide, forKey: "vsBlueSlide")

            if self.vsBadge.bounds.width > 4.0 {
                let vsPop = CAKeyframeAnimation(keyPath: "transform")
                vsPop.values = [
                    NSValue(caTransform3D: makeCenteredScaleTransform(scale: 2.0, bounds: self.vsBadge.bounds)),
                    NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.88, bounds: self.vsBadge.bounds)),
                    NSValue(caTransform3D: CATransform3DIdentity)
                ]
                vsPop.keyTimes = [0.0, 0.62, 1.0]
                vsPop.duration = 0.30
                vsPop.timingFunction = CAMediaTimingFunction(name: .easeOut)
                self.vsBadge.layer?.add(vsPop, forKey: "vsBadgePop")
            }

            try? await Task.sleep(nanoseconds: 460_000_000)
            guard self.showSeq == seq, !self.isHidden else { return }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.18
                ctx.timingFunction = CAMediaTimingFunction(name: .easeIn)
                self.animator().alphaValue = 0.0
            }
            try? await Task.sleep(nanoseconds: 190_000_000)
            guard self.showSeq == seq else { return }
            self.isHidden = true
            self.alphaValue = 1.0
        }
    }
}

// MARK: - Borderless Supercell Stroked Center Callouts (FIGHT!, 60s->2x, 30s, Sudden Death, cr_gameplay_match.mp4)

@MainActor
final class RoyalCenterCalloutView: NSView {
    private enum Mode {
        case fight
        case secondsLeft(num: String, numColor: NSColor)
        case doubleElixir
        case matchEndingSoon
        case matchOver
        case suddenDeath
        case headline(title: String, subtitle: String?, color: NSColor)
    }

    private var currentMode: Mode = .fight
    private var showSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func hideImmediately() {
        showSeq += 1
        layer?.removeAllAnimations()
        alphaValue = 1.0
        isHidden = true
    }

    func showFight() {
        presentMode(.fight, durationMs: 850)
    }

    func showSixtySecondsSequence() {
        showSeq += 1
        let seq = showSeq
        applyVisualMode(.secondsLeft(num: "60", numColor: NSColor(hex: 0xFF54C8)))

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard let self, self.showSeq == seq else { return }
            self.applyVisualMode(.doubleElixir)

            try? await Task.sleep(nanoseconds: 1_050_000_000)
            guard self.showSeq == seq, !self.isHidden else { return }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.24
                self.animator().alphaValue = 0.0
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard self.showSeq == seq else { return }
            self.isHidden = true
            self.alphaValue = 1.0
        }
    }

    func showThirtySeconds() {
        presentMode(.secondsLeft(num: "30", numColor: NSColor(hex: 0xFACC15)), durationMs: 1_150)
    }

    func showMatchEndingSoon() {
        presentMode(.matchEndingSoon, durationMs: 1_250)
    }

    func showMatchOver() {
        presentMode(.matchOver, durationMs: 720)
    }

    func showSuddenDeath() {
        presentMode(.suddenDeath, durationMs: 1_850)
    }

    func showHeadline(title: String, subtitle: String? = nil, colorHex: UInt32 = 0xFEF08A, duration: TimeInterval = 2.0) {
        presentMode(
            .headline(title: title, subtitle: subtitle, color: NSColor(hex: colorHex)),
            durationMs: UInt64(max(0.5, duration) * 1_000.0)
        )
    }

    private func presentMode(_ mode: Mode, durationMs: UInt64) {
        showSeq += 1
        let seq = showSeq
        applyVisualMode(mode)

        let holdMs = durationMs > 240 ? (durationMs - 240) : durationMs
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: holdMs * 1_000_000)
            guard let self, self.showSeq == seq, !self.isHidden else { return }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.24
                self.animator().alphaValue = 0.0
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard self.showSeq == seq else { return }
            self.isHidden = true
            self.alphaValue = 1.0
        }
    }

    private func applyVisualMode(_ mode: Mode) {
        currentMode = mode
        layer?.removeAllAnimations()
        alphaValue = 1.0
        isHidden = false
        needsDisplay = true
        layoutSubtreeIfNeeded()

        if let layer, bounds.width > 12.0 {
            let pop = CAKeyframeAnimation(keyPath: "transform")
            pop.values = [
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.50, bounds: bounds)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.14, bounds: bounds)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            pop.keyTimes = [0.0, 0.56, 1.0]
            pop.duration = 0.30
            pop.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(pop, forKey: "royalCalloutPop")
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 40.0, bounds.height > 40.0 else { return }

        let cx = bounds.midX
        let cy = bounds.midY + 18.0 // Slightly above dead center (over river)

        switch currentMode {
        case .fight:
            drawSupercellStrokedText(
                "开战!",
                center: CGPoint(x: cx, y: cy),
                fontSize: 48.0,
                fillColor: NSColor(hex: 0xFEF08A),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -6.2,
                shadowBlur: 7.0
            )

        case .secondsLeft(let num, let numColor):
            // Large colored number + crisp white "秒剩余" side-by-side (matching cr_gameplay_match.mp4 00:42 & 00:49)
            drawSupercellStrokedText(
                num,
                center: CGPoint(x: cx - 56.0, y: cy),
                fontSize: 52.0,
                fillColor: numColor,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -6.2,
                shadowBlur: 6.0
            )
            drawSupercellStrokedText(
                "秒剩余",
                center: CGPoint(x: cx + 36.0, y: cy),
                fontSize: 28.0,
                fillColor: .white,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -5.2,
                shadowBlur: 5.0
            )

        case .doubleElixir:
            // Glowing purple droplet icon + golden "双倍圣水 2×" (matching cr_gameplay_match.mp4 00:44)
            let dropX = cx - 98.0
            let dropR: CGFloat = 14.0
            let dropTopY = cy + 20.0
            let dropBellyY = cy - 5.0
            let drop = CGMutablePath()
            drop.move(to: CGPoint(x: dropX, y: dropTopY))
            drop.addCurve(
                to: CGPoint(x: dropX - dropR, y: dropBellyY),
                control1: CGPoint(x: dropX - dropR * 0.2, y: dropTopY - 8.0),
                control2: CGPoint(x: dropX - dropR, y: dropBellyY + 10.0)
            )
            drop.addArc(center: CGPoint(x: dropX, y: dropBellyY), radius: dropR, startAngle: .pi, endAngle: .pi * 2.0, clockwise: false)
            drop.addCurve(
                to: CGPoint(x: dropX, y: dropTopY),
                control1: CGPoint(x: dropX + dropR, y: dropBellyY + 10.0),
                control2: CGPoint(x: dropX + dropR * 0.2, y: dropTopY - 8.0)
            )
            drop.closeSubpath()

            ctx.saveGState()
            ctx.setShadow(offset: .zero, blur: 10.0, color: NSColor(hex: 0xEC3AE8, alpha: 0.90).cgColor)
            ctx.addPath(drop)
            ctx.setFillColor(NSColor(hex: 0xEC3AE8).cgColor)
            ctx.fillPath()
            ctx.addPath(drop)
            ctx.setStrokeColor(NSColor(hex: 0xFEF08A).cgColor)
            ctx.setLineWidth(2.0)
            ctx.strokePath()
            ctx.restoreGState()

            drawSupercellStrokedText(
                "双倍圣水 2×",
                center: CGPoint(x: cx + 18.0, y: cy),
                fontSize: 30.0,
                fillColor: NSColor(hex: 0xFEF08A),
                strokeColor: NSColor(hex: 0x3B0764),
                strokeWidth: -5.4,
                shadowBlur: 6.0
            )

        case .matchEndingSoon:
            drawSupercellStrokedText(
                "比赛即将结束...",
                center: CGPoint(x: cx, y: cy),
                fontSize: 30.0,
                fillColor: .white,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -5.4,
                shadowBlur: 6.0
            )

        case .matchOver:
            drawSupercellStrokedText(
                "比赛结束!",
                center: CGPoint(x: cx, y: cy),
                fontSize: 44.0,
                fillColor: NSColor(hex: 0xFEF08A),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -6.2,
                shadowBlur: 7.0
            )

        case .suddenDeath:
            drawSupercellStrokedText(
                "突然死亡!",
                center: CGPoint(x: cx, y: cy + 16.0),
                fontSize: 38.0,
                fillColor: NSColor(hex: 0xFF4D4F),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -5.8,
                shadowBlur: 6.0
            )
            drawSupercellStrokedText(
                "再拿一冠即获胜!",
                center: CGPoint(x: cx, y: cy - 20.0),
                fontSize: 19.0,
                fillColor: NSColor(hex: 0xFEF08A),
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -4.2,
                shadowBlur: 4.0
            )

        case .headline(let title, let subtitle, let color):
            let yOffset: CGFloat = (subtitle != nil) ? 12.0 : 0.0
            drawSupercellStrokedText(
                title,
                center: CGPoint(x: cx, y: cy + yOffset),
                fontSize: 26.0,
                fillColor: color,
                strokeColor: NSColor(hex: 0x05070E),
                strokeWidth: -4.8,
                shadowBlur: 5.0
            )
            if let subtitle, !subtitle.isEmpty {
                drawSupercellStrokedText(
                    subtitle,
                    center: CGPoint(x: cx, y: cy - 18.0),
                    fontSize: 15.0,
                    fillColor: .white,
                    strokeColor: NSColor(hex: 0x05070E),
                    strokeWidth: -3.6,
                    shadowBlur: 3.0
                )
            }
        }
    }
}

// MARK: - Mid-Arena 3-Crown Progress Strip on Tower Collapse (cr_gameplay_3crown.mp4 00:56 & 01:12)

@MainActor
private final class MiniStripCrownView: NSView {
    var isMine: Bool = true
    var earned: Bool = false { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func stampPop() {
        guard let layer, bounds.width > 4.0 else { return }
        let pop = CAKeyframeAnimation(keyPath: "transform")
        pop.values = [
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 2.1, bounds: bounds)),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.88, bounds: bounds)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        pop.keyTimes = [0.0, 0.56, 1.0]
        pop.duration = 0.28
        pop.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(pop, forKey: "stripCrownStamp")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 6.0, bounds.height > 6.0 else { return }
        drawRoyalCrownVector(in: ctx, rect: bounds.insetBy(dx: 2.0, dy: 2.0), isBlueBand: isMine, earned: earned)
    }
}

@MainActor
final class TowerCrownBannerView: NSView {
    private let groupView = NSView()
    private let scorerLabelView = StrokedHeadlineView(frame: .zero)
    private let crownViews: [MiniStripCrownView] = [
        MiniStripCrownView(frame: .zero),
        MiniStripCrownView(frame: .zero),
        MiniStripCrownView(frame: .zero)
    ]
    private var groupCenterYConstraint: NSLayoutConstraint?
    private var showSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private func setupViews() {
        groupView.translatesAutoresizingMaskIntoConstraints = false
        groupView.wantsLayer = true
        addSubview(groupView)

        scorerLabelView.translatesAutoresizingMaskIntoConstraints = false
        scorerLabelView.fontSize = 18.0
        groupView.addSubview(scorerLabelView)

        for c in crownViews {
            c.translatesAutoresizingMaskIntoConstraints = false
            groupView.addSubview(c)
        }

        let cy = groupView.centerYAnchor.constraint(equalTo: centerYAnchor, constant: 60)
        self.groupCenterYConstraint = cy

        NSLayoutConstraint.activate([
            groupView.centerXAnchor.constraint(equalTo: centerXAnchor),
            cy,
            groupView.widthAnchor.constraint(equalToConstant: 210),
            groupView.heightAnchor.constraint(equalToConstant: 70),

            scorerLabelView.topAnchor.constraint(equalTo: groupView.topAnchor),
            scorerLabelView.leadingAnchor.constraint(equalTo: groupView.leadingAnchor),
            scorerLabelView.trailingAnchor.constraint(equalTo: groupView.trailingAnchor),
            scorerLabelView.heightAnchor.constraint(equalToConstant: 24),

            crownViews[0].leadingAnchor.constraint(equalTo: groupView.leadingAnchor, constant: 34),
            crownViews[0].bottomAnchor.constraint(equalTo: groupView.bottomAnchor),
            crownViews[0].widthAnchor.constraint(equalToConstant: 42),
            crownViews[0].heightAnchor.constraint(equalToConstant: 36),

            crownViews[1].centerXAnchor.constraint(equalTo: groupView.centerXAnchor),
            crownViews[1].bottomAnchor.constraint(equalTo: groupView.bottomAnchor, constant: -5),
            crownViews[1].widthAnchor.constraint(equalToConstant: 46),
            crownViews[1].heightAnchor.constraint(equalToConstant: 40),

            crownViews[2].trailingAnchor.constraint(equalTo: groupView.trailingAnchor, constant: -34),
            crownViews[2].bottomAnchor.constraint(equalTo: groupView.bottomAnchor),
            crownViews[2].widthAnchor.constraint(equalToConstant: 42),
            crownViews[2].heightAnchor.constraint(equalToConstant: 36)
        ])
    }

    func hideImmediately() {
        showSeq += 1
        groupView.layer?.removeAllAnimations()
        for c in crownViews { c.layer?.removeAllAnimations() }
        alphaValue = 1.0
        isHidden = true
    }

    func show(scorerName: String, earnedCount: Int, isMine: Bool) {
        showSeq += 1
        let seq = showSeq
        let clamped = max(1, min(3, earnedCount))

        // Appear in the scorer's half of the battlefield (positive constant pushes lower in AppKit top-anchored centerY? Wait: centerYAnchor + constant moves DOWN in AutoLayout!)
        groupCenterYConstraint?.constant = isMine ? 72.0 : -118.0
        scorerLabelView.text = scorerName
        scorerLabelView.fillColor = isMine ? NSColor(hex: 0xBAE6FD) : NSColor(hex: 0xFECDD3)

        for idx in 0..<3 {
            crownViews[idx].isMine = isMine
            crownViews[idx].earned = (idx < clamped)
        }

        layer?.removeAllAnimations()
        alphaValue = 1.0
        isHidden = false
        layoutSubtreeIfNeeded()

        crownViews[clamped - 1].stampPop()

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_180_000_000)
            guard let self, self.showSeq == seq, !self.isHidden else { return }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.26
                self.animator().alphaValue = 0.0
            }
            try? await Task.sleep(nanoseconds: 270_000_000)
            guard self.showSeq == seq else { return }
            self.isHidden = true
            self.alphaValue = 1.0
        }
    }
}

// MARK: - Event Banner, Reconnect Banner, Sandbox Bar & Topmost Toast

@MainActor
final class FloatingBannerView: NSView {
    private let label = NSTextField(labelWithString: "")
    private var hideTimer: Timer?

    init(bgHex: UInt32, borderHex: UInt32, fontSize: CGFloat = 13.5) {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: bgHex, alpha: 0.92).cgColor
        layer?.cornerRadius = 16.0
        layer?.borderWidth = 1.0
        layer?.borderColor = NSColor(hex: borderHex, alpha: 0.6).cgColor
        isHidden = true

        label.translatesAutoresizingMaskIntoConstraints = false
        label.font = NSFont.systemFont(ofSize: fontSize, weight: .bold)
        label.textColor = .white
        label.alignment = .center
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        addSubview(label)

        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: topAnchor, constant: 7),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -7),
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(text: String, accentHex: UInt32? = nil, autoHideAfter duration: TimeInterval? = nil) {
        hideTimer?.invalidate()
        hideTimer = nil
        label.stringValue = text
        if let hex = accentHex {
            layer?.borderColor = NSColor(hex: hex, alpha: 0.75).cgColor
        }
        isHidden = false
        if let duration {
            hideTimer = Timer.scheduledTimer(withTimeInterval: duration, repeats: false) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.isHidden = true
                }
            }
        }
    }

    func hide() {
        hideTimer?.invalidate()
        hideTimer = nil
        isHidden = true
    }
}

@MainActor
final class SandboxPreviewBarView: NSView {
    var onResetCamera: (() -> Void)?
    var onExit: (() -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.86).cgColor
        layer?.cornerRadius = 12.0
        layer?.borderWidth = 1.0
        layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        isHidden = true

        let hint = NSTextField(labelWithString: "3D 预览 · 拖动旋转 / 滚轮缩放")
        hint.font = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        hint.textColor = NSColor(hex: 0xE2E8F0)
        hint.lineBreakMode = .byTruncatingTail
        hint.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let resetBtn = StyledActionButton(
            title: "重置",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 11.5,
            cornerRadius: 7.0,
            target: self,
            action: #selector(handleReset)
        )
        let exitBtn = StyledActionButton(
            title: "返回",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 11.5,
            cornerRadius: 7.0,
            target: self,
            action: #selector(handleExit)
        )

        let stack = NSStackView(views: [hint, resetBtn, exitBtn])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.orientation = .horizontal
        stack.alignment = .centerY
        stack.spacing = 6
        addSubview(stack)

        resetBtn.widthAnchor.constraint(equalToConstant: 54).isActive = true
        resetBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true
        exitBtn.widthAnchor.constraint(equalToConstant: 54).isActive = true
        exitBtn.heightAnchor.constraint(equalToConstant: 26).isActive = true

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 7),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -7),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    @objc private func handleReset() { onResetCamera?() }
    @objc private func handleExit() { onExit?() }
}

// MARK: - Clash Royale Battle Feel Overlays (Overtime Border, 10..1 Countdown, Flying Crowns, Red Wi-Fi)

@MainActor
final class OvertimeBorderView: NSView {
    private var active: Bool = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.borderWidth = 5.0
        layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.9).cgColor
        layer?.shadowColor = NSColor(hex: 0xF59E0B).cgColor
        layer?.shadowRadius = 14.0
        layer?.shadowOpacity = 0.85
        layer?.shadowOffset = .zero
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func setActive(_ nextActive: Bool) {
        guard nextActive != active else { return }
        active = nextActive
        if active {
            isHidden = false
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.35
            pulse.toValue = 0.96
            pulse.duration = 0.68
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            layer?.add(pulse, forKey: "overtimeGoldenPulse")
        } else {
            layer?.removeAnimation(forKey: "overtimeGoldenPulse")
            isHidden = true
        }
    }
}

@MainActor
final class FinalCountdownView: NSView {
    private let digitView = StrokedHeadlineView(frame: .zero)
    private var triggerSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true

        digitView.translatesAutoresizingMaskIntoConstraints = false
        digitView.fontSize = 86.0
        addSubview(digitView)

        NSLayoutConstraint.activate([
            digitView.centerXAnchor.constraint(equalTo: centerXAnchor),
            digitView.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -16),
            digitView.widthAnchor.constraint(equalToConstant: 180),
            digitView.heightAnchor.constraint(equalToConstant: 112)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func trigger(number: Int, isOvertime: Bool) {
        triggerSeq += 1
        let mySeq = triggerSeq
        digitView.text = "\(number)"

        // 4-Tier Escalating Heat Colors & Peak Bounce Scale (cr_multi_arenas.mp4 00:23-00:32 & 02:31-02:40)
        let peakScale: CGFloat
        if number >= 10 {
            digitView.fillColor = .white
            peakScale = 1.14
        } else if number >= 7 {
            digitView.fillColor = NSColor(hex: 0xFACC15)
            peakScale = 1.20
        } else if number >= 4 {
            digitView.fillColor = NSColor(hex: 0xFB923C)
            peakScale = 1.28
        } else {
            digitView.fillColor = NSColor(hex: 0xFF3B4E)
            peakScale = 1.36
        }
        if isOvertime && number <= 6 {
            digitView.fillColor = NSColor(hex: 0xFF3B4E)
        }
        isHidden = false
        layoutSubtreeIfNeeded()

        if let lblLayer = digitView.layer {
            lblLayer.removeAllAnimations()
            let b = digitView.bounds
            let scaleAnim = CAKeyframeAnimation(keyPath: "transform")
            scaleAnim.values = [
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.46, bounds: b)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: peakScale, bounds: b)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            scaleAnim.keyTimes = [0.0, 0.34, 1.0]
            scaleAnim.duration = 0.42
            scaleAnim.timingFunction = CAMediaTimingFunction(name: .easeOut)
            lblLayer.add(scaleAnim, forKey: "countdownScale")

            let fadeAnim = CAKeyframeAnimation(keyPath: "opacity")
            fadeAnim.values = [0.0, 1.0, 0.94, 0.0]
            fadeAnim.keyTimes = [0.0, 0.14, 0.74, 1.0]
            fadeAnim.duration = 0.92
            fadeAnim.fillMode = .forwards
            fadeAnim.isRemovedOnCompletion = false
            lblLayer.add(fadeAnim, forKey: "countdownFade")
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 930_000_000)
            guard let self, self.triggerSeq == mySeq else { return }
            self.isHidden = true
        }
    }

    func reset() {
        triggerSeq += 1
        digitView.layer?.removeAllAnimations()
        isHidden = true
    }
}

@MainActor
final class FlyingCrownOverlayView: NSView {
    private var activeLayers: [Int: CALayer] = [:]
    private var nextToken: Int = 0

    override var isFlipped: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func launch(
        from startPt: CGPoint,
        to endPt: CGPoint,
        isMine: Bool,
        onLanded: @escaping @MainActor () -> Void
    ) {
        guard let rootLayer = self.layer else {
            onLanded()
            return
        }

        nextToken += 1
        let token = nextToken

        let badge = CALayer()
        badge.bounds = CGRect(x: 0, y: 0, width: 44, height: 44)
        badge.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        badge.position = startPt
        badge.cornerRadius = 22.0
        badge.backgroundColor = NSColor(hex: isMine ? 0x1D4ED8 : 0xB91C1C, alpha: 0.92).cgColor
        badge.borderWidth = 2.0
        badge.borderColor = NSColor(hex: 0xFACC15, alpha: 0.95).cgColor
        badge.shadowColor = NSColor(hex: 0xFACC15).cgColor
        badge.shadowRadius = 10.0
        badge.shadowOpacity = 0.85
        badge.shadowOffset = .zero

        let textLayer = CATextLayer()
        textLayer.string = "👑"
        textLayer.fontSize = 24.0
        textLayer.alignmentMode = .center
        textLayer.contentsScale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0
        textLayer.frame = CGRect(x: 0, y: 6, width: 44, height: 32)
        badge.addSublayer(textLayer)

        rootLayer.addSublayer(badge)
        activeLayers[token] = badge

        let path = CGMutablePath()
        path.move(to: startPt)
        let midX = (startPt.x + endPt.x) * 0.5 + (isMine ? -48.0 : 48.0)
        let ctrlY = min(startPt.y, endPt.y) - 64.0
        path.addQuadCurve(to: endPt, control: CGPoint(x: midX, y: ctrlY))

        let posAnim = CAKeyframeAnimation(keyPath: "position")
        posAnim.path = path
        posAnim.calculationMode = .paced

        let scaleAnim = CAKeyframeAnimation(keyPath: "transform.scale")
        scaleAnim.values = [0.55, 1.35, 1.1, 0.72]
        scaleAnim.keyTimes = [0.0, 0.28, 0.68, 1.0]

        let rotAnim = CAKeyframeAnimation(keyPath: "transform.rotation.z")
        rotAnim.values = [-0.24, 0.16, 0.0]
        rotAnim.keyTimes = [0.0, 0.5, 1.0]

        let group = CAAnimationGroup()
        group.animations = [posAnim, scaleAnim, rotAnim]
        group.duration = 0.72
        group.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        group.fillMode = .forwards
        group.isRemovedOnCompletion = false
        badge.add(group, forKey: "flyCrown")

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 730_000_000)
            guard let self, let layer = self.activeLayers.removeValue(forKey: token) else { return }
            layer.removeFromSuperlayer()
            onLanded()
        }
    }

    func clearAll() {
        for layer in activeLayers.values {
            layer.removeAllAnimations()
            layer.removeFromSuperlayer()
        }
        activeLayers.removeAll()
    }
}

@MainActor
private final class WifiSlashIconView: NSView {
    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(dirtyRect)

        let w = bounds.width
        let h = bounds.height
        let center = CGPoint(x: w * 0.5, y: h * 0.24)
        let redColor = NSColor(hex: 0xEF4444).cgColor

        ctx.saveGState()
        ctx.setStrokeColor(redColor)
        ctx.setLineCap(.round)
        ctx.setLineWidth(3.2)

        // 3 concentric Wi-Fi arcs opening upward (AppKit non-flipped: +pi/2 is up)
        let radii: [CGFloat] = [w * 0.19, w * 0.31, w * 0.43]
        for r in radii {
            ctx.beginPath()
            ctx.addArc(
                center: center,
                radius: r,
                startAngle: CGFloat.pi * 0.25,
                endAngle: CGFloat.pi * 0.75,
                clockwise: false
            )
            ctx.strokePath()
        }

        // Base signal dot
        ctx.setFillColor(redColor)
        ctx.fillEllipse(in: CGRect(x: center.x - 3.2, y: center.y - 3.2, width: 6.4, height: 6.4))

        // Bold diagonal slash indicating connection lost
        ctx.setStrokeColor(NSColor(hex: 0x0B1120).cgColor)
        ctx.setLineWidth(6.0)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: w * 0.16, y: h * 0.16))
        ctx.addLine(to: CGPoint(x: w * 0.84, y: h * 0.84))
        ctx.strokePath()

        ctx.setStrokeColor(NSColor(hex: 0xFCA5A5).cgColor)
        ctx.setLineWidth(2.8)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: w * 0.16, y: h * 0.16))
        ctx.addLine(to: CGPoint(x: w * 0.84, y: h * 0.84))
        ctx.strokePath()

        ctx.restoreGState()
    }
}

@MainActor
final class DisconnectWifiView: NSView {
    private let card = NSView()
    private let wifiIcon = WifiSlashIconView(frame: .zero)
    private let statusLabel = NSTextField(labelWithString: "连接中断 · 正在重连...")

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true

        card.translatesAutoresizingMaskIntoConstraints = false
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.88).cgColor
        card.layer?.cornerRadius = 16.0
        card.layer?.borderWidth = 1.6
        card.layer?.borderColor = NSColor(hex: 0xEF4444, alpha: 0.82).cgColor
        addSubview(card)

        wifiIcon.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(wifiIcon)

        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.font = NSFont.systemFont(ofSize: 13.0, weight: .bold)
        statusLabel.textColor = NSColor(hex: 0xFECACA)
        statusLabel.alignment = .center
        card.addSubview(statusLabel)

        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: centerXAnchor),
            card.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -16),
            card.widthAnchor.constraint(greaterThanOrEqualToConstant: 210),

            wifiIcon.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            wifiIcon.centerXAnchor.constraint(equalTo: card.centerXAnchor),
            wifiIcon.widthAnchor.constraint(equalToConstant: 46),
            wifiIcon.heightAnchor.constraint(equalToConstant: 42),

            statusLabel.topAnchor.constraint(equalTo: wifiIcon.bottomAnchor, constant: 6),
            statusLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 18),
            statusLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -18),
            statusLabel.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func show(attempt: Int) {
        statusLabel.stringValue = attempt > 0
            ? "连接中断 · 重连中 (第 \(attempt) 次)"
            : "连接中断 · 正在重连..."
        if isHidden {
            isHidden = false
            let blink = CABasicAnimation(keyPath: "opacity")
            blink.fromValue = 0.35
            blink.toValue = 1.0
            blink.duration = 0.62
            blink.autoreverses = true
            blink.repeatCount = .infinity
            blink.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            wifiIcon.layer?.add(blink, forKey: "wifiRedFlash")
        }
    }

    func hide() {
        wifiIcon.layer?.removeAnimation(forKey: "wifiRedFlash")
        isHidden = true
    }
}

private extension NSLayoutConstraint {
    func withHudPriority(_ priority: NSLayoutConstraint.Priority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
