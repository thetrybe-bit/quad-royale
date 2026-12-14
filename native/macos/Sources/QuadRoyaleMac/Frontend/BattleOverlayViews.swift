import AppKit
import CoreGraphics
import Foundation
import QuartzCore

// MARK: - Drag Ghost Card View (Follows Cursor During Hand Card Drag)

@MainActor
final class DragGhostTeardropView: NSView {
    var costText: String = "" {
        didSet { needsDisplay = true }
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
        guard let ctx = NSGraphicsContext.current?.cgContext, bounds.width > 4, bounds.height > 4 else { return }
        let r = bounds.insetBy(dx: 1.5, dy: 1.5)
        let path = CGMutablePath()
        // AppKit non-flipped coords: tip at maxY, base at minY
        path.move(to: CGPoint(x: r.midX, y: r.maxY))
        path.addCurve(
            to: CGPoint(x: r.midX, y: r.minY),
            control1: CGPoint(x: r.maxX + r.width * 0.12, y: r.minY + r.height * 0.45),
            control2: CGPoint(x: r.maxX - r.width * 0.04, y: r.minY)
        )
        path.addCurve(
            to: CGPoint(x: r.midX, y: r.maxY),
            control1: CGPoint(x: r.minX + r.width * 0.04, y: r.minY),
            control2: CGPoint(x: r.minX - r.width * 0.12, y: r.minY + r.height * 0.45)
        )
        path.closeSubpath()

        let space = CGColorSpaceCreateDeviceRGB()
        if let grad = CGGradient(
            colorsSpace: space,
            colors: [NSColor(hex: 0xFF8CFF).cgColor, NSColor(hex: 0x990FA8).cgColor] as CFArray,
            locations: [0.0, 1.0]
        ) {
            ctx.saveGState()
            ctx.addPath(path)
            ctx.clip()
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: r.midX, y: r.maxY),
                end: CGPoint(x: r.midX, y: r.minY),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
            )
            ctx.restoreGState()
        }

        ctx.addPath(path)
        ctx.setStrokeColor(NSColor(hex: 0x1F0A2E).cgColor)
        ctx.setLineWidth(1.6)
        ctx.strokePath()

        if !costText.isEmpty {
            let font = GameFont.display(size: 12.0, fallbackWeight: .heavy)
            let p = NSMutableParagraphStyle()
            p.alignment = .center
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: NSColor.white,
                .strokeColor: NSColor(hex: 0x090F1D),
                .strokeWidth: NSNumber(value: -4.2),
                .paragraphStyle: p
            ]
            let s = costText as NSString
            let sz = s.size(withAttributes: attrs)
            s.draw(
                in: CGRect(x: bounds.minX, y: bounds.midY - sz.height * 0.56, width: bounds.width, height: sz.height + 2),
                withAttributes: attrs
            )
        }
    }
}

@MainActor
final class DragGhostCardView: NSView {
    private let imageView = NSImageView()
    private let costDrop = DragGhostTeardropView(frame: .zero)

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

// MARK: - Pre-Splash & Fatal Asset Fallback Toast Banner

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

// MARK: - Overtime Pulsing Golden Rim Overlay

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

// MARK: - Flying Crown Bezier Trajectory Overlay (Pure Vector CAShapeLayer, 0 Emoji)

@MainActor
final class FlyingCrownOverlayView: NSView {
    private var nextToken: Int = 0
    private var activeLayers: [Int: CALayer] = [:]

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

        // Vector crown silhouette in CoreAnimation layer (non-flipped bottom-left coords)
        let crownLayer = CAShapeLayer()
        crownLayer.frame = CGRect(x: 9, y: 11, width: 26, height: 22)
        let cp = CGMutablePath()
        cp.move(to: CGPoint(x: 2, y: 2))
        cp.addLine(to: CGPoint(x: 0, y: 15))
        cp.addLine(to: CGPoint(x: 8, y: 9))
        cp.addLine(to: CGPoint(x: 13, y: 20))
        cp.addLine(to: CGPoint(x: 18, y: 9))
        cp.addLine(to: CGPoint(x: 26, y: 15))
        cp.addLine(to: CGPoint(x: 24, y: 2))
        cp.closeSubpath()
        crownLayer.path = cp
        crownLayer.fillColor = NSColor(hex: 0xFFE24D).cgColor
        crownLayer.strokeColor = NSColor(hex: 0x0B1220).cgColor
        crownLayer.lineWidth = 1.6
        crownLayer.lineJoin = .round
        badge.addSublayer(crownLayer)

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
