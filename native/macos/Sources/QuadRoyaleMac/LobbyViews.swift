import AppKit
import CoreGraphics
import Foundation
import QuartzCore

// MARK: - Shared AppKit Helpers & Clash Royale Custom Vector Components

@MainActor
final class FlippedContentView: NSView {
    override var isFlipped: Bool { true }
}

private func safeLobbyRoundedPath(rect: CGRect, radius: CGFloat) -> CGPath {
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

private func makeLobbyCenteredScaleTransform(scale: CGFloat, bounds: CGRect) -> CATransform3D {
    let cx = bounds.midX
    let cy = bounds.midY
    var t = CATransform3DMakeTranslation(cx, cy, 0.0)
    t = CATransform3DScale(t, scale, scale, 1.0)
    t = CATransform3DTranslate(t, -cx, -cy, 0.0)
    return t
}

@MainActor
private func animateLobbyPressScale(layer: CALayer?, bounds: CGRect, pressed: Bool) {
    guard let layer, bounds.width > 4.0, bounds.height > 4.0 else { return }
    let target = pressed ? makeLobbyCenteredScaleTransform(scale: 0.955, bounds: bounds) : CATransform3DIdentity
    let anim = CABasicAnimation(keyPath: "transform")
    anim.fromValue = NSValue(caTransform3D: layer.presentation()?.transform ?? layer.transform)
    anim.toValue = NSValue(caTransform3D: target)
    anim.duration = pressed ? 0.07 : 0.14
    anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
    layer.transform = target
    layer.add(anim, forKey: "tactilePressScale")
}

private func makeTeardropCGPath(in rect: CGRect, inset: CGFloat) -> CGPath {
    let w = max(2.0, rect.width - inset * 2.0)
    let h = max(2.0, rect.height - inset * 2.0)
    let cx = rect.midX
    let topY = rect.maxY - inset
    let botY = rect.minY + inset
    let r = min(w * 0.5, h * 0.34)
    let bellyY = botY + r

    let p = CGMutablePath()
    p.move(to: CGPoint(x: cx, y: topY))
    p.addCurve(
        to: CGPoint(x: cx - r, y: bellyY),
        control1: CGPoint(x: cx - r * 0.18, y: topY - h * 0.22),
        control2: CGPoint(x: cx - r, y: bellyY + r * 0.74)
    )
    // Non-flipped CG (Y-up): pi (left) -> 3*pi/2 (bottom) -> 2*pi (right) is counter-clockwise (clockwise: false)
    p.addArc(
        center: CGPoint(x: cx, y: bellyY),
        radius: r,
        startAngle: CGFloat.pi,
        endAngle: CGFloat.pi * 2.0,
        clockwise: false
    )
    p.addCurve(
        to: CGPoint(x: cx, y: topY),
        control1: CGPoint(x: cx + r, y: bellyY + r * 0.74),
        control2: CGPoint(x: cx + r * 0.18, y: topY - h * 0.22)
    )
    p.closeSubpath()
    return p
}

/// Glossy 3D purple elixir teardrop cost badge (matches lobby.png & stageA_battle_cr.png)
@MainActor
final class ElixirTeardropBadgeView: NSView {
    var costText: String = "" {
        didSet {
            if costText != oldValue {
                needsDisplay = true
            }
        }
    }
    var fontSize: CGFloat = 12.0 {
        didSet { needsDisplay = true }
    }
    var dimmed: Bool = false {
        didSet {
            if dimmed != oldValue {
                needsDisplay = true
            }
        }
    }

    init(costText: String = "", fontSize: CGFloat = 12.0) {
        self.costText = costText
        self.fontSize = fontSize
        super.init(frame: .zero)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 4.0, bounds.height > 4.0 else { return }

        let path = makeTeardropCGPath(in: bounds, inset: 1.5)
        let space = CGColorSpaceCreateDeviceRGB()

        ctx.saveGState()
        // Outer drop shadow
        ctx.setShadow(offset: CGSize(width: 0.0, height: -1.5), blur: 3.0, color: NSColor(white: 0.0, alpha: 0.55).cgColor)
        ctx.addPath(path)
        ctx.setFillColor(NSColor(hex: dimmed ? 0x374151 : 0x9333EA).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        // Glossy magenta-purple gradient fill
        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        let colors: CFArray
        if dimmed {
            colors = [
                NSColor(hex: 0x6B7280).cgColor,
                NSColor(hex: 0x4B5563).cgColor,
                NSColor(hex: 0x1F2937).cgColor
            ] as CFArray
        } else {
            colors = [
                NSColor(hex: 0xF79BFF).cgColor,
                NSColor(hex: 0xD946EF).cgColor,
                NSColor(hex: 0x7E22CE).cgColor
            ] as CFArray
        }
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: [0.0, 0.45, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: bounds.midX, y: bounds.maxY),
                end: CGPoint(x: bounds.midX, y: bounds.minY),
                options: []
            )
        }

        // Specular highlight arc on upper-left cheek
        let specPath = CGMutablePath()
        specPath.move(to: CGPoint(x: bounds.midX - bounds.width * 0.21, y: bounds.minY + bounds.height * 0.44))
        specPath.addQuadCurve(
            to: CGPoint(x: bounds.midX - bounds.width * 0.14, y: bounds.minY + bounds.height * 0.23),
            control: CGPoint(x: bounds.midX - bounds.width * 0.28, y: bounds.minY + bounds.height * 0.32)
        )
        ctx.setStrokeColor(NSColor(white: 1.0, alpha: dimmed ? 0.25 : 0.72).cgColor)
        ctx.setLineWidth(1.5)
        ctx.setLineCap(.round)
        ctx.addPath(specPath)
        ctx.strokePath()
        ctx.restoreGState()

        // Crisp dark plum outline
        ctx.saveGState()
        ctx.addPath(path)
        ctx.setStrokeColor(NSColor(hex: dimmed ? 0x111827 : 0x3B0764).cgColor)
        ctx.setLineWidth(1.6)
        ctx.setLineJoin(.round)
        ctx.strokePath()
        ctx.restoreGState()

        if !costText.isEmpty {
            let font = GameFont.display(size: fontSize, fallbackWeight: .heavy)
            let shadow = NSShadow()
            shadow.shadowColor = NSColor(white: 0.0, alpha: 0.85)
            shadow.shadowBlurRadius = 1.5
            shadow.shadowOffset = NSSize(width: 0.0, height: -1.0)
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: dimmed ? NSColor(hex: 0xCBD5E1) : NSColor.white,
                .shadow: shadow
            ]
            let attrStr = NSAttributedString(string: costText, attributes: attrs)
            let sz = attrStr.size()
            let drawPt = NSPoint(
                x: bounds.midX - sz.width * 0.5,
                y: bounds.minY + bounds.height * 0.37 - sz.height * 0.5
            )
            attrStr.draw(at: drawPt)
        }
    }
}

/// 3D glossy purple elixir orb for the Battle Bottom Bar (matches stageA_battle_cr.png)
@MainActor
final class GlossyElixirOrbView: NSView {
    var valueText: String = "5" {
        didSet {
            if valueText != oldValue {
                needsDisplay = true
            }
        }
    }
    var isInfinite: Bool = false {
        didSet {
            if isInfinite != oldValue {
                needsDisplay = true
            }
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

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 4.0, bounds.height > 4.0 else { return }

        let inset: CGFloat = 2.0
        let circleRect = bounds.insetBy(dx: inset, dy: inset)
        let center = CGPoint(x: circleRect.midX, y: circleRect.midY)
        let radius = min(circleRect.width, circleRect.height) * 0.5
        let space = CGColorSpaceCreateDeviceRGB()

        // Soft purple/gold outer glow
        ctx.saveGState()
        ctx.setShadow(
            offset: .zero,
            blur: 6.0,
            color: NSColor(hex: isInfinite ? 0xF59E0B : 0xD946EF, alpha: 0.62).cgColor
        )
        ctx.setFillColor(NSColor(hex: isInfinite ? 0xD97706 : 0xA21CAF).cgColor)
        ctx.fillEllipse(in: circleRect)
        ctx.restoreGState()

        // 3D sphere radial gradient
        ctx.saveGState()
        ctx.addEllipse(in: circleRect)
        ctx.clip()
        let colors: CFArray = isInfinite
            ? [NSColor(hex: 0xFEF08A).cgColor, NSColor(hex: 0xF59E0B).cgColor, NSColor(hex: 0xB45309).cgColor] as CFArray
            : [NSColor(hex: 0xF9C6FF).cgColor, NSColor(hex: 0xC026D3).cgColor, NSColor(hex: 0x6B21A8).cgColor] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: [0.0, 0.52, 1.0]) {
            ctx.drawRadialGradient(
                grad,
                startCenter: CGPoint(x: center.x - radius * 0.30, y: center.y + radius * 0.32),
                startRadius: radius * 0.05,
                endCenter: center,
                endRadius: radius * 1.05,
                options: [.drawsAfterEndLocation]
            )
        }
        // Glossy top-left oval highlight
        ctx.setFillColor(NSColor(white: 1.0, alpha: 0.42).cgColor)
        ctx.fillEllipse(in: CGRect(
            x: circleRect.minX + circleRect.width * 0.18,
            y: circleRect.minY + circleRect.height * 0.62,
            width: circleRect.width * 0.36,
            height: circleRect.height * 0.22
        ))
        ctx.restoreGState()

        // Crisp bright rim stroke
        ctx.saveGState()
        ctx.setStrokeColor(NSColor(hex: isInfinite ? 0xFEF3C7 : 0xF5D0FE, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.5)
        ctx.strokeEllipse(in: circleRect)
        ctx.restoreGState()

        let font = GameFont.display(size: isInfinite ? 19.0 : 16.5, fallbackWeight: .heavy)
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(white: 0.0, alpha: 0.72)
        shadow.shadowBlurRadius = 2.0
        shadow.shadowOffset = NSSize(width: 0.0, height: -1.0)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: NSColor.white,
            .shadow: shadow
        ]
        let attrStr = NSAttributedString(string: valueText, attributes: attrs)
        let sz = attrStr.size()
        attrStr.draw(at: NSPoint(x: center.x - sz.width * 0.5, y: center.y - sz.height * 0.5))
    }
}

/// Beveled 3D gold-orange Clash Royale hero CTA button ("⚔️ 开始对战  人机 · 普通")
@MainActor
final class GoldenBattleCTAButton: NSView {
    var onTap: (() -> Void)?

    private var tagText: String = "人机 · 普通"
    private var isHovered: Bool = false
    private var isPressed: Bool = false
    private var trackingRef: NSTrackingArea?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.shadowColor = NSColor(hex: 0xF59E0B).cgColor
        layer?.shadowOpacity = 0.42
        layer?.shadowRadius = 11.0
        layer?.shadowOffset = CGSize(width: 0.0, height: -3.0)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setTagText(_ text: String) {
        guard tagText != text else { return }
        tagText = text
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        if isPressed {
            isPressed = false
            animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        }
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        isPressed = true
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: true)
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let inside = bounds.contains(local)
        isPressed = false
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        needsDisplay = true
        if inside {
            onTap?()
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 12.0, bounds.height > 12.0 else { return }

        let corner: CGFloat = 14.0
        let lipH: CGFloat = isPressed ? 2.0 : 5.0
        let pressShift: CGFloat = isPressed ? 2.5 : 0.0
        let space = CGColorSpaceCreateDeviceRGB()

        // 1. Thick 3D dark-amber beveled bottom base (#92400E -> #B45309)
        let baseRect = CGRect(x: 0.0, y: 0.0, width: bounds.width, height: bounds.height - pressShift)
        let basePath = safeLobbyRoundedPath(rect: baseRect, radius: corner)
        ctx.saveGState()
        ctx.addPath(basePath)
        ctx.setFillColor(NSColor(hex: 0x9A4204).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        // 2. Main vibrant gold-orange top face
        let faceRect = CGRect(
            x: 0.0,
            y: lipH,
            width: bounds.width,
            height: max(8.0, bounds.height - lipH - pressShift)
        )
        let facePath = safeLobbyRoundedPath(rect: faceRect, radius: corner)
        ctx.saveGState()
        ctx.addPath(facePath)
        ctx.clip()

        let faceColors: CFArray = isHovered
            ? [NSColor(hex: 0xFFF275).cgColor, NSColor(hex: 0xFFC524).cgColor, NSColor(hex: 0xF59E0B).cgColor] as CFArray
            : [NSColor(hex: 0xFFE359).cgColor, NSColor(hex: 0xFFB016).cgColor, NSColor(hex: 0xE67E00).cgColor] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: faceColors, locations: [0.0, 0.52, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: faceRect.maxY),
                end: CGPoint(x: 0.0, y: faceRect.minY),
                options: []
            )
        }

        // 3. Curved glossy top sheen matching Clash Royale CTA
        let sheenRect = CGRect(
            x: 3.0,
            y: faceRect.minY + faceRect.height * 0.54,
            width: max(4.0, faceRect.width - 6.0),
            height: faceRect.height * 0.42
        )
        let sheenPath = safeLobbyRoundedPath(rect: sheenRect, radius: corner - 3.0)
        ctx.addPath(sheenPath)
        ctx.setFillColor(NSColor(white: 1.0, alpha: 0.28).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        // 4. Crisp luminous top rim border
        ctx.saveGState()
        ctx.addPath(facePath)
        ctx.setStrokeColor(NSColor(hex: 0xFEF3C7, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.2)
        ctx.strokePath()
        ctx.restoreGState()

        // 5. Centered content: "⚔️" + "开始对战" (ZCOOL KuaiLe) + warm tag pill ("人机 · 普通")
        let titleShadow = NSShadow()
        titleShadow.shadowColor = NSColor(hex: 0x5C2400, alpha: 0.88)
        titleShadow.shadowBlurRadius = 2.0
        titleShadow.shadowOffset = NSSize(width: 0.0, height: -1.5)

        let titleFont = GameFont.display(size: 20.5, fallbackWeight: .black)
        let titleAttr = NSAttributedString(
            string: "⚔️ 开始对战",
            attributes: [
                .font: titleFont,
                .foregroundColor: NSColor.white,
                .strokeColor: NSColor(hex: 0x6B2D00),
                .strokeWidth: NSNumber(value: -2.2),
                .shadow: titleShadow
            ]
        )
        let titleSz = titleAttr.size()

        let tagFont = NSFont.systemFont(ofSize: 10.5, weight: .bold)
        let tagAttr = NSAttributedString(
            string: tagText,
            attributes: [
                .font: tagFont,
                .foregroundColor: NSColor(hex: 0xFFFBEB)
            ]
        )
        let tagSz = tagAttr.size()
        let pillW = tagSz.width + 14.0
        let pillH: CGFloat = 20.0
        let gap: CGFloat = 10.0

        let totalW = titleSz.width + gap + pillW
        let startX = (faceRect.width - totalW) * 0.5
        let cy = faceRect.midY

        titleAttr.draw(at: NSPoint(x: startX, y: cy - titleSz.height * 0.5))

        let pillRect = CGRect(x: startX + titleSz.width + gap, y: cy - pillH * 0.5, width: pillW, height: pillH)
        let pillPath = safeLobbyRoundedPath(rect: pillRect, radius: pillH * 0.5)
        ctx.saveGState()
        ctx.addPath(pillPath)
        ctx.setFillColor(NSColor(hex: 0x92400E, alpha: 0.48).cgColor)
        ctx.fillPath()
        ctx.addPath(pillPath)
        ctx.setStrokeColor(NSColor(hex: 0xFEF3C7, alpha: 0.35).cgColor)
        ctx.setLineWidth(0.9)
        ctx.strokePath()
        ctx.restoreGState()

        tagAttr.draw(at: NSPoint(x: pillRect.midX - tagSz.width * 0.5, y: pillRect.midY - tagSz.height * 0.5))
    }
}

/// Arena Hero Banner featuring public/art/arena-campus.png + floating Audio/Replay pills (matches lobby.png)
@MainActor
final class ArenaHeroBannerView: NSView {
    var onToggleMute: (() -> Void)?
    var onReplayIntro: (() -> Void)?

    private var heroImage: NSImage?
    private let mutePill: StyledActionButton
    private let replayPill: StyledActionButton
    private let kickerLabel = NSTextField(labelWithString: "一阶竞技场")
    private let titleLabel = NSTextField(labelWithString: "摩登都市校园")
    private let subtitleLabel = NSTextField(labelWithString: "3 分钟快节奏实时推塔 · 8 张精选出战卡")

    init(heroImage: NSImage?, muted: Bool) {
        self.heroImage = heroImage
        self.mutePill = StyledActionButton(
            title: muted ? "🔇 静音" : "🔊 音乐",
            bgColor: NSColor(hex: 0x0B1325, alpha: 0.78),
            borderColor: NSColor(white: 1.0, alpha: 0.24),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 12.0
        )
        self.replayPill = StyledActionButton(
            title: "▷ 重播开机",
            bgColor: NSColor(hex: 0x0B1325, alpha: 0.78),
            borderColor: NSColor(white: 1.0, alpha: 0.24),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 12.0
        )
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 16.0
        layer?.masksToBounds = true
        layer?.borderWidth = 1.2
        layer?.borderColor = NSColor(hex: 0x93C5FD, alpha: 0.28).cgColor
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setMuted(_ muted: Bool) {
        mutePill.setButtonTitle(muted ? "🔇 静音" : "🔊 音乐")
    }

    private func setupViews() {
        mutePill.translatesAutoresizingMaskIntoConstraints = false
        mutePill.target = self
        mutePill.action = #selector(handleMute)
        addSubview(mutePill)

        replayPill.translatesAutoresizingMaskIntoConstraints = false
        replayPill.target = self
        replayPill.action = #selector(handleReplay)
        addSubview(replayPill)

        let kickerBox = NSView()
        kickerBox.translatesAutoresizingMaskIntoConstraints = false
        kickerBox.wantsLayer = true
        kickerBox.layer?.backgroundColor = NSColor(hex: 0xFACC15).cgColor
        kickerBox.layer?.cornerRadius = 9.0
        kickerBox.layer?.borderWidth = 1.0
        kickerBox.layer?.borderColor = NSColor(hex: 0xFEF08A, alpha: 0.9).cgColor
        addSubview(kickerBox)

        kickerLabel.translatesAutoresizingMaskIntoConstraints = false
        kickerLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .heavy)
        kickerLabel.textColor = NSColor(hex: 0x3B1D00)
        kickerBox.addSubview(kickerLabel)

        let titleShadow = NSShadow()
        titleShadow.shadowColor = NSColor(white: 0.0, alpha: 0.85)
        titleShadow.shadowBlurRadius = 6.0
        titleShadow.shadowOffset = NSSize(width: 0.0, height: -2.0)

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = GameFont.display(size: 27.0, fallbackWeight: .black)
        titleLabel.textColor = .white
        titleLabel.shadow = titleShadow
        addSubview(titleLabel)

        let subShadow = NSShadow()
        subShadow.shadowColor = NSColor(white: 0.0, alpha: 0.85)
        subShadow.shadowBlurRadius = 4.0
        subShadow.shadowOffset = NSSize(width: 0.0, height: -1.0)

        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false
        subtitleLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .semibold)
        subtitleLabel.textColor = NSColor(hex: 0xE2E8F0, alpha: 0.92)
        subtitleLabel.lineBreakMode = .byTruncatingTail
        subtitleLabel.shadow = subShadow
        subtitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        addSubview(subtitleLabel)

        NSLayoutConstraint.activate([
            replayPill.topAnchor.constraint(equalTo: topAnchor, constant: 10),
            replayPill.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            replayPill.widthAnchor.constraint(equalToConstant: 82),
            replayPill.heightAnchor.constraint(equalToConstant: 25),

            mutePill.centerYAnchor.constraint(equalTo: replayPill.centerYAnchor),
            mutePill.trailingAnchor.constraint(equalTo: replayPill.leadingAnchor, constant: -6),
            mutePill.widthAnchor.constraint(equalToConstant: 64),
            mutePill.heightAnchor.constraint(equalToConstant: 25),

            subtitleLabel.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -11),
            subtitleLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            subtitleLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),

            titleLabel.bottomAnchor.constraint(equalTo: subtitleLabel.topAnchor, constant: -3),
            titleLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -14),

            kickerBox.bottomAnchor.constraint(equalTo: titleLabel.topAnchor, constant: -5),
            kickerBox.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            kickerBox.heightAnchor.constraint(equalToConstant: 20),

            kickerLabel.leadingAnchor.constraint(equalTo: kickerBox.leadingAnchor, constant: 10),
            kickerLabel.trailingAnchor.constraint(equalTo: kickerBox.trailingAnchor, constant: -10),
            kickerLabel.centerYAnchor.constraint(equalTo: kickerBox.centerYAnchor)
        ])
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 2.0, bounds.height > 2.0 else { return }

        let space = CGColorSpaceCreateDeviceRGB()

        // Fallback night campus gradient behind arena art
        let fallbackColors = [
            NSColor(hex: 0x3B82C4).cgColor,
            NSColor(hex: 0x1E3A5F).cgColor,
            NSColor(hex: 0x0F172A).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: fallbackColors, locations: [0.0, 0.55, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: bounds.maxY),
                end: CGPoint(x: 0.0, y: bounds.minY),
                options: []
            )
        }

        // Aspect-fill arena-campus.png
        if let img = heroImage, img.size.width > 1.0, img.size.height > 1.0 {
            let scale = max(bounds.width / img.size.width, bounds.height / img.size.height)
            let drawW = img.size.width * scale
            let drawH = img.size.height * scale
            let drawRect = NSRect(
                x: (bounds.width - drawW) * 0.5,
                y: (bounds.height - drawH) * 0.5,
                width: drawW,
                height: drawH
            )
            img.draw(in: drawRect, from: .zero, operation: .sourceOver, fraction: 1.0)
        }

        // Bottom dark scrim for crisp title legibility (non-flipped CG: y=0 is bottom, y=maxY is top)
        let scrimColors = [
            NSColor(hex: 0x0A1020, alpha: 0.90).cgColor,
            NSColor(hex: 0x0E162B, alpha: 0.58).cgColor,
            NSColor(hex: 0x0E162B, alpha: 0.14).cgColor,
            NSColor(hex: 0x0E162B, alpha: 0.06).cgColor
        ] as CFArray
        if let scrim = CGGradient(colorsSpace: space, colors: scrimColors, locations: [0.0, 0.42, 0.72, 1.0]) {
            ctx.drawLinearGradient(
                scrim,
                start: CGPoint(x: 0.0, y: 0.0),
                end: CGPoint(x: 0.0, y: bounds.maxY),
                options: []
            )
        }
    }

    @objc private func handleMute() { onToggleMute?() }
    @objc private func handleReplay() { onReplayIntro?() }
}

/// Icon-over-label Clash Royale bottom navigation tab button with glossy 3D royal-blue active capsule
@MainActor
final class LobbyNavTabButton: NSView {
    var onTap: (() -> Void)?

    private let iconText: String
    private var titleText: String
    private var isSelected: Bool = false
    private var isHovered: Bool = false
    private var isPressed: Bool = false
    private var trackingRef: NSTrackingArea?

    init(icon: String, title: String) {
        self.iconText = icon
        self.titleText = title
        super.init(frame: .zero)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setSelected(_ selected: Bool) {
        guard isSelected != selected else { return }
        isSelected = selected
        needsDisplay = true
    }

    func setTitle(_ title: String) {
        guard titleText != title else { return }
        titleText = title
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        if isPressed {
            isPressed = false
            animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        }
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        isPressed = true
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: true)
    }

    override func mouseUp(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let inside = bounds.contains(local)
        if isPressed {
            isPressed = false
            animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        }
        if inside {
            onTap?()
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext,
              bounds.width > 8.0, bounds.height > 8.0 else { return }

        let corner: CGFloat = 13.0
        let space = CGColorSpaceCreateDeviceRGB()

        if isSelected {
            // 3D royal blue glossy capsule matching lobby.png
            let pillRect = bounds.insetBy(dx: 1.0, dy: 1.0)
            let basePath = safeLobbyRoundedPath(rect: pillRect, radius: corner)
            ctx.saveGState()
            ctx.addPath(basePath)
            ctx.setFillColor(NSColor(hex: 0x1D4ED8).cgColor)
            ctx.fillPath()
            ctx.restoreGState()

            let faceRect = CGRect(x: pillRect.minX, y: pillRect.minY + 2.5, width: pillRect.width, height: max(4.0, pillRect.height - 2.5))
            let facePath = safeLobbyRoundedPath(rect: faceRect, radius: corner)
            ctx.saveGState()
            ctx.addPath(facePath)
            ctx.clip()
            let colors = [
                NSColor(hex: 0x6AA3FF).cgColor,
                NSColor(hex: 0x3B7CFF).cgColor,
                NSColor(hex: 0x255CE6).cgColor
            ] as CFArray
            if let grad = CGGradient(colorsSpace: space, colors: colors, locations: [0.0, 0.45, 1.0]) {
                ctx.drawLinearGradient(
                    grad,
                    start: CGPoint(x: 0.0, y: faceRect.maxY),
                    end: CGPoint(x: 0.0, y: faceRect.minY),
                    options: []
                )
            }
            // Subtle top highlight
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.24).cgColor)
            ctx.fill(CGRect(x: faceRect.minX + 6.0, y: faceRect.maxY - 2.0, width: max(2.0, faceRect.width - 12.0), height: 1.5))
            ctx.restoreGState()

            ctx.saveGState()
            ctx.addPath(facePath)
            ctx.setStrokeColor(NSColor(hex: 0xBFDBFE, alpha: 0.65).cgColor)
            ctx.setLineWidth(1.0)
            ctx.strokePath()
            ctx.restoreGState()
        } else if isHovered {
            let hoverRect = bounds.insetBy(dx: 2.0, dy: 2.0)
            let hoverPath = safeLobbyRoundedPath(rect: hoverRect, radius: corner)
            ctx.saveGState()
            ctx.addPath(hoverPath)
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.06).cgColor)
            ctx.fillPath()
            ctx.restoreGState()
        }

        // Icon on TOP, Label on BOTTOM (non-flipped CG: higher Y is top)
        let icoAttr = NSAttributedString(
            string: iconText,
            attributes: [.font: NSFont.systemFont(ofSize: isSelected ? 17.5 : 16.0)]
        )
        let icoSz = icoAttr.size()
        icoAttr.draw(at: NSPoint(x: bounds.midX - icoSz.width * 0.5, y: bounds.midY - 1.0))

        let txtAttr = NSAttributedString(
            string: titleText,
            attributes: [
                .font: NSFont.systemFont(ofSize: 10.5, weight: isSelected ? .heavy : .semibold),
                .foregroundColor: isSelected ? NSColor.white : NSColor(hex: 0x94A3B8)
            ]
        )
        let txtSz = txtAttr.size()
        txtAttr.draw(at: NSPoint(x: bounds.midX - txtSz.width * 0.5, y: bounds.minY + 6.0))
    }
}

/// Clickable dark Clash Royale mode card for Left "联机快速匹配"
@MainActor
private final class ClickableModeCardView: NSView {
    var onTap: (() -> Void)?
    private var isHovered: Bool = false
    private var isPressed: Bool = false
    private var trackingRef: NSTrackingArea?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = 13.0
        layer?.borderWidth = 1.1
        applyPalette()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func applyPalette() {
        layer?.backgroundColor = NSColor(hex: isHovered ? 0x1D2B4C : 0x16213B, alpha: 0.96).cgColor
        layer?.borderColor = NSColor(hex: 0x60A5FA, alpha: isHovered ? 0.55 : 0.28).cgColor
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingRef { removeTrackingArea(existing) }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        applyPalette()
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        if isPressed {
            isPressed = false
            animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        }
        applyPalette()
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        isPressed = true
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: true)
    }

    override func mouseUp(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let inside = bounds.contains(local)
        if isPressed {
            isPressed = false
            animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
        }
        if inside {
            onTap?()
        }
    }
}

/// Clickable status pill in Lobby header (tapping opens Settings modal for server address)
@MainActor
private final class ClickablePillView: NSView {
    var onTap: (() -> Void)?

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        onTap?()
    }
}

@MainActor
final class StyledActionButton: NSButton {
    private var normalBg: NSColor
    private var hoverBg: NSColor
    private var textColor: NSColor
    private var borderCol: NSColor
    private var trackingRef: NSTrackingArea?
    private var isHovered: Bool = false
    var onAction: (() -> Void)? {
        didSet {
            if onAction != nil && target == nil && action == nil {
                target = self
                action = #selector(handleClosureAction)
            }
        }
    }

    init(
        title: String,
        bgColor: NSColor,
        hoverColor: NSColor? = nil,
        textColor: NSColor = .white,
        borderColor: NSColor = NSColor(white: 1.0, alpha: 0.16),
        fontSize: CGFloat = 13.5,
        weight: NSFont.Weight = .semibold,
        cornerRadius: CGFloat = 10.0,
        target: AnyObject? = nil,
        action: Selector? = nil
    ) {
        self.normalBg = bgColor
        self.hoverBg = hoverColor ?? bgColor.blended(withFraction: 0.16, of: .white) ?? bgColor
        self.textColor = textColor
        self.borderCol = borderColor
        super.init(frame: .zero)
        self.isBordered = false
        self.wantsLayer = true
        self.layer?.cornerRadius = cornerRadius
        self.layer?.borderWidth = 1.0
        self.font = NSFont.systemFont(ofSize: fontSize, weight: weight)
        self.target = target
        self.action = action
        self.setButtonTitle(title)
        applyVisualStyle()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setButtonTitle(_ title: String) {
        self.title = title
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
            .font: self.font ?? NSFont.systemFont(ofSize: 13.5, weight: .semibold),
            .foregroundColor: textColor,
            .paragraphStyle: para
        ]
        self.attributedTitle = NSAttributedString(string: title, attributes: attrs)
    }

    func updatePalette(bgColor: NSColor, textColor: NSColor? = nil, borderColor: NSColor? = nil) {
        self.normalBg = bgColor
        self.hoverBg = bgColor.blended(withFraction: 0.16, of: .white) ?? bgColor
        if let tc = textColor {
            self.textColor = tc
            setButtonTitle(self.title)
        }
        if let bc = borderColor {
            self.borderCol = bc
        }
        applyVisualStyle()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        applyVisualStyle()
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        applyVisualStyle()
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: true)
        super.mouseDown(with: event)
        animateLobbyPressScale(layer: layer, bounds: bounds, pressed: false)
    }

    private func applyVisualStyle() {
        layer?.backgroundColor = (isHovered ? hoverBg : normalBg).cgColor
        layer?.borderColor = borderCol.cgColor
    }

    @objc private func handleClosureAction() {
        onAction?()
    }
}

// MARK: - Interactive Clash Royale Deck Card Tile (PNG Art + Purple Teardrop Cost + Dark Name Banner)

@MainActor
final class DeckTileView: NSView {
    let cardId: CardId
    var onTap: ((CardId) -> Void)?

    private let imageView = NSImageView()
    private let costDrop: ElixirTeardropBadgeView
    private let checkBadge = NSTextField(labelWithString: "✓")
    private let nameBanner = NSView()
    private let nameLabel = NSTextField(labelWithString: "")
    private let showCheckBadge: Bool

    init(
        card: CardDef,
        image: NSImage,
        selected: Bool,
        inspected: Bool,
        compact: Bool = true,
        showCheckBadge: Bool = false
    ) {
        self.cardId = card.id
        self.showCheckBadge = showCheckBadge
        self.costDrop = ElixirTeardropBadgeView(costText: "\(card.cost)", fontSize: compact ? 11.5 : 12.5)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = compact ? 10.0 : 12.0
        layer?.masksToBounds = true
        setupViews(card: card, image: image, compact: compact)
        updateState(card: card, selected: selected, inspected: inspected)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews(card: CardDef, image: NSImage, compact: Bool) {
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.image = image
        imageView.imageScaling = .scaleProportionallyUpOrDown
        imageView.wantsLayer = true
        imageView.layer?.cornerRadius = compact ? 7.0 : 8.0
        imageView.layer?.masksToBounds = true
        addSubview(imageView)

        nameBanner.translatesAutoresizingMaskIntoConstraints = false
        nameBanner.wantsLayer = true
        nameBanner.layer?.backgroundColor = NSColor(hex: 0x0B1020, alpha: 0.94).cgColor
        addSubview(nameBanner)

        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.stringValue = card.name
        nameLabel.font = NSFont.systemFont(ofSize: compact ? 10.5 : 11.5, weight: .bold)
        nameLabel.textColor = .white
        nameLabel.alignment = .center
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        nameBanner.addSubview(nameLabel)

        costDrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(costDrop)

        checkBadge.translatesAutoresizingMaskIntoConstraints = false
        checkBadge.font = NSFont.systemFont(ofSize: 9.5, weight: .heavy)
        checkBadge.textColor = .white
        checkBadge.alignment = .center
        checkBadge.wantsLayer = true
        checkBadge.layer?.backgroundColor = NSColor(hex: 0x16A34A).cgColor
        checkBadge.layer?.cornerRadius = 8.0
        checkBadge.isHidden = true
        addSubview(checkBadge)

        let bannerH: CGFloat = compact ? 20.0 : 22.0
        let dropW: CGFloat = compact ? 20.0 : 22.0
        let dropH: CGFloat = compact ? 24.0 : 26.0

        NSLayoutConstraint.activate([
            nameBanner.leadingAnchor.constraint(equalTo: leadingAnchor),
            nameBanner.trailingAnchor.constraint(equalTo: trailingAnchor),
            nameBanner.bottomAnchor.constraint(equalTo: bottomAnchor),
            nameBanner.heightAnchor.constraint(equalToConstant: bannerH),

            nameLabel.leadingAnchor.constraint(equalTo: nameBanner.leadingAnchor, constant: 3),
            nameLabel.trailingAnchor.constraint(equalTo: nameBanner.trailingAnchor, constant: -3),
            nameLabel.centerYAnchor.constraint(equalTo: nameBanner.centerYAnchor),

            imageView.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            imageView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            imageView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -2),
            imageView.bottomAnchor.constraint(equalTo: nameBanner.topAnchor, constant: -1),

            costDrop.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            costDrop.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            costDrop.widthAnchor.constraint(equalToConstant: dropW),
            costDrop.heightAnchor.constraint(equalToConstant: dropH),

            checkBadge.topAnchor.constraint(equalTo: topAnchor, constant: 3),
            checkBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -3),
            checkBadge.widthAnchor.constraint(equalToConstant: 16),
            checkBadge.heightAnchor.constraint(equalToConstant: 16)
        ])
    }

    func updateState(card: CardDef, selected: Bool, inspected: Bool) {
        checkBadge.isHidden = !(showCheckBadge && selected)
        costDrop.dimmed = !selected
        if inspected {
            layer?.borderWidth = 2.2
            layer?.borderColor = NSColor(hex: 0x38BDF8).cgColor
        } else if selected {
            layer?.borderWidth = 1.8
            layer?.borderColor = NSColor(hex: card.rarity.accentHex, alpha: 0.92).cgColor
        } else {
            layer?.borderWidth = 1.0
            layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
        }
        layer?.backgroundColor = selected
            ? NSColor(hex: 0x16223C, alpha: 0.96).cgColor
            : NSColor(hex: 0x0F172A, alpha: 0.72).cgColor
        alphaValue = selected ? 1.0 : 0.72
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        onTap?(cardId)
    }
}

// MARK: - Lobby Overlay Delegate & Clash Royale 1:1 Portrait Lobby View

@MainActor
protocol LobbyOverlayDelegate: AnyObject {
    func lobbyDidRequestReconnect(serverAddress: String)
    func lobbyDidRequestStartBot()
    func lobbyDidRequestQuickMatch()
    func lobbyDidRequestCreateRoom()
    func lobbyDidRequestJoinRoom(code: String)
    func lobbyDidToggleInfiniteElixir()
    func lobbyDidSelectBotDifficulty(_ difficulty: BotDifficulty)
    func lobbyDidToggleMute()
    func lobbyDidToggleSandboxPreview()
    func lobbyDidChangeDeck(_ deck: [CardId])
    func lobbyDidRequestRefreshReplays()
    func lobbyDidRequestWatchReplay(_ summary: ReplaySummary)
    func lobbyDidRequestReplayIntro()
    func lobbyDidRequestOpenGraphicsSettings()
    func lobbyDidEmitToast(_ message: String)
}

@MainActor
final class LobbyOverlayView: NSView, NSTextFieldDelegate {
    weak var delegate: LobbyOverlayDelegate?

    private let assets: AssetRepository
    private var deck: [CardId]
    private var inspectedCard: CardId = .wildDog
    private var botDifficulty: BotDifficulty = .normal
    private var playerRecord: PlayerRecord
    private var activeTabIndex: Int = 0

    private let cardContainer = NSView()

    // Clash Royale Top Bar (aligned 1:1 with lobby.png)
    private let levelBadgeLabel = NSTextField(labelWithString: "Lv.1")
    private let statusDot = NSView()
    private let statusTextLabel = NSTextField(labelWithString: "离线")
    private let trophyCountLabel = NSTextField(labelWithString: "0")
    private let gearButton: StyledActionButton

    // Bottom Floating 4-Tab Bar (Icon-Over-Label glossy capsule matching lobby.png)
    private let tabBattleBtn = LobbyNavTabButton(icon: "⚔️", title: "对战")
    private let tabDeckBtn = LobbyNavTabButton(icon: "🃏", title: "卡组")
    private let tabEncyBtn = LobbyNavTabButton(icon: "📖", title: "图鉴")
    private let tabReplaysBtn = LobbyNavTabButton(icon: "🎬", title: "战报")

    // Panes
    private let battlePane = NSView()
    private let deckPane = NSView()
    private let encyPane = NSView()
    private let replaysPane = NSView()

    // Battle Pane subviews
    private let heroBanner: ArenaHeroBannerView
    private let battleCTA = GoldenBattleCTAButton(frame: .zero)
    private let diffEasyBtn: StyledActionButton
    private let diffNormalBtn: StyledActionButton
    private let diffHardBtn: StyledActionButton
    private let roomCodeField = NSTextField()
    private let battleDeckAvgLabel = NSTextField(labelWithString: "均费 3.8")
    private let battleDeckGrid = NSStackView()

    // Deck Pane subviews (Portrait: 4x2 active deck + 4-col all-10 pool + bottom inspector)
    private let deckHeaderLabel = NSTextField(labelWithString: "已选 8/8 · 均费 3.8")
    private let deckActiveGrid = NSStackView()
    private let deckPoolGrid = NSStackView()
    private var deckTileViews: [CardId: DeckTileView] = [:]
    private let inspImageView = NSImageView()
    private let inspTitleLabel = NSTextField(labelWithString: "")
    private let inspSpecsLabel = NSTextField(wrappingLabelWithString: "")
    private let inspSummaryLabel = NSTextField(wrappingLabelWithString: "")
    private let inspTipLabel = NSTextField(wrappingLabelWithString: "")

    // Replays Pane subviews
    private let replaysRecordLabel = NSTextField(wrappingLabelWithString: "")
    private let replaysStatusLabel = NSTextField(wrappingLabelWithString: "等待拉取服务端战报...")
    private let refreshReplaysBtn: StyledActionButton
    private let replaysListStack = NSStackView()

    private static let trophyFormatter: NumberFormatter = {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.groupingSeparator = ","
        return f
    }()

    init(
        assets: AssetRepository,
        initialServer: String,
        initialDeck: [CardId],
        initialInfinite: Bool,
        initialDifficulty: BotDifficulty,
        initialMuted: Bool,
        initialGraphics: GraphicsQualitySettings,
        initialPlayerRecord: PlayerRecord
    ) {
        self.assets = assets
        self.deck = initialDeck
        self.botDifficulty = initialDifficulty
        self.playerRecord = initialPlayerRecord

        self.gearButton = StyledActionButton(
            title: "⚙",
            bgColor: NSColor(hex: 0x1A2542),
            borderColor: NSColor(white: 1.0, alpha: 0.18),
            fontSize: 16.5,
            weight: .bold,
            cornerRadius: 17.0
        )
        self.heroBanner = ArenaHeroBannerView(heroImage: assets.arenaCampusImage(), muted: initialMuted)

        self.diffEasyBtn = StyledActionButton(title: "简单", bgColor: NSColor(hex: 0x1E293B), fontSize: 11.0, cornerRadius: 7.0)
        self.diffNormalBtn = StyledActionButton(title: "普通", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.0, cornerRadius: 7.0)
        self.diffHardBtn = StyledActionButton(title: "困难", bgColor: NSColor(hex: 0x1E293B), fontSize: 11.0, cornerRadius: 7.0)
        self.refreshReplaysBtn = StyledActionButton(title: "🔄 刷新", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 8.0)

        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x090E1D, alpha: 0.90).cgColor

        gearButton.toolTip = "设置、服务器联机与画质"
        setupHierarchy()
        wireActions()
        updateDifficultyButtons()
        updatePlayerRecord(initialPlayerRecord)
        applyGlassBlur(initialGraphics.glassBlur)
        rebuildBattleDeckStrip()
        rebuildDeckBuilder()
        buildEncyclopediaPane()
        setupReplaysPane()
        switchTab(0)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Public State Updates

    func setConnectionState(connected: Bool, reconnecting: Bool) {
        if connected {
            statusDot.layer?.backgroundColor = NSColor(hex: 0x22C55E).cgColor
            statusTextLabel.stringValue = "在线"
            statusTextLabel.textColor = NSColor(hex: 0x86EFAC)
        } else if reconnecting {
            statusDot.layer?.backgroundColor = NSColor(hex: 0xF59E0B).cgColor
            statusTextLabel.stringValue = "重连中"
            statusTextLabel.textColor = NSColor(hex: 0xFDE68A)
        } else {
            statusDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
            statusTextLabel.stringValue = "离线"
            statusTextLabel.textColor = NSColor(hex: 0xFCA5A5)
        }
    }

    func updateServerInfo(_ info: ServerInfoResponse?) {
        // Server info details live cleanly inside the unified ⚙ Settings modal
        _ = info
    }

    func setInfiniteElixir(_ enabled: Bool) {
        _ = enabled
    }

    func setBotDifficulty(_ difficulty: BotDifficulty) {
        self.botDifficulty = difficulty
        updateDifficultyButtons()
    }

    func setMuted(_ muted: Bool) {
        heroBanner.setMuted(muted)
    }

    func updatePlayerRecord(_ record: PlayerRecord) {
        playerRecord = record
        levelBadgeLabel.stringValue = "Lv.\(record.level)"
        let formattedTrophies = Self.trophyFormatter.string(from: NSNumber(value: record.trophies)) ?? "\(record.trophies)"
        trophyCountLabel.stringValue = formattedTrophies
        replaysRecordLabel.stringValue = "本机战绩：🏆 \(formattedTrophies) 杯 · Lv.\(record.level) · \(record.wins)胜 \(record.losses)负 \(record.draws)平 · 累计 👑 \(record.totalCrowns)"
    }

    func applyGlassBlur(_ enabled: Bool) {
        layer?.backgroundColor = NSColor(hex: 0x080D1B, alpha: enabled ? 0.84 : 0.96).cgColor
        cardContainer.layer?.backgroundColor = NSColor(hex: 0x10182C, alpha: enabled ? 0.93 : 0.99).cgColor
    }

    func updateReplays(_ replays: [ReplaySummary]?, loading: Bool = false) {
        for v in replaysListStack.arrangedSubviews {
            replaysListStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }

        if loading {
            replaysStatusLabel.stringValue = "正在从服务端拉取战报..."
            return
        }
        guard let replays else {
            replaysStatusLabel.stringValue = "无法拉取 /api/replays（点击右上角 ⚙ 设置可核对服务器地址）"
            return
        }
        if replays.isEmpty {
            replaysStatusLabel.stringValue = "暂无服务端对局战报 — 完成一局人机或联机对战后会自动记录"
            return
        }
        replaysStatusLabel.stringValue = "已加载最近 \(replays.count) 场服务端战报（点击刷新同步最新对局）"
        for summary in replays {
            let row = makeReplayRow(summary: summary)
            replaysListStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: replaysListStack.widthAnchor).isActive = true
        }
    }

    // MARK: - Layout Setup (1:1 Clash Royale Portrait matching lobby.png)

    private func setupHierarchy() {
        cardContainer.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.wantsLayer = true
        cardContainer.layer?.backgroundColor = NSColor(hex: 0x10182C, alpha: 0.94).cgColor
        cardContainer.layer?.cornerRadius = 22.0
        cardContainer.layer?.borderWidth = 1.2
        cardContainer.layer?.borderColor = NSColor(hex: 0x94A3B8, alpha: 0.20).cgColor
        addSubview(cardContainer)

        NSLayoutConstraint.activate([
            cardContainer.centerXAnchor.constraint(equalTo: centerXAnchor),
            cardContainer.centerYAnchor.constraint(equalTo: centerYAnchor),
            cardContainer.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            cardContainer.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8),
            cardContainer.topAnchor.constraint(greaterThanOrEqualTo: topAnchor, constant: 8),
            cardContainer.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -8),
            cardContainer.widthAnchor.constraint(lessThanOrEqualToConstant: 492),
            cardContainer.widthAnchor.constraint(equalTo: widthAnchor, constant: -16).withPriority(.defaultHigh),
            cardContainer.heightAnchor.constraint(lessThanOrEqualToConstant: 868),
            cardContainer.heightAnchor.constraint(equalTo: heightAnchor, constant: -16).withPriority(.defaultHigh)
        ])

        // 1. Clean Clash Royale Top Player Header (Avatar+Lv, Name+Online Pill | Trophy Pill + Gear Button)
        let headerBox = NSView()
        headerBox.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(headerBox)

        let avatarWrap = NSView()
        avatarWrap.translatesAutoresizingMaskIntoConstraints = false
        avatarWrap.wantsLayer = true
        avatarWrap.layer?.cornerRadius = 10.0
        avatarWrap.layer?.borderWidth = 2.0
        avatarWrap.layer?.borderColor = NSColor(hex: 0xF59E0B).cgColor
        avatarWrap.layer?.backgroundColor = NSColor(hex: 0x1E293B).cgColor
        avatarWrap.layer?.masksToBounds = true
        headerBox.addSubview(avatarWrap)

        let avatarImg = NSImageView(image: assets.cardImage(for: .wildDog))
        avatarImg.translatesAutoresizingMaskIntoConstraints = false
        avatarImg.imageScaling = .scaleProportionallyUpOrDown
        avatarWrap.addSubview(avatarImg)

        let levelPill = NSView()
        levelPill.translatesAutoresizingMaskIntoConstraints = false
        levelPill.wantsLayer = true
        levelPill.layer?.backgroundColor = NSColor(hex: 0x2563EB).cgColor
        levelPill.layer?.cornerRadius = 7.5
        levelPill.layer?.borderWidth = 1.2
        levelPill.layer?.borderColor = NSColor(hex: 0xBFDBFE, alpha: 0.9).cgColor
        headerBox.addSubview(levelPill)

        levelBadgeLabel.translatesAutoresizingMaskIntoConstraints = false
        levelBadgeLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 9.0, weight: .heavy)
        levelBadgeLabel.textColor = .white
        levelBadgeLabel.alignment = .center
        levelPill.addSubview(levelBadgeLabel)

        let nameLabel = NSTextField(labelWithString: "校园战术家")
        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.font = GameFont.display(size: 13.5, fallbackWeight: .heavy)
        nameLabel.textColor = .white
        headerBox.addSubview(nameLabel)

        let statusPill = ClickablePillView()
        statusPill.translatesAutoresizingMaskIntoConstraints = false
        statusPill.wantsLayer = true
        statusPill.layer?.backgroundColor = NSColor(hex: 0x14223B, alpha: 0.95).cgColor
        statusPill.layer?.cornerRadius = 9.0
        statusPill.layer?.borderWidth = 1.0
        statusPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
        statusPill.toolTip = "点击打开设置并修改服务器地址"
        statusPill.onTap = { [weak self] in
            self?.delegate?.lobbyDidRequestOpenGraphicsSettings()
        }
        headerBox.addSubview(statusPill)

        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 3.5
        statusDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
        statusPill.addSubview(statusDot)

        statusTextLabel.translatesAutoresizingMaskIntoConstraints = false
        statusTextLabel.font = NSFont.systemFont(ofSize: 10.0, weight: .bold)
        statusTextLabel.textColor = NSColor(hex: 0xFCA5A5)
        statusPill.addSubview(statusTextLabel)

        // Right side: Gold Trophy Pill + Circular Gear Button
        let trophyPill = NSView()
        trophyPill.translatesAutoresizingMaskIntoConstraints = false
        trophyPill.wantsLayer = true
        trophyPill.layer?.backgroundColor = NSColor(hex: 0x131D36, alpha: 0.96).cgColor
        trophyPill.layer?.cornerRadius = 15.0
        trophyPill.layer?.borderWidth = 1.3
        trophyPill.layer?.borderColor = NSColor(hex: 0xF59E0B, alpha: 0.65).cgColor
        headerBox.addSubview(trophyPill)

        let trophyIco = NSTextField(labelWithString: "🏆")
        trophyIco.translatesAutoresizingMaskIntoConstraints = false
        trophyIco.font = NSFont.systemFont(ofSize: 13.0)
        trophyPill.addSubview(trophyIco)

        trophyCountLabel.translatesAutoresizingMaskIntoConstraints = false
        trophyCountLabel.font = GameFont.display(size: 14.0, fallbackWeight: .heavy)
        trophyCountLabel.textColor = NSColor(hex: 0xFDE047)
        trophyPill.addSubview(trophyCountLabel)

        gearButton.translatesAutoresizingMaskIntoConstraints = false
        headerBox.addSubview(gearButton)

        // 2. Floating Bottom 4-Tab Bar (Icon-over-Label glossy bar matching lobby.png)
        let navBarContainer = NSView()
        navBarContainer.translatesAutoresizingMaskIntoConstraints = false
        navBarContainer.wantsLayer = true
        navBarContainer.layer?.backgroundColor = NSColor(hex: 0x151E35, alpha: 0.96).cgColor
        navBarContainer.layer?.cornerRadius = 17.0
        navBarContainer.layer?.borderWidth = 1.0
        navBarContainer.layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
        cardContainer.addSubview(navBarContainer)

        let tabBar = NSStackView(views: [tabBattleBtn, tabDeckBtn, tabEncyBtn, tabReplaysBtn])
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.orientation = .horizontal
        tabBar.distribution = .fillEqually
        tabBar.spacing = 4
        navBarContainer.addSubview(tabBar)

        // 3. Central Pane Host
        let paneHost = NSView()
        paneHost.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(paneHost)

        NSLayoutConstraint.activate([
            headerBox.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 12),
            headerBox.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 12),
            headerBox.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -12),
            headerBox.heightAnchor.constraint(equalToConstant: 46),

            avatarWrap.leadingAnchor.constraint(equalTo: headerBox.leadingAnchor),
            avatarWrap.centerYAnchor.constraint(equalTo: headerBox.centerYAnchor),
            avatarWrap.widthAnchor.constraint(equalToConstant: 40),
            avatarWrap.heightAnchor.constraint(equalToConstant: 40),

            avatarImg.topAnchor.constraint(equalTo: avatarWrap.topAnchor),
            avatarImg.bottomAnchor.constraint(equalTo: avatarWrap.bottomAnchor),
            avatarImg.leadingAnchor.constraint(equalTo: avatarWrap.leadingAnchor),
            avatarImg.trailingAnchor.constraint(equalTo: avatarWrap.trailingAnchor),

            levelPill.trailingAnchor.constraint(equalTo: avatarWrap.trailingAnchor, constant: 5),
            levelPill.bottomAnchor.constraint(equalTo: avatarWrap.bottomAnchor, constant: 3),
            levelPill.heightAnchor.constraint(equalToConstant: 15),

            levelBadgeLabel.leadingAnchor.constraint(equalTo: levelPill.leadingAnchor, constant: 5),
            levelBadgeLabel.trailingAnchor.constraint(equalTo: levelPill.trailingAnchor, constant: -5),
            levelBadgeLabel.centerYAnchor.constraint(equalTo: levelPill.centerYAnchor),

            nameLabel.topAnchor.constraint(equalTo: headerBox.topAnchor, constant: 4),
            nameLabel.leadingAnchor.constraint(equalTo: avatarWrap.trailingAnchor, constant: 10),

            statusPill.topAnchor.constraint(equalTo: nameLabel.bottomAnchor, constant: 3),
            statusPill.leadingAnchor.constraint(equalTo: avatarWrap.trailingAnchor, constant: 10),
            statusPill.heightAnchor.constraint(equalToConstant: 18),

            statusDot.leadingAnchor.constraint(equalTo: statusPill.leadingAnchor, constant: 7),
            statusDot.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),
            statusDot.widthAnchor.constraint(equalToConstant: 7),
            statusDot.heightAnchor.constraint(equalToConstant: 7),

            statusTextLabel.leadingAnchor.constraint(equalTo: statusDot.trailingAnchor, constant: 5),
            statusTextLabel.trailingAnchor.constraint(equalTo: statusPill.trailingAnchor, constant: -8),
            statusTextLabel.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),

            gearButton.trailingAnchor.constraint(equalTo: headerBox.trailingAnchor),
            gearButton.centerYAnchor.constraint(equalTo: headerBox.centerYAnchor),
            gearButton.widthAnchor.constraint(equalToConstant: 34),
            gearButton.heightAnchor.constraint(equalToConstant: 34),

            trophyPill.trailingAnchor.constraint(equalTo: gearButton.leadingAnchor, constant: -8),
            trophyPill.centerYAnchor.constraint(equalTo: headerBox.centerYAnchor),
            trophyPill.heightAnchor.constraint(equalToConstant: 30),

            trophyIco.leadingAnchor.constraint(equalTo: trophyPill.leadingAnchor, constant: 10),
            trophyIco.centerYAnchor.constraint(equalTo: trophyPill.centerYAnchor),

            trophyCountLabel.leadingAnchor.constraint(equalTo: trophyIco.trailingAnchor, constant: 5),
            trophyCountLabel.trailingAnchor.constraint(equalTo: trophyPill.trailingAnchor, constant: -11),
            trophyCountLabel.centerYAnchor.constraint(equalTo: trophyPill.centerYAnchor),

            // Floating Bottom Nav Bar
            navBarContainer.bottomAnchor.constraint(equalTo: cardContainer.bottomAnchor, constant: -10),
            navBarContainer.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 12),
            navBarContainer.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -12),
            navBarContainer.heightAnchor.constraint(equalToConstant: 54),

            tabBar.topAnchor.constraint(equalTo: navBarContainer.topAnchor, constant: 4),
            tabBar.bottomAnchor.constraint(equalTo: navBarContainer.bottomAnchor, constant: -4),
            tabBar.leadingAnchor.constraint(equalTo: navBarContainer.leadingAnchor, constant: 4),
            tabBar.trailingAnchor.constraint(equalTo: navBarContainer.trailingAnchor, constant: -4),

            // Central Pane Host
            paneHost.topAnchor.constraint(equalTo: headerBox.bottomAnchor, constant: 8),
            paneHost.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 12),
            paneHost.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -12),
            paneHost.bottomAnchor.constraint(equalTo: navBarContainer.topAnchor, constant: -8)
        ])

        for pane in [battlePane, deckPane, encyPane, replaysPane] {
            pane.translatesAutoresizingMaskIntoConstraints = false
            paneHost.addSubview(pane)
            NSLayoutConstraint.activate([
                pane.topAnchor.constraint(equalTo: paneHost.topAnchor),
                pane.leadingAnchor.constraint(equalTo: paneHost.leadingAnchor),
                pane.trailingAnchor.constraint(equalTo: paneHost.trailingAnchor),
                pane.bottomAnchor.constraint(equalTo: paneHost.bottomAnchor)
            ])
        }

        setupBattlePane()
        setupDeckPane()
    }

    private func setupBattlePane() {
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        battlePane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        // 1. Arena Hero Banner (public/art/arena-campus.png)
        heroBanner.translatesAutoresizingMaskIntoConstraints = false
        heroBanner.onToggleMute = { [weak self] in self?.delegate?.lobbyDidToggleMute() }
        heroBanner.onReplayIntro = { [weak self] in self?.delegate?.lobbyDidRequestReplayIntro() }
        docView.addSubview(heroBanner)

        // 2. Classic 3D Beveled Gold-Orange Battle CTA ("⚔️ 开始对战  人机 · 普通")
        battleCTA.translatesAutoresizingMaskIntoConstraints = false
        battleCTA.onTap = { [weak self] in self?.delegate?.lobbyDidRequestStartBot() }
        docView.addSubview(battleCTA)

        // 3. Slim Dark Difficulty Bar right below CTA
        let diffBar = NSView()
        diffBar.translatesAutoresizingMaskIntoConstraints = false
        diffBar.wantsLayer = true
        diffBar.layer?.backgroundColor = NSColor(hex: 0x131C33, alpha: 0.90).cgColor
        diffBar.layer?.cornerRadius = 9.0
        diffBar.layer?.borderWidth = 1.0
        diffBar.layer?.borderColor = NSColor(white: 1.0, alpha: 0.08).cgColor
        docView.addSubview(diffBar)

        let diffLabel = NSTextField(labelWithString: "人机难度")
        diffLabel.translatesAutoresizingMaskIntoConstraints = false
        diffLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .semibold)
        diffLabel.textColor = NSColor(hex: 0x94A3B8)
        diffBar.addSubview(diffLabel)

        let diffStack = NSStackView(views: [diffEasyBtn, diffNormalBtn, diffHardBtn])
        diffStack.translatesAutoresizingMaskIntoConstraints = false
        diffStack.orientation = .horizontal
        diffStack.distribution = .fillEqually
        diffStack.spacing = 4
        diffBar.addSubview(diffStack)

        // 4. Side-by-Side Dark Glass PvP Cards (aligned 1:1 with lobby.png)
        let quickCard = ClickableModeCardView()
        quickCard.translatesAutoresizingMaskIntoConstraints = false
        quickCard.onTap = { [weak self] in self?.delegate?.lobbyDidRequestQuickMatch() }

        let qIco = NSTextField(labelWithString: "🎯")
        qIco.translatesAutoresizingMaskIntoConstraints = false
        qIco.font = NSFont.systemFont(ofSize: 15.0)
        quickCard.addSubview(qIco)

        let qTitle = NSTextField(labelWithString: "联机快速匹配")
        qTitle.translatesAutoresizingMaskIntoConstraints = false
        qTitle.font = NSFont.systemFont(ofSize: 12.5, weight: .heavy)
        qTitle.textColor = .white
        qTitle.lineBreakMode = .byTruncatingTail
        qTitle.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        quickCard.addSubview(qTitle)

        let qSub = NSTextField(labelWithString: "自动匹配局域网对手")
        qSub.translatesAutoresizingMaskIntoConstraints = false
        qSub.font = NSFont.systemFont(ofSize: 10.0, weight: .medium)
        qSub.textColor = NSColor(hex: 0x94A3B8)
        qSub.lineBreakMode = .byTruncatingTail
        qSub.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        quickCard.addSubview(qSub)

        let pvpPill = NSTextField(labelWithString: "PVP")
        pvpPill.translatesAutoresizingMaskIntoConstraints = false
        pvpPill.font = NSFont.monospacedSystemFont(ofSize: 9.5, weight: .heavy)
        pvpPill.textColor = NSColor(hex: 0x93C5FD)
        pvpPill.alignment = .center
        pvpPill.wantsLayer = true
        pvpPill.layer?.backgroundColor = NSColor(hex: 0x1D4ED8, alpha: 0.42).cgColor
        pvpPill.layer?.cornerRadius = 6.0
        pvpPill.layer?.borderWidth = 1.0
        pvpPill.layer?.borderColor = NSColor(hex: 0x60A5FA, alpha: 0.55).cgColor
        quickCard.addSubview(pvpPill)

        NSLayoutConstraint.activate([
            qIco.topAnchor.constraint(equalTo: quickCard.topAnchor, constant: 12),
            qIco.leadingAnchor.constraint(equalTo: quickCard.leadingAnchor, constant: 10),
            qTitle.centerYAnchor.constraint(equalTo: qIco.centerYAnchor),
            qTitle.leadingAnchor.constraint(equalTo: qIco.trailingAnchor, constant: 6),
            qTitle.trailingAnchor.constraint(lessThanOrEqualTo: quickCard.trailingAnchor, constant: -8),

            pvpPill.bottomAnchor.constraint(equalTo: quickCard.bottomAnchor, constant: -11),
            pvpPill.trailingAnchor.constraint(equalTo: quickCard.trailingAnchor, constant: -9),
            pvpPill.widthAnchor.constraint(equalToConstant: 34),
            pvpPill.heightAnchor.constraint(equalToConstant: 19),

            qSub.centerYAnchor.constraint(equalTo: pvpPill.centerYAnchor),
            qSub.leadingAnchor.constraint(equalTo: quickCard.leadingAnchor, constant: 10),
            qSub.trailingAnchor.constraint(lessThanOrEqualTo: pvpPill.leadingAnchor, constant: -4)
        ])

        // Right Card: Friend Room (top: icon + title + "创建", bottom: "输入房号" + royal blue "加入")
        let roomCard = NSView()
        roomCard.translatesAutoresizingMaskIntoConstraints = false
        roomCard.wantsLayer = true
        roomCard.layer?.backgroundColor = NSColor(hex: 0x17203B, alpha: 0.96).cgColor
        roomCard.layer?.cornerRadius = 13.0
        roomCard.layer?.borderWidth = 1.1
        roomCard.layer?.borderColor = NSColor(hex: 0xC084FC, alpha: 0.30).cgColor

        let rIco = NSTextField(labelWithString: "🏠")
        rIco.translatesAutoresizingMaskIntoConstraints = false
        rIco.font = NSFont.systemFont(ofSize: 14.5)
        roomCard.addSubview(rIco)

        let rTitle = NSTextField(labelWithString: "好友房间")
        rTitle.translatesAutoresizingMaskIntoConstraints = false
        rTitle.font = NSFont.systemFont(ofSize: 12.5, weight: .heavy)
        rTitle.textColor = .white
        rTitle.lineBreakMode = .byTruncatingTail
        rTitle.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        roomCard.addSubview(rTitle)

        let createRoomBtn = StyledActionButton(
            title: "创建",
            bgColor: NSColor(hex: 0x263252),
            borderColor: NSColor(white: 1.0, alpha: 0.18),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 7.0,
            target: self,
            action: #selector(onCreateRoom)
        )
        createRoomBtn.translatesAutoresizingMaskIntoConstraints = false
        roomCard.addSubview(createRoomBtn)

        roomCodeField.translatesAutoresizingMaskIntoConstraints = false
        roomCodeField.placeholderString = "输入房号"
        roomCodeField.font = NSFont.monospacedSystemFont(ofSize: 12.0, weight: .bold)
        roomCodeField.alignment = .center
        roomCodeField.isEditable = true
        roomCodeField.isBezeled = true
        roomCodeField.bezelStyle = .roundedBezel
        roomCodeField.delegate = self
        roomCard.addSubview(roomCodeField)

        let joinRoomBtn = StyledActionButton(
            title: "加入",
            bgColor: NSColor(hex: 0x3B6CFF),
            borderColor: NSColor(hex: 0x93C5FD, alpha: 0.65),
            fontSize: 11.5,
            weight: .heavy,
            cornerRadius: 8.0,
            target: self,
            action: #selector(onJoinRoom)
        )
        joinRoomBtn.translatesAutoresizingMaskIntoConstraints = false
        roomCard.addSubview(joinRoomBtn)

        NSLayoutConstraint.activate([
            rIco.topAnchor.constraint(equalTo: roomCard.topAnchor, constant: 12),
            rIco.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 9),

            createRoomBtn.centerYAnchor.constraint(equalTo: rIco.centerYAnchor),
            createRoomBtn.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -8),
            createRoomBtn.widthAnchor.constraint(equalToConstant: 42),
            createRoomBtn.heightAnchor.constraint(equalToConstant: 22),

            rTitle.centerYAnchor.constraint(equalTo: rIco.centerYAnchor),
            rTitle.leadingAnchor.constraint(equalTo: rIco.trailingAnchor, constant: 5),
            rTitle.trailingAnchor.constraint(lessThanOrEqualTo: createRoomBtn.leadingAnchor, constant: -4),

            joinRoomBtn.bottomAnchor.constraint(equalTo: roomCard.bottomAnchor, constant: -10),
            joinRoomBtn.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -8),
            joinRoomBtn.widthAnchor.constraint(equalToConstant: 46),
            joinRoomBtn.heightAnchor.constraint(equalToConstant: 24),

            roomCodeField.centerYAnchor.constraint(equalTo: joinRoomBtn.centerYAnchor),
            roomCodeField.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 8),
            roomCodeField.trailingAnchor.constraint(equalTo: joinRoomBtn.leadingAnchor, constant: -6)
        ])

        let modeCardsRow = NSStackView(views: [quickCard, roomCard])
        modeCardsRow.translatesAutoresizingMaskIntoConstraints = false
        modeCardsRow.orientation = .horizontal
        modeCardsRow.distribution = .fillEqually
        modeCardsRow.spacing = 8
        docView.addSubview(modeCardsRow)

        // 5. Current 8-Card Deck Panel (4 cols x 2 rows matching lobby.png)
        let deckBox = NSView()
        deckBox.translatesAutoresizingMaskIntoConstraints = false
        deckBox.wantsLayer = true
        deckBox.layer?.backgroundColor = NSColor(hex: 0x15203A, alpha: 0.94).cgColor
        deckBox.layer?.cornerRadius = 15.0
        deckBox.layer?.borderWidth = 1.0
        deckBox.layer?.borderColor = NSColor(white: 1.0, alpha: 0.12).cgColor
        docView.addSubview(deckBox)

        let deckBoxTitle = NSTextField(labelWithString: "当前出战卡组")
        deckBoxTitle.translatesAutoresizingMaskIntoConstraints = false
        deckBoxTitle.font = GameFont.display(size: 14.0, fallbackWeight: .heavy)
        deckBoxTitle.textColor = .white
        deckBox.addSubview(deckBoxTitle)

        let avgPill = NSView()
        avgPill.translatesAutoresizingMaskIntoConstraints = false
        avgPill.wantsLayer = true
        avgPill.layer?.backgroundColor = NSColor(hex: 0x3B1A5A, alpha: 0.90).cgColor
        avgPill.layer?.cornerRadius = 11.0
        avgPill.layer?.borderWidth = 1.0
        avgPill.layer?.borderColor = NSColor(hex: 0xC084FC, alpha: 0.50).cgColor
        deckBox.addSubview(avgPill)

        let avgDrop = ElixirTeardropBadgeView(costText: "", fontSize: 8.0)
        avgDrop.translatesAutoresizingMaskIntoConstraints = false
        avgPill.addSubview(avgDrop)

        battleDeckAvgLabel.translatesAutoresizingMaskIntoConstraints = false
        battleDeckAvgLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .bold)
        battleDeckAvgLabel.textColor = NSColor(hex: 0xF3E8FF)
        avgPill.addSubview(battleDeckAvgLabel)

        let editDeckBtn = StyledActionButton(
            title: "调整卡组 ›",
            bgColor: NSColor(hex: 0x26211A, alpha: 0.92),
            textColor: NSColor(hex: 0xFDE047),
            borderColor: NSColor(hex: 0xF59E0B, alpha: 0.65),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 11.0,
            target: self,
            action: #selector(onOpenDeckTab)
        )
        editDeckBtn.translatesAutoresizingMaskIntoConstraints = false
        deckBox.addSubview(editDeckBtn)

        battleDeckGrid.translatesAutoresizingMaskIntoConstraints = false
        battleDeckGrid.orientation = .vertical
        battleDeckGrid.distribution = .fillEqually
        battleDeckGrid.spacing = 7
        deckBox.addSubview(battleDeckGrid)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: battlePane.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: battlePane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),

            heroBanner.topAnchor.constraint(equalTo: docView.topAnchor),
            heroBanner.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            heroBanner.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -2),
            heroBanner.heightAnchor.constraint(equalToConstant: 148),

            battleCTA.topAnchor.constraint(equalTo: heroBanner.bottomAnchor, constant: 9),
            battleCTA.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            battleCTA.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -2),
            battleCTA.heightAnchor.constraint(equalToConstant: 54),

            diffBar.topAnchor.constraint(equalTo: battleCTA.bottomAnchor, constant: 6),
            diffBar.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            diffBar.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -2),
            diffBar.heightAnchor.constraint(equalToConstant: 28),

            diffLabel.leadingAnchor.constraint(equalTo: diffBar.leadingAnchor, constant: 10),
            diffLabel.centerYAnchor.constraint(equalTo: diffBar.centerYAnchor),

            diffStack.trailingAnchor.constraint(equalTo: diffBar.trailingAnchor, constant: -6),
            diffStack.centerYAnchor.constraint(equalTo: diffBar.centerYAnchor),
            diffStack.widthAnchor.constraint(equalToConstant: 174),
            diffStack.heightAnchor.constraint(equalToConstant: 22),

            modeCardsRow.topAnchor.constraint(equalTo: diffBar.bottomAnchor, constant: 8),
            modeCardsRow.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            modeCardsRow.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -2),
            modeCardsRow.heightAnchor.constraint(equalToConstant: 82),

            deckBox.topAnchor.constraint(equalTo: modeCardsRow.bottomAnchor, constant: 9),
            deckBox.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckBox.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -2),
            deckBox.heightAnchor.constraint(equalToConstant: 250),
            deckBox.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -4),

            deckBoxTitle.topAnchor.constraint(equalTo: deckBox.topAnchor, constant: 11),
            deckBoxTitle.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 12),

            avgPill.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            avgPill.leadingAnchor.constraint(equalTo: deckBoxTitle.trailingAnchor, constant: 8),
            avgPill.heightAnchor.constraint(equalToConstant: 22),

            avgDrop.leadingAnchor.constraint(equalTo: avgPill.leadingAnchor, constant: 6),
            avgDrop.centerYAnchor.constraint(equalTo: avgPill.centerYAnchor),
            avgDrop.widthAnchor.constraint(equalToConstant: 12),
            avgDrop.heightAnchor.constraint(equalToConstant: 15),

            battleDeckAvgLabel.leadingAnchor.constraint(equalTo: avgDrop.trailingAnchor, constant: 3),
            battleDeckAvgLabel.trailingAnchor.constraint(equalTo: avgPill.trailingAnchor, constant: -8),
            battleDeckAvgLabel.centerYAnchor.constraint(equalTo: avgPill.centerYAnchor),

            editDeckBtn.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            editDeckBtn.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -10),
            editDeckBtn.widthAnchor.constraint(equalToConstant: 78),
            editDeckBtn.heightAnchor.constraint(equalToConstant: 23),

            battleDeckGrid.topAnchor.constraint(equalTo: deckBoxTitle.bottomAnchor, constant: 10),
            battleDeckGrid.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 10),
            battleDeckGrid.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -10),
            battleDeckGrid.bottomAnchor.constraint(equalTo: deckBox.bottomAnchor, constant: -10)
        ])
    }

    private func setupDeckPane() {
        deckHeaderLabel.translatesAutoresizingMaskIntoConstraints = false
        deckHeaderLabel.font = GameFont.display(size: 13.5, fallbackWeight: .bold)
        deckHeaderLabel.textColor = .white
        deckHeaderLabel.lineBreakMode = .byTruncatingTail
        deckHeaderLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        deckPane.addSubview(deckHeaderLabel)

        let resetBtn = StyledActionButton(
            title: "恢复默认",
            bgColor: NSColor(hex: 0x263252),
            fontSize: 11.5,
            cornerRadius: 8.0,
            target: self,
            action: #selector(onResetDefaultDeck)
        )
        resetBtn.translatesAutoresizingMaskIntoConstraints = false
        deckPane.addSubview(resetBtn)

        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        deckPane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let activeSectionTitle = NSTextField(labelWithString: "当前出战卡组 (4×2 · 点击移出 / 检视)")
        activeSectionTitle.translatesAutoresizingMaskIntoConstraints = false
        activeSectionTitle.font = NSFont.systemFont(ofSize: 11.0, weight: .bold)
        activeSectionTitle.textColor = NSColor(hex: 0x93C5FD)
        docView.addSubview(activeSectionTitle)

        deckActiveGrid.translatesAutoresizingMaskIntoConstraints = false
        deckActiveGrid.orientation = .vertical
        deckActiveGrid.distribution = .fillEqually
        deckActiveGrid.spacing = 6
        docView.addSubview(deckActiveGrid)

        let poolSectionTitle = NSTextField(labelWithString: "全部卡牌池 (10 选 8 · 点击加入 / 移出)")
        poolSectionTitle.translatesAutoresizingMaskIntoConstraints = false
        poolSectionTitle.font = NSFont.systemFont(ofSize: 11.0, weight: .bold)
        poolSectionTitle.textColor = NSColor(hex: 0xFDE68A)
        docView.addSubview(poolSectionTitle)

        deckPoolGrid.translatesAutoresizingMaskIntoConstraints = false
        deckPoolGrid.orientation = .vertical
        deckPoolGrid.distribution = .fillEqually
        deckPoolGrid.spacing = 6
        docView.addSubview(deckPoolGrid)

        // Fixed Bottom Selected Card Inspector Panel
        let inspectorBox = NSView()
        inspectorBox.translatesAutoresizingMaskIntoConstraints = false
        inspectorBox.wantsLayer = true
        inspectorBox.layer?.backgroundColor = NSColor(hex: 0x162038, alpha: 0.96).cgColor
        inspectorBox.layer?.cornerRadius = 12.0
        inspectorBox.layer?.borderWidth = 1.0
        inspectorBox.layer?.borderColor = NSColor(hex: 0x38BDF8, alpha: 0.35).cgColor
        deckPane.addSubview(inspectorBox)

        inspImageView.translatesAutoresizingMaskIntoConstraints = false
        inspImageView.imageScaling = .scaleProportionallyUpOrDown
        inspImageView.wantsLayer = true
        inspImageView.layer?.cornerRadius = 7.0
        inspImageView.layer?.masksToBounds = true
        inspectorBox.addSubview(inspImageView)

        inspTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTitleLabel.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        inspTitleLabel.textColor = .white
        inspTitleLabel.lineBreakMode = .byTruncatingTail
        inspTitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        inspectorBox.addSubview(inspTitleLabel)

        inspSpecsLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSpecsLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .semibold)
        inspSpecsLabel.textColor = NSColor(hex: 0x7DD3FC)
        inspSpecsLabel.maximumNumberOfLines = 2
        inspSpecsLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspSpecsLabel)

        inspSummaryLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSummaryLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
        inspSummaryLabel.textColor = NSColor(hex: 0xE2E8F0)
        inspSummaryLabel.maximumNumberOfLines = 2
        inspSummaryLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspSummaryLabel)

        inspTipLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTipLabel.font = NSFont.systemFont(ofSize: 10.0, weight: .medium)
        inspTipLabel.textColor = NSColor(hex: 0xFCD34D)
        inspTipLabel.maximumNumberOfLines = 2
        inspTipLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspTipLabel)

        NSLayoutConstraint.activate([
            deckHeaderLabel.topAnchor.constraint(equalTo: deckPane.topAnchor, constant: 4),
            deckHeaderLabel.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor, constant: 2),
            deckHeaderLabel.trailingAnchor.constraint(lessThanOrEqualTo: resetBtn.leadingAnchor, constant: -8),

            resetBtn.centerYAnchor.constraint(equalTo: deckHeaderLabel.centerYAnchor),
            resetBtn.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            resetBtn.widthAnchor.constraint(equalToConstant: 78),
            resetBtn.heightAnchor.constraint(equalToConstant: 24),

            inspectorBox.bottomAnchor.constraint(equalTo: deckPane.bottomAnchor),
            inspectorBox.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            inspectorBox.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            inspectorBox.heightAnchor.constraint(equalToConstant: 132),

            scrollView.topAnchor.constraint(equalTo: resetBtn.bottomAnchor, constant: 6),
            scrollView.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: inspectorBox.topAnchor, constant: -8),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),

            activeSectionTitle.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            activeSectionTitle.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            activeSectionTitle.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),

            deckActiveGrid.topAnchor.constraint(equalTo: activeSectionTitle.bottomAnchor, constant: 5),
            deckActiveGrid.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckActiveGrid.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),
            deckActiveGrid.heightAnchor.constraint(equalToConstant: 198),

            poolSectionTitle.topAnchor.constraint(equalTo: deckActiveGrid.bottomAnchor, constant: 10),
            poolSectionTitle.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            poolSectionTitle.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),

            deckPoolGrid.topAnchor.constraint(equalTo: poolSectionTitle.bottomAnchor, constant: 5),
            deckPoolGrid.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckPoolGrid.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),
            deckPoolGrid.heightAnchor.constraint(equalToConstant: 300),
            deckPoolGrid.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -6),

            inspImageView.leadingAnchor.constraint(equalTo: inspectorBox.leadingAnchor, constant: 10),
            inspImageView.centerYAnchor.constraint(equalTo: inspectorBox.centerYAnchor),
            inspImageView.widthAnchor.constraint(equalToConstant: 64),
            inspImageView.heightAnchor.constraint(equalToConstant: 76),

            inspTitleLabel.topAnchor.constraint(equalTo: inspectorBox.topAnchor, constant: 7),
            inspTitleLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspTitleLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspSpecsLabel.topAnchor.constraint(equalTo: inspTitleLabel.bottomAnchor, constant: 3),
            inspSpecsLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspSpecsLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspSummaryLabel.topAnchor.constraint(equalTo: inspSpecsLabel.bottomAnchor, constant: 3),
            inspSummaryLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspSummaryLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspTipLabel.topAnchor.constraint(equalTo: inspSummaryLabel.bottomAnchor, constant: 2),
            inspTipLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspTipLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),
            inspTipLabel.bottomAnchor.constraint(lessThanOrEqualTo: inspectorBox.bottomAnchor, constant: -6)
        ])
    }

    private func buildEncyclopediaPane() {
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        encyPane.addSubview(scrollView)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: encyPane.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: encyPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: encyPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: encyPane.bottomAnchor)
        ])

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let listStack = NSStackView()
        listStack.translatesAutoresizingMaskIntoConstraints = false
        listStack.orientation = .vertical
        listStack.alignment = .leading
        listStack.spacing = 10
        docView.addSubview(listStack)

        let entries = EncyclopediaEntry.buildAll14()
        for entry in entries {
            let row = makeEncyclopediaRow(entry: entry)
            listStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: listStack.widthAnchor).isActive = true
        }

        NSLayoutConstraint.activate([
            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            listStack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 4),
            listStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            listStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -10),
            listStack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -8)
        ])
    }

    private func makeEncyclopediaRow(entry: EncyclopediaEntry) -> NSView {
        let card = NSView()
        card.translatesAutoresizingMaskIntoConstraints = false
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(hex: 0x151E34, alpha: 0.94).cgColor
        card.layer?.cornerRadius = 12.0
        card.layer?.borderWidth = 1.0
        card.layer?.borderColor = NSColor(hex: entry.accentHex, alpha: 0.35).cgColor

        let img: NSImage
        if let cid = entry.cardId {
            img = assets.cardImage(for: cid)
        } else if let sprite = entry.spriteName {
            img = assets.spriteImage(named: sprite, fallbackTitle: entry.title, accentHex: entry.accentHex)
        } else {
            img = assets.spriteImage(named: entry.id, fallbackTitle: entry.title, accentHex: entry.accentHex)
        }

        let iv = NSImageView(image: img)
        iv.translatesAutoresizingMaskIntoConstraints = false
        iv.imageScaling = .scaleProportionallyUpOrDown
        iv.wantsLayer = true
        iv.layer?.cornerRadius = 8.0
        iv.layer?.masksToBounds = true
        card.addSubview(iv)

        let titleLbl = NSTextField(wrappingLabelWithString: "\(entry.title)  [\(entry.subtitle)]")
        titleLbl.translatesAutoresizingMaskIntoConstraints = false
        titleLbl.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        titleLbl.textColor = .white
        card.addSubview(titleLbl)

        let specText = entry.specs.map { "\($0.0): \($0.1)" }.joined(separator: "  ·  ")
        let specLbl = NSTextField(wrappingLabelWithString: specText)
        specLbl.translatesAutoresizingMaskIntoConstraints = false
        specLbl.font = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .semibold)
        specLbl.textColor = NSColor(hex: 0x7DD3FC)
        card.addSubview(specLbl)

        let summaryLbl = NSTextField(wrappingLabelWithString: entry.summary)
        summaryLbl.translatesAutoresizingMaskIntoConstraints = false
        summaryLbl.font = NSFont.systemFont(ofSize: 11.0, weight: .regular)
        summaryLbl.textColor = NSColor(hex: 0xE2E8F0)
        card.addSubview(summaryLbl)

        var lastAnchor = summaryLbl.bottomAnchor
        if let tip = entry.counterTip {
            let tipLbl = NSTextField(wrappingLabelWithString: tip)
            tipLbl.translatesAutoresizingMaskIntoConstraints = false
            tipLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
            tipLbl.textColor = NSColor(hex: 0xFCD34D)
            card.addSubview(tipLbl)
            NSLayoutConstraint.activate([
                tipLbl.topAnchor.constraint(equalTo: summaryLbl.bottomAnchor, constant: 4),
                tipLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
                tipLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10)
            ])
            lastAnchor = tipLbl.bottomAnchor
        }

        NSLayoutConstraint.activate([
            iv.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 8),
            iv.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            iv.widthAnchor.constraint(equalToConstant: 56),
            iv.heightAnchor.constraint(equalToConstant: 64),
            card.bottomAnchor.constraint(greaterThanOrEqualTo: iv.bottomAnchor, constant: 8),

            titleLbl.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            titleLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            titleLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            specLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 3),
            specLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            specLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            summaryLbl.topAnchor.constraint(equalTo: specLbl.bottomAnchor, constant: 3),
            summaryLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            summaryLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            card.bottomAnchor.constraint(greaterThanOrEqualTo: lastAnchor, constant: 8)
        ])

        return card
    }

    // MARK: - Replays ("战报") Pane

    private func setupReplaysPane() {
        let headerCard = NSView()
        headerCard.translatesAutoresizingMaskIntoConstraints = false
        headerCard.wantsLayer = true
        headerCard.layer?.backgroundColor = NSColor(hex: 0x151F38, alpha: 0.94).cgColor
        headerCard.layer?.cornerRadius = 12.0
        headerCard.layer?.borderWidth = 1.0
        headerCard.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.28).cgColor
        replaysPane.addSubview(headerCard)

        replaysRecordLabel.translatesAutoresizingMaskIntoConstraints = false
        replaysRecordLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .bold)
        replaysRecordLabel.textColor = NSColor(hex: 0xFDE68A)
        replaysRecordLabel.maximumNumberOfLines = 2
        replaysRecordLabel.lineBreakMode = .byTruncatingTail
        replaysRecordLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        headerCard.addSubview(replaysRecordLabel)

        refreshReplaysBtn.translatesAutoresizingMaskIntoConstraints = false
        headerCard.addSubview(refreshReplaysBtn)

        replaysStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        replaysStatusLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .medium)
        replaysStatusLabel.textColor = NSColor(hex: 0x94A3B8)
        replaysPane.addSubview(replaysStatusLabel)

        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        replaysPane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        replaysListStack.translatesAutoresizingMaskIntoConstraints = false
        replaysListStack.orientation = .vertical
        replaysListStack.alignment = .leading
        replaysListStack.spacing = 8
        docView.addSubview(replaysListStack)

        NSLayoutConstraint.activate([
            headerCard.topAnchor.constraint(equalTo: replaysPane.topAnchor),
            headerCard.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor),
            headerCard.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor),
            headerCard.heightAnchor.constraint(equalToConstant: 46),

            replaysRecordLabel.leadingAnchor.constraint(equalTo: headerCard.leadingAnchor, constant: 10),
            replaysRecordLabel.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            replaysRecordLabel.trailingAnchor.constraint(equalTo: refreshReplaysBtn.leadingAnchor, constant: -8),

            refreshReplaysBtn.trailingAnchor.constraint(equalTo: headerCard.trailingAnchor, constant: -8),
            refreshReplaysBtn.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            refreshReplaysBtn.widthAnchor.constraint(equalToConstant: 68),
            refreshReplaysBtn.heightAnchor.constraint(equalToConstant: 26),

            replaysStatusLabel.topAnchor.constraint(equalTo: headerCard.bottomAnchor, constant: 6),
            replaysStatusLabel.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor, constant: 2),
            replaysStatusLabel.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor, constant: -2),

            scrollView.topAnchor.constraint(equalTo: replaysStatusLabel.bottomAnchor, constant: 6),
            scrollView.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: replaysPane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            replaysListStack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            replaysListStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 1),
            replaysListStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -8),
            replaysListStack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -8)
        ])
    }

    private func makeReplayRow(summary: ReplaySummary) -> NSView {
        let card = NSView()
        card.translatesAutoresizingMaskIntoConstraints = false
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(hex: 0x151E34, alpha: 0.94).cgColor
        card.layer?.cornerRadius = 12.0
        card.layer?.borderWidth = 1.0

        let outcomeText: String
        let outcomeBg: UInt32
        let borderHex: UInt32
        switch summary.winner {
        case .draw:
            outcomeText = "平局"
            outcomeBg = 0x854D0E
            borderHex = 0xFACC15
        case .side(0):
            outcomeText = (summary.mode == .bot) ? "我方胜" : "蓝方胜"
            outcomeBg = 0x1D4ED8
            borderHex = 0x60A5FA
        default:
            outcomeText = (summary.mode == .bot) ? "AI 胜" : "红方胜"
            outcomeBg = 0x991B1B
            borderHex = 0xF87171
        }
        card.layer?.borderColor = NSColor(hex: borderHex, alpha: 0.36).cgColor

        let badge = NSTextField(labelWithString: outcomeText)
        badge.translatesAutoresizingMaskIntoConstraints = false
        badge.font = NSFont.systemFont(ofSize: 11.0, weight: .heavy)
        badge.textColor = .white
        badge.alignment = .center
        badge.wantsLayer = true
        badge.layer?.backgroundColor = NSColor(hex: outcomeBg).cgColor
        badge.layer?.cornerRadius = 7.0
        card.addSubview(badge)

        let c0 = summary.crowns.count > 0 ? summary.crowns[0] : 0
        let c1 = summary.crowns.count > 1 ? summary.crowns[1] : 0
        let modeDesc: String
        switch summary.mode {
        case .bot:
            let dName = summary.botDifficulty?.displayName ?? "普通"
            modeDesc = "人机(\(dName))"
        case .pvp:
            modeDesc = "联机对战"
        }

        let secs = max(0, summary.durationTicks / 20)
        let durText = String(format: "%02d:%02d", secs / 60, secs % 60)
        let timeStr = formatReplayTimestamp(summary.endedAt)
        let timeSuffix = timeStr.isEmpty ? "" : " · \(timeStr)"

        let topMeta = NSTextField(
            labelWithString: "👑 \(c0):\(c1) · \(modeDesc) · \(durText)"
        )
        topMeta.translatesAutoresizingMaskIntoConstraints = false
        topMeta.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .bold)
        topMeta.textColor = .white
        topMeta.lineBreakMode = .byTruncatingTail
        topMeta.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        card.addSubview(topMeta)

        let reasonText = "结果：\(summary.winReason) · \(summary.actionCount)次出牌\(timeSuffix)"
        let reasonLbl = NSTextField(wrappingLabelWithString: reasonText)
        reasonLbl.translatesAutoresizingMaskIntoConstraints = false
        reasonLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        reasonLbl.textColor = NSColor(hex: 0xCBD5E1)
        card.addSubview(reasonLbl)

        let d0Names = summary.deck0.map { CardCatalog.card(for: $0).name }.joined(separator: "/")
        let d1Names = summary.deck1.map { CardCatalog.card(for: $0).name }.joined(separator: "/")
        let deckLbl = NSTextField(wrappingLabelWithString: "蓝方：\(d0Names)\n红方：\(d1Names)")
        deckLbl.translatesAutoresizingMaskIntoConstraints = false
        deckLbl.font = NSFont.systemFont(ofSize: 10.0, weight: .regular)
        deckLbl.textColor = NSColor(hex: 0x94A3B8)
        card.addSubview(deckLbl)

        let watchBtn = StyledActionButton(
            title: "▶ 3D 回放",
            bgColor: NSColor(hex: 0x7C3AED),
            borderColor: NSColor(hex: 0xE9D5FF, alpha: 0.45),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 7.0
        )
        watchBtn.translatesAutoresizingMaskIntoConstraints = false
        watchBtn.onAction = { [weak self] in
            self?.delegate?.lobbyDidRequestWatchReplay(summary)
        }
        card.addSubview(watchBtn)

        NSLayoutConstraint.activate([
            watchBtn.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            watchBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),
            watchBtn.widthAnchor.constraint(equalToConstant: 82),
            watchBtn.heightAnchor.constraint(equalToConstant: 26),

            badge.centerYAnchor.constraint(equalTo: watchBtn.centerYAnchor),
            badge.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            badge.widthAnchor.constraint(equalToConstant: 50),
            badge.heightAnchor.constraint(equalToConstant: 20),

            topMeta.centerYAnchor.constraint(equalTo: watchBtn.centerYAnchor),
            topMeta.leadingAnchor.constraint(equalTo: badge.trailingAnchor, constant: 7),
            topMeta.trailingAnchor.constraint(lessThanOrEqualTo: watchBtn.leadingAnchor, constant: -6),

            reasonLbl.topAnchor.constraint(equalTo: watchBtn.bottomAnchor, constant: 6),
            reasonLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            reasonLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            deckLbl.topAnchor.constraint(equalTo: reasonLbl.bottomAnchor, constant: 4),
            deckLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            deckLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),
            deckLbl.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -9)
        ])

        return card
    }

    private static let replayIsoFormatterWithFrac: ISO8601DateFormatter = {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fmt
    }()

    private static let replayIsoFormatterBasic: ISO8601DateFormatter = {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime]
        return fmt
    }()

    private static let replayDateFormatter: DateFormatter = {
        let fmt = DateFormatter()
        fmt.dateFormat = "MM-dd HH:mm"
        return fmt
    }()

    private func formatReplayTimestamp(_ isoString: String) -> String {
        let trimmed = isoString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if let date = Self.replayIsoFormatterWithFrac.date(from: trimmed)
            ?? Self.replayIsoFormatterBasic.date(from: trimmed) {
            return Self.replayDateFormatter.string(from: date)
        }
        if let epochMs = Double(trimmed), epochMs > 0 {
            let date = Date(timeIntervalSince1970: epochMs / 1000.0)
            return Self.replayDateFormatter.string(from: date)
        }
        return ""
    }

    // MARK: - Dynamic 4x2 Deck Builder & Preview Refresh

    private func averageCostString() -> String {
        guard !deck.isEmpty else { return "0.0" }
        let total = deck.reduce(0) { $0 + CardCatalog.card(for: $1).cost }
        return String(format: "%.1f", Double(total) / Double(deck.count))
    }

    private func populateFourColumnDeckGrid(
        into container: NSStackView,
        cards: [CardId],
        rows: Int,
        markInspected: Bool,
        showCheckBadge: Bool,
        onTapCard: @escaping (CardId) -> Void
    ) {
        for v in container.arrangedSubviews {
            container.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        let cols = 4
        for r in 0..<rows {
            let rowStack = NSStackView()
            rowStack.translatesAutoresizingMaskIntoConstraints = false
            rowStack.orientation = .horizontal
            rowStack.distribution = .fillEqually
            rowStack.spacing = 6
            for c in 0..<cols {
                let idx = r * cols + c
                if idx < cards.count {
                    let cid = cards[idx]
                    let card = CardCatalog.card(for: cid)
                    let tile = DeckTileView(
                        card: card,
                        image: assets.cardImage(for: cid),
                        selected: true,
                        inspected: markInspected && (inspectedCard == cid),
                        compact: true,
                        showCheckBadge: showCheckBadge
                    )
                    tile.onTap = onTapCard
                    rowStack.addArrangedSubview(tile)
                } else {
                    let placeholder = NSView()
                    placeholder.wantsLayer = true
                    placeholder.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.45).cgColor
                    placeholder.layer?.cornerRadius = 10.0
                    placeholder.layer?.borderWidth = 1.0
                    placeholder.layer?.borderColor = NSColor(white: 1.0, alpha: 0.08).cgColor
                    rowStack.addArrangedSubview(placeholder)
                }
            }
            container.addArrangedSubview(rowStack)
            rowStack.widthAnchor.constraint(equalTo: container.widthAnchor).isActive = true
        }
    }

    private func rebuildBattleDeckStrip() {
        battleDeckAvgLabel.stringValue = "均费 \(averageCostString())"
        populateFourColumnDeckGrid(
            into: battleDeckGrid,
            cards: deck,
            rows: 2,
            markInspected: false,
            showCheckBadge: false
        ) { [weak self] tappedId in
            guard let self else { return }
            self.inspectedCard = tappedId
            self.updateDeckStates()
            self.switchTab(1)
        }
    }

    private func rebuildActiveDeckPreview() {
        populateFourColumnDeckGrid(
            into: deckActiveGrid,
            cards: deck,
            rows: 2,
            markInspected: true,
            showCheckBadge: true
        ) { [weak self] tappedId in
            self?.handleDeckTileTap(tappedId)
        }
    }

    private func rebuildDeckBuilder() {
        for v in deckPoolGrid.arrangedSubviews {
            deckPoolGrid.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        deckTileViews.removeAll()

        let allCards = GameConstants.allCardIds
        let cols = 4
        let totalRows = (allCards.count + cols - 1) / cols
        for r in 0..<totalRows {
            let row = NSStackView()
            row.translatesAutoresizingMaskIntoConstraints = false
            row.orientation = .horizontal
            row.distribution = .fillEqually
            row.spacing = 6
            for c in 0..<cols {
                let idx = r * cols + c
                if idx < allCards.count {
                    let cid = allCards[idx]
                    let card = CardCatalog.card(for: cid)
                    let tile = DeckTileView(
                        card: card,
                        image: assets.cardImage(for: cid),
                        selected: deck.contains(cid),
                        inspected: inspectedCard == cid,
                        compact: true,
                        showCheckBadge: true
                    )
                    tile.onTap = { [weak self] tappedId in
                        self?.handleDeckTileTap(tappedId)
                    }
                    deckTileViews[cid] = tile
                    row.addArrangedSubview(tile)
                } else {
                    let spacer = NSView()
                    row.addArrangedSubview(spacer)
                }
            }
            deckPoolGrid.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: deckPoolGrid.widthAnchor).isActive = true
        }

        updateDeckStates()
    }

    private func handleDeckTileTap(_ cardId: CardId) {
        inspectedCard = cardId
        if let idx = deck.firstIndex(of: cardId) {
            if deck.count > 1 {
                deck.remove(at: idx)
            } else {
                delegate?.lobbyDidEmitToast("卡组至少保留 1 张卡牌")
            }
        } else if deck.count < 8 {
            deck.append(cardId)
        } else {
            delegate?.lobbyDidEmitToast("卡组已满 8 张，先点掉一张再换入")
        }

        if deck.count == 8 {
            ClientStorage.saveDeck(deck)
        }
        delegate?.lobbyDidChangeDeck(deck)
        updateDeckStates()
        rebuildBattleDeckStrip()
    }

    private func updateDeckStates() {
        let avg = averageCostString()
        deckHeaderLabel.stringValue = "出战卡组 · \(deck.count)/8 · 均费 \(avg)"
        tabDeckBtn.setTitle(deck.count == 8 ? "卡组" : "卡组(\(deck.count))")

        rebuildActiveDeckPreview()

        for cid in GameConstants.allCardIds {
            if let tile = deckTileViews[cid] {
                tile.updateState(
                    card: CardCatalog.card(for: cid),
                    selected: deck.contains(cid),
                    inspected: inspectedCard == cid
                )
            }
        }

        let card = CardCatalog.card(for: inspectedCard)
        inspImageView.image = assets.cardImage(for: inspectedCard)
        inspTitleLabel.stringValue = "\(card.name) · \(card.cost)费（\(card.rarity.displayName) · \(card.miniTag)）"
        inspSpecsLabel.stringValue = CardCatalog.specLines(for: card).map { "\($0.0):\($0.1)" }.joined(separator: " · ")
        inspSummaryLabel.stringValue = card.summary
        inspTipLabel.stringValue = card.counterTip
    }

    private func updateDifficultyButtons() {
        let inactiveBg = NSColor(hex: 0x1C2742)
        let inactiveBorder = NSColor(white: 1.0, alpha: 0.12)

        diffEasyBtn.updatePalette(
            bgColor: botDifficulty == .easy ? NSColor(hex: 0x059669) : inactiveBg,
            borderColor: botDifficulty == .easy ? NSColor(hex: 0x6EE7B7, alpha: 0.85) : inactiveBorder
        )
        diffNormalBtn.updatePalette(
            bgColor: botDifficulty == .normal ? NSColor(hex: 0x2563EB) : inactiveBg,
            borderColor: botDifficulty == .normal ? NSColor(hex: 0x93C5FD, alpha: 0.85) : inactiveBorder
        )
        diffHardBtn.updatePalette(
            bgColor: botDifficulty == .hard ? NSColor(hex: 0xDC2626) : inactiveBg,
            borderColor: botDifficulty == .hard ? NSColor(hex: 0xFCA5A5, alpha: 0.85) : inactiveBorder
        )

        battleCTA.setTagText("人机 · \(botDifficulty.displayName)")
    }

    private func switchTab(_ idx: Int) {
        activeTabIndex = idx
        battlePane.isHidden = (idx != 0)
        deckPane.isHidden = (idx != 1)
        encyPane.isHidden = (idx != 2)
        replaysPane.isHidden = (idx != 3)

        tabBattleBtn.setSelected(idx == 0)
        tabDeckBtn.setSelected(idx == 1)
        tabEncyBtn.setSelected(idx == 2)
        tabReplaysBtn.setSelected(idx == 3)

        if idx == 3 {
            delegate?.lobbyDidRequestRefreshReplays()
        }
    }

    // MARK: - Actions & NSTextFieldDelegate

    private func wireActions() {
        gearButton.target = self
        gearButton.action = #selector(onOpenSettings)

        diffEasyBtn.target = self
        diffEasyBtn.action = #selector(onDifficultyEasy)
        diffNormalBtn.target = self
        diffNormalBtn.action = #selector(onDifficultyNormal)
        diffHardBtn.target = self
        diffHardBtn.action = #selector(onDifficultyHard)

        tabBattleBtn.onTap = { [weak self] in self?.switchTab(0) }
        tabDeckBtn.onTap = { [weak self] in self?.switchTab(1) }
        tabEncyBtn.onTap = { [weak self] in self?.switchTab(2) }
        tabReplaysBtn.onTap = { [weak self] in self?.switchTab(3) }

        refreshReplaysBtn.target = self
        refreshReplaysBtn.action = #selector(onRefreshReplays)
    }

    @objc private func onOpenSettings() {
        delegate?.lobbyDidRequestOpenGraphicsSettings()
    }

    @objc private func onDifficultyEasy() {
        botDifficulty = .easy
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.easy)
    }

    @objc private func onDifficultyNormal() {
        botDifficulty = .normal
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.normal)
    }

    @objc private func onDifficultyHard() {
        botDifficulty = .hard
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.hard)
    }

    @objc private func onCreateRoom() {
        delegate?.lobbyDidRequestCreateRoom()
    }

    @objc private func onJoinRoom() {
        let code = roomCodeField.stringValue.filter { $0.isNumber }
        guard code.count == 4 else {
            delegate?.lobbyDidEmitToast("请输入 4 位数字房间号")
            return
        }
        delegate?.lobbyDidRequestJoinRoom(code: code)
    }

    @objc private func onOpenDeckTab() { switchTab(1) }
    @objc private func onRefreshReplays() { delegate?.lobbyDidRequestRefreshReplays() }

    @objc private func onResetDefaultDeck() {
        deck = GameConstants.defaultDeck
        ClientStorage.saveDeck(deck)
        delegate?.lobbyDidChangeDeck(deck)
        updateDeckStates()
        rebuildBattleDeckStrip()
        delegate?.lobbyDidEmitToast("已恢复默认 8 张卡组")
    }

    func controlTextDidChange(_ obj: Notification) {
        guard let field = obj.object as? NSTextField, field === roomCodeField else { return }
        let digitsOnly = String(field.stringValue.filter { $0.isNumber }.prefix(4))
        if field.stringValue != digitsOnly {
            field.stringValue = digitsOnly
        }
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)), control === roomCodeField {
            onJoinRoom()
            return true
        }
        return false
    }
}

private extension NSLayoutConstraint {
    func withPriority(_ priority: NSLayoutConstraint.Priority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
