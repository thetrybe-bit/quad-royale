import AppKit
import CoreGraphics
import CoreImage
import Foundation
import QuartzCore

private func splashCenteredScale(_ scale: CGFloat, bounds: CGRect) -> CATransform3D {
    let cx = bounds.midX
    let cy = bounds.midY
    var t = CATransform3DMakeTranslation(cx, cy, 0.0)
    t = CATransform3DScale(t, scale, scale, 1.0)
    t = CATransform3DTranslate(t, -cx, -cy, 0.0)
    return t
}

private func renderSplashEmblemMask(
    size: CGSize,
    glyphs: [(text: String, center: CGPoint)],
    fontSize: CGFloat,
    strokeWidthPct: CGFloat = 6.0
) -> CGImage? {
    let scale: CGFloat = 2.0
    let pxW = max(1, Int((size.width * scale).rounded()))
    let pxH = max(1, Int((size.height * scale).rounded()))
    let space = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: pxW,
        height: pxH,
        bitsPerComponent: 8,
        bytesPerRow: pxW * 4,
        space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        return nil
    }

    ctx.scaleBy(x: scale, y: scale)
    ctx.setLineJoin(.round)
    ctx.setLineCap(.round)

    let font = NSFont.systemFont(ofSize: fontSize, weight: .black)
    let strokeAttrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .strokeColor: NSColor.white,
        .strokeWidth: NSNumber(value: Double(strokeWidthPct))
    ]
    let fillAttrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: NSColor.white
    ]

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    for item in glyphs {
        let strokeStr = NSAttributedString(string: item.text, attributes: strokeAttrs)
        let fillStr = NSAttributedString(string: item.text, attributes: fillAttrs)
        let sz = fillStr.size()
        let pt = NSPoint(x: item.center.x - sz.width * 0.5, y: item.center.y - sz.height * 0.5)
        // paint-order="stroke fill": rounded stroke first, then crisp fill on top
        strokeStr.draw(at: pt)
        fillStr.draw(at: pt)
    }
    NSGraphicsContext.restoreGraphicsState()
    return ctx.makeImage()
}

// MARK: - Stage 1 Sculpted Monochrome Backdrop, Aura, 2x2 Emblem & 24-deg Glint

@MainActor
private final class SplashLogoBackdropView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.setFillColor(NSColor(hex: 0x050507).cgColor)
        ctx.fill(bounds)

        // Subtle dark vignette matching .splash-vignette (transparent 44% -> rgba(0,0,0,0.72) 100%)
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        let maxR = hypot(bounds.width * 0.5, bounds.height * 0.5)
        let space = CGColorSpaceCreateDeviceRGB()
        let vigColors = [
            NSColor(white: 0.0, alpha: 0.0).cgColor,
            NSColor(white: 0.0, alpha: 0.0).cgColor,
            NSColor(white: 0.0, alpha: 0.72).cgColor
        ] as CFArray
        if let vigGrad = CGGradient(colorsSpace: space, colors: vigColors, locations: [0.0, 0.44, 1.0]) {
            ctx.drawRadialGradient(
                vigGrad,
                startCenter: center,
                startRadius: 0.0,
                endCenter: center,
                endRadius: maxR,
                options: [.drawsAfterEndLocation]
            )
        }
    }
}

@MainActor
private final class SplashAuraView: NSView {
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
        // Exact .splash-aura: radial-gradient(circle, rgba(255,255,255,0.065) 0%, transparent 70%)
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        let radius = min(bounds.width, bounds.height) * 0.5
        let space = CGColorSpaceCreateDeviceRGB()
        let colors = [
            NSColor(white: 1.0, alpha: 0.07).cgColor,
            NSColor(white: 1.0, alpha: 0.025).cgColor,
            NSColor(white: 1.0, alpha: 0.0).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: [0.0, 0.36, 0.70]) {
            ctx.drawRadialGradient(
                grad,
                startCenter: center,
                startRadius: 0.0,
                endCenter: center,
                endRadius: radius,
                options: []
            )
        }
    }
}

@MainActor
private final class SplashEmblemCharView: NSView {
    private let glyphMask: CGImage?
    private let isTopRow: Bool

    init(character: String, fontSize: CGFloat, tileSize: CGSize, isTopRow: Bool) {
        self.isTopRow = isTopRow
        self.glyphMask = renderSplashEmblemMask(
            size: tileSize,
            glyphs: [(text: character, center: CGPoint(x: tileSize.width * 0.5, y: tileSize.height * 0.5))],
            fontSize: fontSize
        )
        super.init(frame: NSRect(origin: .zero, size: tileSize))
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext, let mask = glyphMask else { return }
        ctx.saveGState()
        ctx.clip(to: bounds, mask: mask)

        // Vertical sculpted monochrome ink gradient matching #emblemInk (#ffffff -> #f3f5f8 68% -> #d7dde6 100%)
        let space = CGColorSpaceCreateDeviceRGB()
        let colors: CFArray
        let locations: [CGFloat]
        if isTopRow {
            colors = [
                NSColor(hex: 0xFFFFFF).cgColor,
                NSColor(hex: 0xF7F9FB).cgColor
            ] as CFArray
            locations = [0.0, 1.0]
        } else {
            colors = [
                NSColor(hex: 0xF6F8FA).cgColor,
                NSColor(hex: 0xF3F5F8).cgColor,
                NSColor(hex: 0xD7DDE6).cgColor
            ] as CFArray
            locations = [0.0, 0.36, 1.0]
        }
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: locations) {
            // Non-flipped AppKit CG coordinates: maxY is top, minY is bottom
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: bounds.maxY),
                end: CGPoint(x: 0.0, y: bounds.minY),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
            )
        }
        ctx.restoreGState()
    }
}

@MainActor
private final class SplashEmblemGlintOverlayView: NSView {
    private let maskLayer = CALayer()
    private let glintLayer = CAGradientLayer()

    init(size: CGSize, combinedMask: CGImage?) {
        super.init(frame: NSRect(origin: .zero, size: size))
        let hostLayer = CALayer()
        hostLayer.masksToBounds = false
        self.layer = hostLayer
        self.wantsLayer = true

        maskLayer.contents = combinedMask
        maskLayer.contentsScale = 2.0
        maskLayer.frame = CGRect(origin: .zero, size: size)
        hostLayer.mask = maskLayer

        // Exact #emblemGlintGrad & .emblem-glint-rect (24 deg clockwise diagonal white beam)
        glintLayer.colors = [
            NSColor(white: 1.0, alpha: 0.0).cgColor,
            NSColor(white: 1.0, alpha: 0.95).cgColor,
            NSColor(white: 1.0, alpha: 0.0).cgColor
        ]
        glintLayer.locations = [0.0, 0.5, 1.0]
        glintLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
        glintLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
        glintLayer.bounds = CGRect(x: 0.0, y: 0.0, width: 88.0, height: 320.0)
        glintLayer.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        glintLayer.position = CGPoint(x: -115.0, y: size.height * 0.5)
        // Non-flipped CoreAnimation: negative Z rotation tilts clockwise matching CSS rotate(24deg)
        glintLayer.transform = CATransform3DMakeRotation(CGFloat(-24.0 * Double.pi / 180.0), 0.0, 0.0, 1.0)
        glintLayer.opacity = 0.0
        hostLayer.addSublayer(glintLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        maskLayer.frame = bounds
        CATransaction.commit()
    }

    func playSweep(delay: CFTimeInterval = 0.44, duration: CFTimeInterval = 0.54) {
        glintLayer.removeAllAnimations()
        let startTime = CACurrentMediaTime() + delay

        let sweep = CABasicAnimation(keyPath: "position.x")
        sweep.fromValue = CGFloat(-115.0)
        sweep.toValue = CGFloat(bounds.width + 115.0)

        let opacity = CAKeyframeAnimation(keyPath: "opacity")
        opacity.values = [0.0, 0.92, 0.92, 0.0]
        opacity.keyTimes = [0.0, 0.2, 0.8, 1.0]

        let group = CAAnimationGroup()
        group.animations = [sweep, opacity]
        group.beginTime = startTime
        group.duration = duration
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        group.fillMode = .backwards
        group.isRemovedOnCompletion = true
        glintLayer.add(group, forKey: "emblemGlintSweep")
    }

    func stopAnimations() {
        glintLayer.removeAllAnimations()
    }
}

// MARK: - Stage 2 Blurred Backdrop, Contain Poster, Flash Burst & Gold Bar

@MainActor
private final class SplashLoadingBackdropView: NSView {
    private var blurredImage: NSImage?
    private weak var lastSourceImage: NSImage?
    private let ciContext = CIContext(options: nil)

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setSourceImage(_ img: NSImage?) {
        if let img, let prev = lastSourceImage, img === prev, blurredImage != nil {
            return
        }
        lastSourceImage = img
        guard let img, let cgImg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            blurredImage = img
            needsDisplay = true
            return
        }
        let ciInput = CIImage(cgImage: cgImg)
        let blurred = ciInput
            .clampedToExtent()
            .applyingGaussianBlur(sigma: 22.0)
            .cropped(to: ciInput.extent)
        if let outCG = ciContext.createCGImage(blurred, from: ciInput.extent) {
            blurredImage = NSImage(cgImage: outCG, size: img.size)
        } else {
            blurredImage = img
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let space = CGColorSpaceCreateDeviceRGB()

        // Base warm dark gradient matching .splash-stage-loading
        let bgColors = [
            NSColor(hex: 0x4B2220).cgColor,
            NSColor(hex: 0x2B1511).cgColor,
            NSColor(hex: 0x110906).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: bgColors, locations: [0.0, 0.54, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: bounds.height),
                end: CGPoint(x: 0.0, y: 0.0),
                options: []
            )
        }

        // Blurred cover background matching .splash-loading-bg (brightness 0.58)
        if let img = blurredImage,
           img.size.width > 1.0, img.size.height > 1.0,
           bounds.width > 1.0, bounds.height > 1.0 {
            let scale = max(bounds.width / img.size.width, bounds.height / img.size.height) * 1.08
            let drawW = img.size.width * scale
            let drawH = img.size.height * scale
            let drawRect = NSRect(
                x: (bounds.width - drawW) * 0.5,
                y: (bounds.height - drawH) * 0.5,
                width: drawW,
                height: drawH
            )
            img.draw(in: drawRect, from: .zero, operation: .sourceOver, fraction: 0.58)
        }

        // Scrim matching .splash-loading-bg::after
        let scrimColors = [
            NSColor(srgbRed: 8.0 / 255.0, green: 4.0 / 255.0, blue: 3.0 / 255.0, alpha: 0.96).cgColor,
            NSColor(srgbRed: 12.0 / 255.0, green: 6.0 / 255.0, blue: 4.0 / 255.0, alpha: 0.86).cgColor,
            NSColor(srgbRed: 16.0 / 255.0, green: 8.0 / 255.0, blue: 5.0 / 255.0, alpha: 0.08).cgColor,
            NSColor(srgbRed: 20.0 / 255.0, green: 8.0 / 255.0, blue: 6.0 / 255.0, alpha: 0.25).cgColor
        ] as CFArray
        // Non-flipped CG: y=0 is bottom (100% in CSS), y=height is top (0% in CSS)
        if let scrimGrad = CGGradient(colorsSpace: space, colors: scrimColors, locations: [0.0, 0.16, 0.45, 1.0]) {
            ctx.drawLinearGradient(
                scrimGrad,
                start: CGPoint(x: 0.0, y: 0.0),
                end: CGPoint(x: 0.0, y: bounds.height),
                options: []
            )
        }
    }
}

@MainActor
private final class SplashAspectContainPosterView: NSView {
    private let edgeMaskLayer = CAGradientLayer()

    var image: NSImage? {
        didSet { needsDisplay = true }
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        // Exact .splash-loading-art edge mask: top 5% fade, bottom 9% fade
        edgeMaskLayer.colors = [
            NSColor(white: 0.0, alpha: 0.0).cgColor,
            NSColor(white: 0.0, alpha: 1.0).cgColor,
            NSColor(white: 0.0, alpha: 1.0).cgColor,
            NSColor(white: 0.0, alpha: 0.0).cgColor
        ]
        edgeMaskLayer.locations = [0.0, 0.09, 0.95, 1.0]
        edgeMaskLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
        edgeMaskLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
        layer?.mask = edgeMaskLayer
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if layer?.mask !== edgeMaskLayer {
            layer?.mask = edgeMaskLayer
        }
        edgeMaskLayer.frame = bounds
        CATransaction.commit()
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let img = image,
              img.size.width > 1.0, img.size.height > 1.0,
              bounds.width > 1.0, bounds.height > 1.0 else {
            return
        }
        // Exact object-fit: contain; object-position: center center (preserves all characters & embedded emblem)
        let scale = min(bounds.width / img.size.width, bounds.height / img.size.height)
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
}

@MainActor
private final class SplashLoadingFlashView: NSView {
    private let gradLayer = CAGradientLayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let hostLayer = CALayer()
        hostLayer.opacity = 0.0
        self.layer = hostLayer
        self.wantsLayer = true

        // Exact .splash-loading-flash radial burst via GPU-native CAGradientLayer (immune to zero-alpha draw() skip)
        gradLayer.type = .radial
        gradLayer.colors = [
            NSColor(srgbRed: 1.0, green: 245.0 / 255.0, blue: 200.0 / 255.0, alpha: 0.76).cgColor,
            NSColor(srgbRed: 251.0 / 255.0, green: 191.0 / 255.0, blue: 36.0 / 255.0, alpha: 0.26).cgColor,
            NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.0).cgColor
        ]
        gradLayer.locations = [0.0, 0.45, 1.0]
        gradLayer.startPoint = CGPoint(x: 0.5, y: 0.5)
        gradLayer.endPoint = CGPoint(x: 1.0, y: 1.0)
        hostLayer.addSublayer(gradLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let side = max(bounds.width, bounds.height) * 1.48
        // CSS 50% 34% from top = 66% from bottom in non-flipped AppKit coordinates
        gradLayer.frame = CGRect(
            x: bounds.midX - side * 0.5,
            y: bounds.height * 0.66 - side * 0.5,
            width: side,
            height: side
        )
        CATransaction.commit()
    }

    func playFlashBurst() {
        guard let flayer = layer else { return }
        flayer.removeAllAnimations()
        flayer.opacity = 0.0
        let b = bounds

        let op = CABasicAnimation(keyPath: "opacity")
        op.fromValue = 1.0
        op.toValue = 0.0

        let sc = CABasicAnimation(keyPath: "transform")
        sc.fromValue = NSValue(caTransform3D: splashCenteredScale(0.92, bounds: b))
        sc.toValue = NSValue(caTransform3D: splashCenteredScale(1.16, bounds: b))

        let group = CAAnimationGroup()
        group.animations = [op, sc]
        group.duration = 0.42
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        group.isRemovedOnCompletion = true
        flayer.add(group, forKey: "loadingFlashBurst")
    }
}

@MainActor
private final class SplashBottomScrimView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let space = CGColorSpaceCreateDeviceRGB()
        // Exact .splash-progress-wrap background gradient (bottom dark -> top transparent)
        let colors = [
            NSColor(srgbRed: 8.0 / 255.0, green: 4.0 / 255.0, blue: 3.0 / 255.0, alpha: 0.94).cgColor,
            NSColor(srgbRed: 10.0 / 255.0, green: 5.0 / 255.0, blue: 3.0 / 255.0, alpha: 0.78).cgColor,
            NSColor(srgbRed: 12.0 / 255.0, green: 6.0 / 255.0, blue: 4.0 / 255.0, alpha: 0.0).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: [0.0, 0.62, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: 0.0),
                end: CGPoint(x: 0.0, y: bounds.height),
                options: []
            )
        }
    }
}

@MainActor
private final class SplashGoldBarFillView: NSView {
    private let gradLayer = CAGradientLayer()
    private let topHighlightLayer = CALayer()
    private let tipGlowLayer = CAGradientLayer()
    private let sheenLayer = CAGradientLayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let hostLayer = CALayer()
        hostLayer.cornerRadius = 6.0
        hostLayer.masksToBounds = true
        self.layer = hostLayer
        self.wantsLayer = true

        // Exact .splash-progress-fill: 180deg vertical gold gradient (#fef08a 0% -> #facc15 42% -> #d97706 100%)
        gradLayer.colors = [
            NSColor(hex: 0xFEF08A).cgColor,
            NSColor(hex: 0xFACC15).cgColor,
            NSColor(hex: 0xD97706).cgColor
        ]
        gradLayer.locations = [0.0, 0.42, 1.0]
        // Non-flipped CALayer: y=1 is top, y=0 is bottom
        gradLayer.startPoint = CGPoint(x: 0.5, y: 1.0)
        gradLayer.endPoint = CGPoint(x: 0.5, y: 0.0)
        gradLayer.cornerRadius = 6.0
        hostLayer.addSublayer(gradLayer)

        // inset 0 1px 0 rgba(255, 255, 255, 0.75)
        topHighlightLayer.backgroundColor = NSColor(white: 1.0, alpha: 0.72).cgColor
        hostLayer.addSublayer(topHighlightLayer)

        // Bright white leading edge glow
        tipGlowLayer.colors = [
            NSColor(white: 1.0, alpha: 0.0).cgColor,
            NSColor(white: 1.0, alpha: 0.78).cgColor
        ]
        tipGlowLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
        tipGlowLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
        hostLayer.addSublayer(tipGlowLayer)

        // Moving white sheen matching .splash-progress-fill::after (splashBarSheen 1.1s linear infinite)
        sheenLayer.colors = [
            NSColor(white: 1.0, alpha: 0.0).cgColor,
            NSColor(white: 1.0, alpha: 0.55).cgColor,
            NSColor(white: 1.0, alpha: 0.0).cgColor
        ]
        sheenLayer.locations = [0.0, 0.5, 1.0]
        sheenLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
        sheenLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
        hostLayer.addSublayer(sheenLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradLayer.frame = bounds
        topHighlightLayer.frame = CGRect(x: 0.0, y: max(0.0, bounds.height - 1.5), width: bounds.width, height: 1.2)
        let tipW: CGFloat = min(10.0, bounds.width)
        tipGlowLayer.frame = CGRect(x: max(0.0, bounds.width - tipW), y: 0.0, width: tipW, height: bounds.height)
        sheenLayer.bounds = CGRect(x: 0.0, y: 0.0, width: 96.0, height: bounds.height)
        sheenLayer.position = CGPoint(x: -60.0, y: bounds.height * 0.5)
        CATransaction.commit()
    }

    func startSheen() {
        sheenLayer.removeAllAnimations()
        let anim = CABasicAnimation(keyPath: "position.x")
        anim.fromValue = CGFloat(-60.0)
        anim.toValue = CGFloat(480.0)
        anim.duration = 1.1
        anim.repeatCount = .infinity
        anim.timingFunction = CAMediaTimingFunction(name: .linear)
        sheenLayer.add(anim, forKey: "splashBarSheen")
    }

    func stopSheen() {
        sheenLayer.removeAllAnimations()
    }
}

// MARK: - 2-Stage Fullscreen Opening Splash Overlay (1:1 Web Original Parity, Strictly Zero Skip)

@MainActor
final class SplashOverlayView: NSView {
    // 100% exact copy of SPLASH_TIPS from client/main.ts (no extra prefixes)
    private static let tacticalTips: [String] = [
        "隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击",
        "布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺",
        "舞王僵尸落地就会召唤 3 只削弱野狗",
        "社团侦察机飞过河道可自动反隐排雷",
        "电磁脉冲弹即使看不见地刺也能盲扫排雷",
        "野狗血薄但攻速极快，适合低费拉扯与切后排"
    ]

    // Stage 1: Supercell-style Sculpted Monochrome 2x2 Emblem ("野 狗 / 战 争")
    private let logoStageView = NSView()
    private let logoBackdrop = SplashLogoBackdropView(frame: .zero)
    private let logoAuraView = SplashAuraView(frame: .zero)
    private let emblemStageView = NSView()
    private var emblemCharViews: [SplashEmblemCharView] = []
    private let emblemGlintOverlay: SplashEmblemGlintOverlayView

    // Stage 2: Clean Key-Art Loading Screen + Flash Burst + Original Copy ("正在载入竞技场")
    private let loadingStageView = NSView()
    private let loadingBackdrop = SplashLoadingBackdropView(frame: .zero)
    private let posterWrapView = NSView()
    private let posterImageView = SplashAspectContainPosterView(frame: .zero)
    private let loadingFlashView = SplashLoadingFlashView(frame: .zero)
    private let bottomScrimView = SplashBottomScrimView(frame: .zero)
    private let progressStatusLabel = NSTextField(labelWithString: "正在载入竞技场")
    private let progressPctLabel = NSTextField(labelWithString: "0%")
    private let progressTrack = NSView()
    private let progressInnerTrack = NSView()
    private let progressFill = SplashGoldBarFillView(frame: .zero)
    private let tipLabel = NSTextField(wrappingLabelWithString: "")
    private var progressWidthConstraint: NSLayoutConstraint?
    private var lastProgressFraction: Double = 0.0

    override init(frame frameRect: NSRect) {
        let stageSide: CGFloat = 212.0
        let scale = stageSide / 220.0
        let fontSize: CGFloat = 92.0 * scale
        // Exact 2x2 SVG coordinates (60,61), (160,61), (60,160), (160,160) converted to non-flipped CG
        let centers: [(String, CGPoint, Bool)] = [
            ("野", CGPoint(x: 60.0 * scale, y: stageSide - 61.0 * scale), true),
            ("狗", CGPoint(x: 160.0 * scale, y: stageSide - 61.0 * scale), true),
            ("战", CGPoint(x: 60.0 * scale, y: stageSide - 160.0 * scale), false),
            ("争", CGPoint(x: 160.0 * scale, y: stageSide - 160.0 * scale), false)
        ]
        let combinedMask = renderSplashEmblemMask(
            size: CGSize(width: stageSide, height: stageSide),
            glyphs: centers.map { (text: $0.0, center: $0.1) },
            fontSize: fontSize
        )
        self.emblemGlintOverlay = SplashEmblemGlintOverlayView(
            size: CGSize(width: stageSide, height: stageSide),
            combinedMask: combinedMask
        )
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x050507).cgColor
        setupViews(stageSide: stageSide, fontSize: fontSize, centers: centers)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // Consume all clicks so splash cannot be bypassed or leak clicks to underlying lobby
    override func mouseDown(with event: NSEvent) {}
    override func rightMouseDown(with event: NSEvent) {}

    private func setupViews(stageSide: CGFloat, fontSize: CGFloat, centers: [(String, CGPoint, Bool)]) {
        // Stage 1 container
        logoStageView.translatesAutoresizingMaskIntoConstraints = false
        logoStageView.wantsLayer = true
        logoStageView.layer?.backgroundColor = NSColor(hex: 0x050507).cgColor
        addSubview(logoStageView)

        logoBackdrop.translatesAutoresizingMaskIntoConstraints = false
        logoStageView.addSubview(logoBackdrop)

        logoAuraView.translatesAutoresizingMaskIntoConstraints = false
        logoStageView.addSubview(logoAuraView)

        emblemStageView.translatesAutoresizingMaskIntoConstraints = false
        emblemStageView.wantsLayer = true
        emblemStageView.layer?.masksToBounds = false
        emblemStageView.layer?.shadowColor = NSColor.white.cgColor
        emblemStageView.layer?.shadowOpacity = 0.14
        emblemStageView.layer?.shadowRadius = 18.0
        emblemStageView.layer?.shadowOffset = .zero
        logoStageView.addSubview(emblemStageView)

        let tileSide: CGFloat = 116.0
        for (ch, center, isTop) in centers {
            let charView = SplashEmblemCharView(
                character: ch,
                fontSize: fontSize,
                tileSize: CGSize(width: tileSide, height: tileSide),
                isTopRow: isTop
            )
            charView.frame = NSRect(
                x: center.x - tileSide * 0.5,
                y: center.y - tileSide * 0.5,
                width: tileSide,
                height: tileSide
            )
            emblemStageView.addSubview(charView)
            emblemCharViews.append(charView)
        }

        emblemGlintOverlay.frame = NSRect(x: 0.0, y: 0.0, width: stageSide, height: stageSide)
        emblemStageView.addSubview(emblemGlintOverlay)

        // Stage 2 container (Clean poster + white-gold entry flash + original bottom progress area)
        loadingStageView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.wantsLayer = true
        loadingStageView.isHidden = true
        addSubview(loadingStageView)

        loadingBackdrop.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.addSubview(loadingBackdrop)

        posterWrapView.translatesAutoresizingMaskIntoConstraints = false
        posterWrapView.wantsLayer = true
        posterWrapView.layer?.masksToBounds = true
        loadingStageView.addSubview(posterWrapView)

        posterImageView.translatesAutoresizingMaskIntoConstraints = false
        posterWrapView.addSubview(posterImageView)

        bottomScrimView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.addSubview(bottomScrimView)

        let textShadow = NSShadow()
        textShadow.shadowColor = NSColor(white: 0.0, alpha: 0.85)
        textShadow.shadowBlurRadius = 4.0
        textShadow.shadowOffset = NSSize(width: 0.0, height: -1.0)

        progressStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        progressStatusLabel.font = NSFont.systemFont(ofSize: 12.0, weight: .bold)
        progressStatusLabel.textColor = NSColor(srgbRed: 1.0, green: 241.0 / 255.0, blue: 214.0 / 255.0, alpha: 0.90)
        progressStatusLabel.shadow = textShadow
        progressStatusLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        loadingStageView.addSubview(progressStatusLabel)

        let pctShadow = NSShadow()
        pctShadow.shadowColor = NSColor(hex: 0xF59E0B, alpha: 0.45)
        pctShadow.shadowBlurRadius = 6.0
        pctShadow.shadowOffset = NSSize(width: 0.0, height: -1.0)

        progressPctLabel.translatesAutoresizingMaskIntoConstraints = false
        progressPctLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .heavy)
        progressPctLabel.textColor = NSColor(hex: 0xFDE047)
        progressPctLabel.alignment = .right
        progressPctLabel.shadow = pctShadow
        progressPctLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        loadingStageView.addSubview(progressPctLabel)

        progressTrack.translatesAutoresizingMaskIntoConstraints = false
        progressTrack.wantsLayer = true
        progressTrack.layer?.backgroundColor = NSColor(srgbRed: 16.0 / 255.0, green: 9.0 / 255.0, blue: 6.0 / 255.0, alpha: 0.92).cgColor
        progressTrack.layer?.cornerRadius = 9.0
        progressTrack.layer?.borderWidth = 1.5
        progressTrack.layer?.borderColor = NSColor(srgbRed: 251.0 / 255.0, green: 191.0 / 255.0, blue: 36.0 / 255.0, alpha: 0.42).cgColor
        progressTrack.layer?.shadowColor = NSColor.black.cgColor
        progressTrack.layer?.shadowOpacity = 0.65
        progressTrack.layer?.shadowRadius = 10.0
        progressTrack.layer?.shadowOffset = CGSize(width: 0.0, height: -4.0)
        loadingStageView.addSubview(progressTrack)

        progressInnerTrack.translatesAutoresizingMaskIntoConstraints = false
        progressInnerTrack.wantsLayer = true
        progressInnerTrack.layer?.cornerRadius = 6.0
        progressInnerTrack.layer?.masksToBounds = true
        progressTrack.addSubview(progressInnerTrack)

        progressFill.translatesAutoresizingMaskIntoConstraints = false
        progressFill.isHidden = true
        progressInnerTrack.addSubview(progressFill)

        let fillW = progressFill.widthAnchor.constraint(equalTo: progressInnerTrack.widthAnchor, multiplier: 0.02)
        self.progressWidthConstraint = fillW

        tipLabel.translatesAutoresizingMaskIntoConstraints = false
        tipLabel.font = NSFont.systemFont(ofSize: 12.0, weight: .medium)
        tipLabel.textColor = NSColor(srgbRed: 245.0 / 255.0, green: 232.0 / 255.0, blue: 214.0 / 255.0, alpha: 0.78)
        tipLabel.alignment = .center
        tipLabel.maximumNumberOfLines = 3
        tipLabel.shadow = textShadow
        tipLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        loadingStageView.addSubview(tipLabel)

        // Entry flash overlay on top of poster & progress wrap (z-index: 4 matching .splash-loading-flash)
        loadingFlashView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.addSubview(loadingFlashView)

        NSLayoutConstraint.activate([
            logoStageView.topAnchor.constraint(equalTo: topAnchor),
            logoStageView.bottomAnchor.constraint(equalTo: bottomAnchor),
            logoStageView.leadingAnchor.constraint(equalTo: leadingAnchor),
            logoStageView.trailingAnchor.constraint(equalTo: trailingAnchor),

            logoBackdrop.topAnchor.constraint(equalTo: logoStageView.topAnchor),
            logoBackdrop.bottomAnchor.constraint(equalTo: logoStageView.bottomAnchor),
            logoBackdrop.leadingAnchor.constraint(equalTo: logoStageView.leadingAnchor),
            logoBackdrop.trailingAnchor.constraint(equalTo: logoStageView.trailingAnchor),

            logoAuraView.centerXAnchor.constraint(equalTo: logoStageView.centerXAnchor),
            logoAuraView.centerYAnchor.constraint(equalTo: logoStageView.centerYAnchor),
            logoAuraView.widthAnchor.constraint(equalToConstant: 340),
            logoAuraView.heightAnchor.constraint(equalToConstant: 340),

            emblemStageView.centerXAnchor.constraint(equalTo: logoStageView.centerXAnchor),
            emblemStageView.centerYAnchor.constraint(equalTo: logoStageView.centerYAnchor),
            emblemStageView.widthAnchor.constraint(equalToConstant: stageSide),
            emblemStageView.heightAnchor.constraint(equalToConstant: stageSide),

            loadingStageView.topAnchor.constraint(equalTo: topAnchor),
            loadingStageView.bottomAnchor.constraint(equalTo: bottomAnchor),
            loadingStageView.leadingAnchor.constraint(equalTo: leadingAnchor),
            loadingStageView.trailingAnchor.constraint(equalTo: trailingAnchor),

            loadingBackdrop.topAnchor.constraint(equalTo: loadingStageView.topAnchor),
            loadingBackdrop.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor),
            loadingBackdrop.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            loadingBackdrop.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor),

            posterWrapView.topAnchor.constraint(equalTo: loadingStageView.topAnchor),
            posterWrapView.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            posterWrapView.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor),
            posterWrapView.bottomAnchor.constraint(equalTo: progressStatusLabel.topAnchor, constant: -10),

            posterImageView.topAnchor.constraint(equalTo: posterWrapView.topAnchor),
            posterImageView.bottomAnchor.constraint(equalTo: posterWrapView.bottomAnchor),
            posterImageView.leadingAnchor.constraint(equalTo: posterWrapView.leadingAnchor),
            posterImageView.trailingAnchor.constraint(equalTo: posterWrapView.trailingAnchor),

            bottomScrimView.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            bottomScrimView.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor),
            bottomScrimView.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor),
            bottomScrimView.topAnchor.constraint(equalTo: progressStatusLabel.topAnchor, constant: -28),

            tipLabel.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor, constant: -26),
            tipLabel.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor, constant: 24),
            tipLabel.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor, constant: -24),
            tipLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 30),

            progressTrack.bottomAnchor.constraint(equalTo: tipLabel.topAnchor, constant: -9),
            progressTrack.centerXAnchor.constraint(equalTo: loadingStageView.centerXAnchor),
            progressTrack.widthAnchor.constraint(lessThanOrEqualToConstant: 448),
            progressTrack.leadingAnchor.constraint(greaterThanOrEqualTo: loadingStageView.leadingAnchor, constant: 26),
            progressTrack.trailingAnchor.constraint(lessThanOrEqualTo: loadingStageView.trailingAnchor, constant: -26),
            progressTrack.widthAnchor.constraint(equalTo: loadingStageView.widthAnchor, constant: -52).withSplashPriority(.defaultHigh),
            progressTrack.heightAnchor.constraint(equalToConstant: 18),

            progressInnerTrack.topAnchor.constraint(equalTo: progressTrack.topAnchor, constant: 3),
            progressInnerTrack.bottomAnchor.constraint(equalTo: progressTrack.bottomAnchor, constant: -3),
            progressInnerTrack.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor, constant: 3),
            progressInnerTrack.trailingAnchor.constraint(equalTo: progressTrack.trailingAnchor, constant: -3),

            progressFill.topAnchor.constraint(equalTo: progressInnerTrack.topAnchor),
            progressFill.bottomAnchor.constraint(equalTo: progressInnerTrack.bottomAnchor),
            progressFill.leadingAnchor.constraint(equalTo: progressInnerTrack.leadingAnchor),
            fillW,

            progressStatusLabel.bottomAnchor.constraint(equalTo: progressTrack.topAnchor, constant: -9),
            progressStatusLabel.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor, constant: 2),

            progressPctLabel.centerYAnchor.constraint(equalTo: progressStatusLabel.centerYAnchor),
            progressPctLabel.trailingAnchor.constraint(equalTo: progressTrack.trailingAnchor, constant: -2),

            loadingFlashView.topAnchor.constraint(equalTo: loadingStageView.topAnchor),
            loadingFlashView.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor),
            loadingFlashView.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            loadingFlashView.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor)
        ])
    }

    func beginStage1Logo(posterImage: NSImage?) {
        loadingBackdrop.setSourceImage(posterImage)
        posterImageView.image = posterImage
        progressStatusLabel.stringValue = "正在载入竞技场"

        alphaValue = 1.0
        isHidden = false
        logoStageView.isHidden = false
        logoStageView.alphaValue = 1.0
        emblemStageView.alphaValue = 1.0
        logoAuraView.alphaValue = 1.0
        loadingStageView.isHidden = true
        loadingStageView.alphaValue = 0.0
        progressFill.stopSheen()
        tipLabel.stringValue = Self.tacticalTips.randomElement() ?? Self.tacticalTips[0]
        updateProgress(fraction: 0.0)

        layoutSubtreeIfNeeded()
        let now = CACurrentMediaTime()

        // 1. Slow cinema drift on 2x2 emblem stage (scale 1.0 -> 1.065 over 2.0s)
        if let stageLayer = emblemStageView.layer {
            stageLayer.removeAllAnimations()
            let b = emblemStageView.bounds
            let drift = CABasicAnimation(keyPath: "transform")
            drift.fromValue = NSValue(caTransform3D: CATransform3DIdentity)
            drift.toValue = NSValue(caTransform3D: splashCenteredScale(1.065, bounds: b))
            drift.duration = 2.0
            drift.timingFunction = CAMediaTimingFunction(controlPoints: 0.25, 0.1, 0.25, 1.0)
            drift.fillMode = .forwards
            drift.isRemovedOnCompletion = false
            stageLayer.add(drift, forKey: "emblemCinemaDrift")
        }

        // 2. Staggered 4-char elastic punch (c1..c4 delays: 20, 120, 220, 340 ms; 190ms spring punch)
        let delays: [CFTimeInterval] = [0.02, 0.12, 0.22, 0.34]
        for (idx, charView) in emblemCharViews.enumerated() {
            guard let cLayer = charView.layer else { continue }
            cLayer.removeAllAnimations()
            cLayer.opacity = 1.0
            let b = charView.bounds

            let scaleAnim = CAKeyframeAnimation(keyPath: "transform")
            scaleAnim.values = [
                NSValue(caTransform3D: splashCenteredScale(1.52, bounds: b)),
                NSValue(caTransform3D: splashCenteredScale(0.955, bounds: b)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            scaleAnim.keyTimes = [0.0, 0.68, 1.0]

            let opAnim = CAKeyframeAnimation(keyPath: "opacity")
            opAnim.values = [0.0, 1.0, 1.0]
            opAnim.keyTimes = [0.0, 0.68, 1.0]

            let group = CAAnimationGroup()
            group.animations = [scaleAnim, opAnim]
            group.beginTime = now + (idx < delays.count ? delays[idx] : 0.34)
            group.duration = 0.19
            group.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.0, 0.3, 1.0)
            group.fillMode = .backwards
            group.isRemovedOnCompletion = true
            cLayer.add(group, forKey: "emblemCharPunch")
        }

        // 3. Soft cool-white radial aura bloom (delay 420ms, duration 650ms)
        if let auraLayer = logoAuraView.layer {
            auraLayer.removeAllAnimations()
            auraLayer.opacity = 1.0
            let b = logoAuraView.bounds

            let opAnim = CABasicAnimation(keyPath: "opacity")
            opAnim.fromValue = 0.0
            opAnim.toValue = 1.0

            let scAnim = CABasicAnimation(keyPath: "transform")
            scAnim.fromValue = NSValue(caTransform3D: splashCenteredScale(0.75, bounds: b))
            scAnim.toValue = NSValue(caTransform3D: CATransform3DIdentity)

            let group = CAAnimationGroup()
            group.animations = [opAnim, scAnim]
            group.beginTime = now + 0.42
            group.duration = 0.65
            group.timingFunction = CAMediaTimingFunction(name: .easeOut)
            group.fillMode = .backwards
            group.isRemovedOnCompletion = true
            auraLayer.add(group, forKey: "splashAuraBloom")
        }

        // 4. 24-deg diagonal white glint sweeping strictly across the 4 glyphs (delay 440ms, duration 540ms)
        emblemGlintOverlay.playSweep(delay: 0.44, duration: 0.54)
    }

    func beginStage1Blackout() {
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.24
            emblemStageView.animator().alphaValue = 0.0
            logoAuraView.animator().alphaValue = 0.0
        }
    }

    func enterStage2Loading(fraction: Double) {
        logoStageView.isHidden = true
        emblemGlintOverlay.stopAnimations()
        loadingStageView.isHidden = false
        loadingStageView.alphaValue = 0.0
        progressStatusLabel.stringValue = "正在载入竞技场"
        updateProgress(fraction: fraction)

        layoutSubtreeIfNeeded()

        // Smooth stage settle matching .splash-stage-loading.active (opacity 140ms, scale 1.045 -> 1.0 over 320ms)
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.14
            loadingStageView.animator().alphaValue = 1.0
        }
        if let stageLayer = loadingStageView.layer {
            stageLayer.removeAllAnimations()
            let b = loadingStageView.bounds
            let settle = CABasicAnimation(keyPath: "transform")
            settle.fromValue = NSValue(caTransform3D: splashCenteredScale(1.045, bounds: b))
            settle.toValue = NSValue(caTransform3D: CATransform3DIdentity)
            settle.duration = 0.32
            settle.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1.0, 0.36, 1.0)
            stageLayer.add(settle, forKey: "loadingStageSettle")
        }

        // Entry white-gold flash burst matching .splash-loading-flash (420ms ease-out)
        loadingFlashView.playFlashBurst()

        // Gentle poster zoom matching loadingArtZoom (1.0 -> 1.045 over 2.9s)
        if let artLayer = posterImageView.layer {
            artLayer.removeAllAnimations()
            let b = posterImageView.bounds
            let zoom = CABasicAnimation(keyPath: "transform")
            zoom.fromValue = NSValue(caTransform3D: CATransform3DIdentity)
            zoom.toValue = NSValue(caTransform3D: splashCenteredScale(1.045, bounds: b))
            zoom.duration = 2.9
            zoom.timingFunction = CAMediaTimingFunction(name: .easeOut)
            zoom.fillMode = .forwards
            zoom.isRemovedOnCompletion = false
            artLayer.add(zoom, forKey: "loadingArtZoom")
        }

        progressFill.startSheen()
    }

    func triggerBarkPunch() {
        guard !loadingStageView.isHidden, let wrapLayer = posterWrapView.layer else { return }
        let b = posterWrapView.bounds
        let punch = CAKeyframeAnimation(keyPath: "transform")
        punch.values = [
            NSValue(caTransform3D: CATransform3DIdentity),
            NSValue(caTransform3D: splashCenteredScale(1.028, bounds: b)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        punch.keyTimes = [0.0, 0.45, 1.0]
        punch.duration = 0.36
        punch.timingFunction = CAMediaTimingFunction(controlPoints: 0.34, 1.4, 0.64, 1.0)
        wrapLayer.add(punch, forKey: "posterBarkPunch")
    }

    func updateProgress(fraction: Double) {
        let clamped = max(0.0, min(1.0, fraction))
        // Keep left status label strictly fixed to original Web copy ("正在载入竞技场")
        let pct = Int((clamped * 100.0).rounded())
        progressPctLabel.stringValue = "\(pct)%"

        if clamped <= 0.002 {
            progressFill.isHidden = true
            lastProgressFraction = 0.0
            return
        }
        progressFill.isHidden = false
        let mult = max(0.02, min(1.0, clamped))
        if abs(mult - lastProgressFraction) > 0.004 {
            lastProgressFraction = mult
            progressWidthConstraint?.isActive = false
            let nextC = progressFill.widthAnchor.constraint(equalTo: progressInnerTrack.widthAnchor, multiplier: CGFloat(mult))
            nextC.isActive = true
            progressWidthConstraint = nextC
        }
    }

    func resetAnimationsAndHide() {
        isHidden = true
        alphaValue = 1.0
        emblemStageView.layer?.removeAllAnimations()
        logoAuraView.layer?.removeAllAnimations()
        for cv in emblemCharViews {
            cv.layer?.removeAllAnimations()
        }
        emblemGlintOverlay.stopAnimations()
        loadingStageView.layer?.removeAllAnimations()
        posterWrapView.layer?.removeAllAnimations()
        posterImageView.layer?.removeAllAnimations()
        loadingFlashView.layer?.removeAllAnimations()
        progressFill.stopSheen()
    }

    func fadeOutAndHide(completion: @escaping @MainActor () -> Void) {
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.36
            self.animator().alphaValue = 0.0
        }, completionHandler: {
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.resetAnimationsAndHide()
                completion()
            }
        })
    }
}
