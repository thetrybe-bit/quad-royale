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

// MARK: - 3D Replay Control Bar (1:1 Parity with Web & Windows)

@MainActor
protocol ReplayControlBarDelegate: AnyObject {
    func replayBarDidTogglePause()
    func replayBarDidSelectSpeed(_ speed: Int)
    func replayBarDidFlipViewSide()
    func replayBarDidRequestExit()
}

@MainActor
final class ReplayControlBarView: NSView {
    weak var delegate: ReplayControlBarDelegate?

    private let dockCard = NSView()
    private let badgeLabel = NSTextField(labelWithString: "🎬 3D 战报回放")
    private let timeLabel = NSTextField(labelWithString: "00:00 / 00:00")
    private let statusTag = NSTextField(labelWithString: "播放中")
    private let progressTrack = NSView()
    private let progressFill = NSView()
    private var progressWidthConstraint: NSLayoutConstraint?
    private var lastRatio: Double = 0.02

    private let playPauseBtn: StyledActionButton
    private let speed1Btn: StyledActionButton
    private let speed2Btn: StyledActionButton
    private let speed4Btn: StyledActionButton
    private let flipSideBtn: StyledActionButton
    private let exitBtn: StyledActionButton

    override init(frame frameRect: NSRect) {
        let baseBg = NSColor(hex: 0x1E293B)
        self.playPauseBtn = StyledActionButton(title: "⏸ 暂停", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 8.0)
        self.speed1Btn = StyledActionButton(title: "1×", bgColor: NSColor(hex: 0x7C3AED), fontSize: 11.5, weight: .bold, cornerRadius: 7.0)
        self.speed2Btn = StyledActionButton(title: "2×", bgColor: baseBg, fontSize: 11.5, weight: .bold, cornerRadius: 7.0)
        self.speed4Btn = StyledActionButton(title: "4×", bgColor: baseBg, fontSize: 11.5, weight: .bold, cornerRadius: 7.0)
        self.flipSideBtn = StyledActionButton(title: "🔄 蓝方视角", bgColor: NSColor(hex: 0x0F766E), fontSize: 11.0, cornerRadius: 8.0)
        self.exitBtn = StyledActionButton(title: "退出", bgColor: NSColor(hex: 0x991B1B), fontSize: 11.5, cornerRadius: 8.0)
        super.init(frame: frameRect)
        isHidden = true
        setupViews()
        wireActions()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden else { return nil }
        let local = convert(point, from: superview)
        return dockCard.frame.contains(local) ? super.hitTest(point) : nil
    }

    func applyGlassBlur(_ enabled: Bool) {
        dockCard.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: enabled ? 0.86 : 0.98).cgColor
    }

    private func setupViews() {
        dockCard.translatesAutoresizingMaskIntoConstraints = false
        dockCard.wantsLayer = true
        dockCard.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.88).cgColor
        dockCard.layer?.cornerRadius = 15.0
        dockCard.layer?.borderWidth = 1.0
        dockCard.layer?.borderColor = NSColor(hex: 0xC084FC, alpha: 0.42).cgColor
        addSubview(dockCard)

        badgeLabel.translatesAutoresizingMaskIntoConstraints = false
        badgeLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .heavy)
        badgeLabel.textColor = NSColor(hex: 0xF5D0FE)
        dockCard.addSubview(badgeLabel)

        timeLabel.translatesAutoresizingMaskIntoConstraints = false
        timeLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .bold)
        timeLabel.textColor = .white
        dockCard.addSubview(timeLabel)

        statusTag.translatesAutoresizingMaskIntoConstraints = false
        statusTag.font = NSFont.systemFont(ofSize: 10.5, weight: .bold)
        statusTag.textColor = NSColor(hex: 0xFDE047)
        statusTag.alignment = .right
        dockCard.addSubview(statusTag)

        progressTrack.translatesAutoresizingMaskIntoConstraints = false
        progressTrack.wantsLayer = true
        progressTrack.layer?.backgroundColor = NSColor(hex: 0x1E293B).cgColor
        progressTrack.layer?.cornerRadius = 4.0
        progressTrack.layer?.masksToBounds = true
        dockCard.addSubview(progressTrack)

        progressFill.translatesAutoresizingMaskIntoConstraints = false
        progressFill.wantsLayer = true
        progressFill.layer?.backgroundColor = NSColor(hex: 0xFACC15).cgColor
        progressFill.layer?.cornerRadius = 4.0
        progressTrack.addSubview(progressFill)

        let pWidth = progressFill.widthAnchor.constraint(equalTo: progressTrack.widthAnchor, multiplier: 0.02)
        self.progressWidthConstraint = pWidth

        let speedStack = NSStackView(views: [speed1Btn, speed2Btn, speed4Btn])
        speedStack.orientation = .horizontal
        speedStack.distribution = .fillEqually
        speedStack.spacing = 3

        let btnRow = NSStackView(views: [playPauseBtn, speedStack, flipSideBtn, exitBtn])
        btnRow.translatesAutoresizingMaskIntoConstraints = false
        btnRow.orientation = .horizontal
        btnRow.alignment = .centerY
        btnRow.spacing = 6
        dockCard.addSubview(btnRow)

        playPauseBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        speedStack.widthAnchor.constraint(equalToConstant: 108).isActive = true
        speedStack.heightAnchor.constraint(equalToConstant: 30).isActive = true
        flipSideBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        playPauseBtn.widthAnchor.constraint(equalTo: flipSideBtn.widthAnchor).isActive = true
        exitBtn.widthAnchor.constraint(equalToConstant: 56).isActive = true
        exitBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true

        NSLayoutConstraint.activate([
            dockCard.centerXAnchor.constraint(equalTo: centerXAnchor),
            dockCard.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            dockCard.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            dockCard.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8),
            dockCard.widthAnchor.constraint(lessThanOrEqualToConstant: 484),
            dockCard.widthAnchor.constraint(equalTo: widthAnchor, constant: -16).withSplashPriority(.defaultHigh),
            dockCard.heightAnchor.constraint(equalToConstant: 88),

            badgeLabel.topAnchor.constraint(equalTo: dockCard.topAnchor, constant: 8),
            badgeLabel.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 12),

            timeLabel.centerYAnchor.constraint(equalTo: badgeLabel.centerYAnchor),
            timeLabel.centerXAnchor.constraint(equalTo: dockCard.centerXAnchor),

            statusTag.centerYAnchor.constraint(equalTo: badgeLabel.centerYAnchor),
            statusTag.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -12),

            progressTrack.topAnchor.constraint(equalTo: badgeLabel.bottomAnchor, constant: 7),
            progressTrack.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 12),
            progressTrack.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -12),
            progressTrack.heightAnchor.constraint(equalToConstant: 8),

            progressFill.topAnchor.constraint(equalTo: progressTrack.topAnchor),
            progressFill.bottomAnchor.constraint(equalTo: progressTrack.bottomAnchor),
            progressFill.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor),
            pWidth,

            btnRow.bottomAnchor.constraint(equalTo: dockCard.bottomAnchor, constant: -9),
            btnRow.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 10),
            btnRow.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -10)
        ])
    }

    private func wireActions() {
        playPauseBtn.target = self
        playPauseBtn.action = #selector(onPlayPause)
        speed1Btn.target = self
        speed1Btn.action = #selector(onSpeed1)
        speed2Btn.target = self
        speed2Btn.action = #selector(onSpeed2)
        speed4Btn.target = self
        speed4Btn.action = #selector(onSpeed4)
        flipSideBtn.target = self
        flipSideBtn.action = #selector(onFlipSide)
        exitBtn.target = self
        exitBtn.action = #selector(onExit)
    }

    func update(state: ReplayStateMessage) {
        let curSec = max(0, state.tick / 20)
        let totSec = max(0, state.totalTicks / 20)
        let formatted = String(format: "%02d:%02d / %02d:%02d", curSec / 60, curSec % 60, totSec / 60, totSec % 60)
        if timeLabel.stringValue != formatted {
            timeLabel.stringValue = formatted
        }

        if state.ended {
            playPauseBtn.setButtonTitle("▶ 重播")
            statusTag.stringValue = "已播完"
            statusTag.textColor = NSColor(hex: 0x86EFAC)
        } else if state.paused {
            playPauseBtn.setButtonTitle("▶ 继续")
            statusTag.stringValue = "已暂停"
            statusTag.textColor = NSColor(hex: 0xFDE047)
        } else {
            playPauseBtn.setButtonTitle("⏸ 暂停")
            statusTag.stringValue = "\(state.speed)× 播放中"
            statusTag.textColor = NSColor(hex: 0x7DD3FC)
        }

        flipSideBtn.setButtonTitle(state.viewSide == 0 ? "🔄 蓝方视角" : "🔄 红方视角")
        flipSideBtn.updatePalette(
            bgColor: state.viewSide == 0 ? NSColor(hex: 0x1D4ED8) : NSColor(hex: 0xB91C1C)
        )

        let activeBg = NSColor(hex: 0x7C3AED)
        let inactiveBg = NSColor(hex: 0x1E293B)
        speed1Btn.updatePalette(bgColor: state.speed == 1 ? activeBg : inactiveBg)
        speed2Btn.updatePalette(bgColor: state.speed == 2 ? activeBg : inactiveBg)
        speed4Btn.updatePalette(bgColor: state.speed == 4 ? activeBg : inactiveBg)

        let ratio = state.totalTicks > 0
            ? max(0.015, min(1.0, Double(state.tick) / Double(state.totalTicks)))
            : (state.ended ? 1.0 : 0.015)
        if abs(ratio - lastRatio) > 0.004 {
            lastRatio = ratio
            progressWidthConstraint?.isActive = false
            let nextC = progressFill.widthAnchor.constraint(equalTo: progressTrack.widthAnchor, multiplier: CGFloat(ratio))
            nextC.isActive = true
            progressWidthConstraint = nextC
        }
    }

    @objc private func onPlayPause() { delegate?.replayBarDidTogglePause() }
    @objc private func onSpeed1() { delegate?.replayBarDidSelectSpeed(1) }
    @objc private func onSpeed2() { delegate?.replayBarDidSelectSpeed(2) }
    @objc private func onSpeed4() { delegate?.replayBarDidSelectSpeed(4) }
    @objc private func onFlipSide() { delegate?.replayBarDidFlipViewSide() }
    @objc private func onExit() { delegate?.replayBarDidRequestExit() }
}

// MARK: - Unified Settings & Graphics Modal Popup (Triggered from Lobby "⚙" or Online Pill)

@MainActor
final class GraphicsSettingsModalView: NSView, NSTextFieldDelegate {
    var onSettingsChanged: ((GraphicsQualitySettings) -> Void)?
    var onTrayThemeChanged: ((BattleTrayTheme) -> Void)?
    var onReconnectServer: ((String) -> Void)?
    var onToggleInfiniteElixir: (() -> Void)?
    var onEnterSandboxPreview: (() -> Void)?
    var onClose: (() -> Void)?

    private var settings: GraphicsQualitySettings
    private var trayTheme: BattleTrayTheme
    private var infiniteElixirEnabled: Bool = false
    private let modalCard = NSView()
    private let closeBtn: StyledActionButton

    private let trayWoodBtn: StyledActionButton
    private let trayRoyalBtn: StyledActionButton
    private let trayObsidianBtn: StyledActionButton

    private let presetUltraBtn: StyledActionButton
    private let presetHighBtn: StyledActionButton
    private let presetMediumBtn: StyledActionButton
    private let presetLowBtn: StyledActionButton
    private let presetCustomBtn: StyledActionButton

    private let shadowHighBtn: StyledActionButton
    private let shadowMediumBtn: StyledActionButton
    private let shadowOffBtn: StyledActionButton
    private let aaOnBtn: StyledActionButton
    private let aaOffBtn: StyledActionButton
    private let scale20Btn: StyledActionButton
    private let scale15Btn: StyledActionButton
    private let scale10Btn: StyledActionButton
    private let glassOnBtn: StyledActionButton
    private let glassOffBtn: StyledActionButton
    private let particlesFullBtn: StyledActionButton
    private let particlesReducedBtn: StyledActionButton

    // Server & Debug controls (tucked cleanly inside Settings modal to keep Lobby pure Clash Royale)
    private let serverField = NSTextField()
    private let reconnectBtn: StyledActionButton
    private let lanInfoLabel = NSTextField(labelWithString: "服务端状态：等待连接...")
    private let infiniteToggleBtn: StyledActionButton
    private let sandboxPreviewBtn: StyledActionButton

    init(
        initialSettings: GraphicsQualitySettings,
        initialServer: String = "127.0.0.1:3000",
        initialInfinite: Bool = false,
        initialTrayTheme: BattleTrayTheme = .wood
    ) {
        self.settings = initialSettings
        self.trayTheme = initialTrayTheme
        self.infiniteElixirEnabled = initialInfinite
        let optBg = NSColor(hex: 0x1E293B)
        self.closeBtn = StyledActionButton(title: "完成", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.5, cornerRadius: 8.0)

        self.trayWoodBtn = StyledActionButton(title: "经典橡木", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.trayRoyalBtn = StyledActionButton(title: "皇家钴蓝", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.trayObsidianBtn = StyledActionButton(title: "曜石金边", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)

        self.presetUltraBtn = StyledActionButton(title: "极致", bgColor: optBg, fontSize: 10.5, cornerRadius: 7.0)
        self.presetHighBtn = StyledActionButton(title: "高(默认)", bgColor: NSColor(hex: 0x2563EB), fontSize: 10.5, cornerRadius: 7.0)
        self.presetMediumBtn = StyledActionButton(title: "中", bgColor: optBg, fontSize: 10.5, cornerRadius: 7.0)
        self.presetLowBtn = StyledActionButton(title: "低", bgColor: optBg, fontSize: 10.5, cornerRadius: 7.0)
        self.presetCustomBtn = StyledActionButton(title: "自定义", bgColor: optBg, fontSize: 10.5, cornerRadius: 7.0)

        self.shadowHighBtn = StyledActionButton(title: "高 2048²", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.shadowMediumBtn = StyledActionButton(title: "中 1024²", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.shadowOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.aaOnBtn = StyledActionButton(title: "4× MSAA", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.aaOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.scale20Btn = StyledActionButton(title: "2.0× 原生", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.scale15Btn = StyledActionButton(title: "1.5× 平衡", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.scale10Btn = StyledActionButton(title: "1.0× 流畅", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.glassOnBtn = StyledActionButton(title: "开启", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.glassOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.particlesFullBtn = StyledActionButton(title: "完整 (180)", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)
        self.particlesReducedBtn = StyledActionButton(title: "精简 (60)", bgColor: optBg, fontSize: 11.0, cornerRadius: 7.0)

        self.reconnectBtn = StyledActionButton(title: "重连", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 7.0)
        self.infiniteToggleBtn = StyledActionButton(title: "∞ 无限圣水：关", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.sandboxPreviewBtn = StyledActionButton(title: "🌐 3D 沙盒预览", bgColor: NSColor(hex: 0x0F766E), fontSize: 11.5, cornerRadius: 7.0)

        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x050812, alpha: 0.76).cgColor
        isHidden = true
        serverField.stringValue = initialServer
        setupViews()
        wireActions()
        refreshButtonHighlights()
        updateInfiniteButton()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func dismiss() {
        if window?.firstResponder is NSTextView {
            window?.makeFirstResponder(nil)
        }
        isHidden = true
    }

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        if !modalCard.frame.contains(local) {
            dismiss()
            onClose?()
        }
    }

    func present(
        with current: GraphicsQualitySettings,
        serverAddress: String? = nil,
        infiniteElixir: Bool? = nil,
        trayTheme: BattleTrayTheme? = nil
    ) {
        self.settings = current
        if let addr = serverAddress, !addr.isEmpty {
            serverField.stringValue = addr
        }
        if let inf = infiniteElixir {
            infiniteElixirEnabled = inf
            updateInfiniteButton()
        }
        if let theme = trayTheme {
            self.trayTheme = theme
        }
        refreshButtonHighlights()
        isHidden = false
    }

    func setInfiniteElixir(_ enabled: Bool) {
        infiniteElixirEnabled = enabled
        updateInfiniteButton()
    }

    func updateServerInfo(_ info: ServerInfoResponse?) {
        guard let info else {
            let addr = serverField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            lanInfoLabel.stringValue = "服务端未就绪（请确认 Node 服务端已在 \(addr.isEmpty ? "127.0.0.1:3000" : addr) 启动）"
            return
        }
        let lanText = (info.lanUrls?.first).map { "局域网 \($0)" } ?? "端口 \(info.port)"
        let onlineCount = info.onlinePlayers ?? 0
        let roomsCount = info.activeRooms ?? 0
        lanInfoLabel.stringValue = "服务端就绪 · \(lanText) · 在线 \(onlineCount) 人 · 房间 \(roomsCount)"
    }

    func applyGlassBlur(_ enabled: Bool) {
        modalCard.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: enabled ? 0.95 : 0.99).cgColor
    }

    private func setupViews() {
        modalCard.translatesAutoresizingMaskIntoConstraints = false
        modalCard.wantsLayer = true
        modalCard.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: 0.96).cgColor
        modalCard.layer?.cornerRadius = 18.0
        modalCard.layer?.borderWidth = 1.2
        modalCard.layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        addSubview(modalCard)

        let titleLbl = NSTextField(labelWithString: "⚙️ 设置、联机与画质")
        titleLbl.translatesAutoresizingMaskIntoConstraints = false
        titleLbl.font = GameFont.display(size: 16.5, fallbackWeight: .heavy)
        titleLbl.textColor = .white
        modalCard.addSubview(titleLbl)

        closeBtn.translatesAutoresizingMaskIntoConstraints = false
        modalCard.addSubview(closeBtn)

        let subtitleLbl = NSTextField(
            wrappingLabelWithString: "画质由玩家自主控制（默认高·100% 原画无损，永不自动降质）；服务器联机与调试项均在此管理。"
        )
        subtitleLbl.translatesAutoresizingMaskIntoConstraints = false
        subtitleLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        subtitleLbl.textColor = NSColor(hex: 0x93C5FD)
        modalCard.addSubview(subtitleLbl)

        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        modalCard.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let stack = NSStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        docView.addSubview(stack)

        // Section 1: Server & Debug card (top for quick reconnect when clicking offline pill)
        let serverCard = NSView()
        serverCard.translatesAutoresizingMaskIntoConstraints = false
        serverCard.wantsLayer = true
        serverCard.layer?.backgroundColor = NSColor(hex: 0x141E33, alpha: 0.96).cgColor
        serverCard.layer?.cornerRadius = 10.0
        serverCard.layer?.borderWidth = 1.0
        serverCard.layer?.borderColor = NSColor(hex: 0x38BDF8, alpha: 0.25).cgColor

        let srvTitle = NSTextField(labelWithString: "服务器联机地址")
        srvTitle.translatesAutoresizingMaskIntoConstraints = false
        srvTitle.font = NSFont.systemFont(ofSize: 12.0, weight: .bold)
        srvTitle.textColor = .white
        serverCard.addSubview(srvTitle)

        serverField.translatesAutoresizingMaskIntoConstraints = false
        serverField.placeholderString = "127.0.0.1:3000"
        serverField.font = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .medium)
        serverField.isEditable = true
        serverField.isBezeled = true
        serverField.bezelStyle = .roundedBezel
        serverField.delegate = self
        serverCard.addSubview(serverField)

        reconnectBtn.translatesAutoresizingMaskIntoConstraints = false
        serverCard.addSubview(reconnectBtn)

        lanInfoLabel.translatesAutoresizingMaskIntoConstraints = false
        lanInfoLabel.font = NSFont.systemFont(ofSize: 10.0, weight: .regular)
        lanInfoLabel.textColor = NSColor(hex: 0x94A3B8)
        lanInfoLabel.lineBreakMode = .byTruncatingTail
        lanInfoLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        serverCard.addSubview(lanInfoLabel)

        NSLayoutConstraint.activate([
            serverCard.heightAnchor.constraint(equalToConstant: 86),
            srvTitle.topAnchor.constraint(equalTo: serverCard.topAnchor, constant: 8),
            srvTitle.leadingAnchor.constraint(equalTo: serverCard.leadingAnchor, constant: 10),
            reconnectBtn.topAnchor.constraint(equalTo: srvTitle.bottomAnchor, constant: 6),
            reconnectBtn.trailingAnchor.constraint(equalTo: serverCard.trailingAnchor, constant: -10),
            reconnectBtn.widthAnchor.constraint(equalToConstant: 56),
            reconnectBtn.heightAnchor.constraint(equalToConstant: 26),
            serverField.centerYAnchor.constraint(equalTo: reconnectBtn.centerYAnchor),
            serverField.leadingAnchor.constraint(equalTo: serverCard.leadingAnchor, constant: 10),
            serverField.trailingAnchor.constraint(equalTo: reconnectBtn.leadingAnchor, constant: -6),
            lanInfoLabel.bottomAnchor.constraint(equalTo: serverCard.bottomAnchor, constant: -7),
            lanInfoLabel.leadingAnchor.constraint(equalTo: serverCard.leadingAnchor, constant: 10),
            lanInfoLabel.trailingAnchor.constraint(equalTo: serverCard.trailingAnchor, constant: -10)
        ])

        func makeRow(title: String, sub: String, buttons: [StyledActionButton]) -> NSView {
            let box = NSView()
            box.translatesAutoresizingMaskIntoConstraints = false
            box.wantsLayer = true
            box.layer?.backgroundColor = NSColor(hex: 0x141E30, alpha: 0.95).cgColor
            box.layer?.cornerRadius = 10.0
            box.layer?.borderWidth = 1.0
            box.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor

            let tLbl = NSTextField(labelWithString: title)
            tLbl.translatesAutoresizingMaskIntoConstraints = false
            tLbl.font = NSFont.systemFont(ofSize: 12.0, weight: .bold)
            tLbl.textColor = .white
            tLbl.setContentCompressionResistancePriority(.required, for: .horizontal)
            box.addSubview(tLbl)

            let sLbl = NSTextField(labelWithString: sub)
            sLbl.translatesAutoresizingMaskIntoConstraints = false
            sLbl.font = NSFont.systemFont(ofSize: 10.0, weight: .regular)
            sLbl.textColor = NSColor(hex: 0x94A3B8)
            sLbl.lineBreakMode = .byTruncatingTail
            sLbl.alignment = .right
            sLbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            box.addSubview(sLbl)

            let btnRow = NSStackView(views: buttons)
            btnRow.translatesAutoresizingMaskIntoConstraints = false
            btnRow.orientation = .horizontal
            btnRow.distribution = .fillEqually
            btnRow.spacing = 5
            box.addSubview(btnRow)

            NSLayoutConstraint.activate([
                box.heightAnchor.constraint(equalToConstant: 68),
                tLbl.topAnchor.constraint(equalTo: box.topAnchor, constant: 8),
                tLbl.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 10),
                sLbl.centerYAnchor.constraint(equalTo: tLbl.centerYAnchor),
                sLbl.leadingAnchor.constraint(greaterThanOrEqualTo: tLbl.trailingAnchor, constant: 8),
                sLbl.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -10),
                btnRow.topAnchor.constraint(equalTo: tLbl.bottomAnchor, constant: 7),
                btnRow.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 10),
                btnRow.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -10),
                btnRow.heightAnchor.constraint(equalToConstant: 27)
            ])
            return box
        }

        let rows: [NSView] = [
            serverCard,
            makeRow(title: "对战调试与沙盒", sub: "人机无限圣水默认关闭", buttons: [infiniteToggleBtn, sandboxPreviewBtn]),
            makeRow(title: "底栏托盘样式", sub: "大厅与战中实时切换 (默认橡木)", buttons: [trayWoodBtn, trayRoyalBtn, trayObsidianBtn]),
            makeRow(title: "画质预设", sub: "Metal 渲染与 UI 档位", buttons: [presetUltraBtn, presetHighBtn, presetMediumBtn, presetLowBtn, presetCustomBtn]),
            makeRow(title: "实时阴影", sub: "方向光阴影分辨率 (默认 2048²)", buttons: [shadowHighBtn, shadowMediumBtn, shadowOffBtn]),
            makeRow(title: "抗锯齿 (MSAA)", sub: "硬件多重采样边缘平滑", buttons: [aaOnBtn, aaOffBtn]),
            makeRow(title: "渲染清晰度", sub: "Retina 缩放倍率 (默认 2.0×)", buttons: [scale20Btn, scale15Btn, scale10Btn]),
            makeRow(title: "界面毛玻璃", sub: "大厅与战斗 HUD 透明层次", buttons: [glassOnBtn, glassOffBtn]),
            makeRow(title: "粒子特效密度", sub: "爆炸与受击粒子池上限", buttons: [particlesFullBtn, particlesReducedBtn])
        ]
        for row in rows {
            stack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        NSLayoutConstraint.activate([
            modalCard.centerXAnchor.constraint(equalTo: centerXAnchor),
            modalCard.centerYAnchor.constraint(equalTo: centerYAnchor),
            modalCard.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 12),
            modalCard.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -12),
            modalCard.topAnchor.constraint(greaterThanOrEqualTo: topAnchor, constant: 18),
            modalCard.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -18),
            modalCard.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            modalCard.widthAnchor.constraint(equalTo: widthAnchor, constant: -24).withSplashPriority(.defaultHigh),
            modalCard.heightAnchor.constraint(lessThanOrEqualToConstant: 620),
            modalCard.heightAnchor.constraint(equalTo: heightAnchor, constant: -40).withSplashPriority(.defaultHigh),

            titleLbl.topAnchor.constraint(equalTo: modalCard.topAnchor, constant: 14),
            titleLbl.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 16),

            closeBtn.centerYAnchor.constraint(equalTo: titleLbl.centerYAnchor),
            closeBtn.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -14),
            closeBtn.widthAnchor.constraint(equalToConstant: 64),
            closeBtn.heightAnchor.constraint(equalToConstant: 28),

            subtitleLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 6),
            subtitleLbl.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 16),
            subtitleLbl.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -16),

            scrollView.topAnchor.constraint(equalTo: subtitleLbl.bottomAnchor, constant: 10),
            scrollView.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 12),
            scrollView.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -12),
            scrollView.bottomAnchor.constraint(equalTo: modalCard.bottomAnchor, constant: -12),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            stack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            stack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            stack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -8),
            stack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -4)
        ])
    }

    private func wireActions() {
        closeBtn.target = self; closeBtn.action = #selector(onCloseTapped)
        reconnectBtn.target = self; reconnectBtn.action = #selector(onReconnectTapped)
        infiniteToggleBtn.target = self; infiniteToggleBtn.action = #selector(onInfiniteTapped)
        sandboxPreviewBtn.target = self; sandboxPreviewBtn.action = #selector(onSandboxTapped)

        trayWoodBtn.target = self; trayWoodBtn.action = #selector(onTrayWood)
        trayRoyalBtn.target = self; trayRoyalBtn.action = #selector(onTrayRoyal)
        trayObsidianBtn.target = self; trayObsidianBtn.action = #selector(onTrayObsidian)

        presetUltraBtn.target = self; presetUltraBtn.action = #selector(onPresetUltra)
        presetHighBtn.target = self; presetHighBtn.action = #selector(onPresetHigh)
        presetMediumBtn.target = self; presetMediumBtn.action = #selector(onPresetMedium)
        presetLowBtn.target = self; presetLowBtn.action = #selector(onPresetLow)
        presetCustomBtn.target = self; presetCustomBtn.action = #selector(onPresetCustom)

        shadowHighBtn.target = self; shadowHighBtn.action = #selector(onShadowHigh)
        shadowMediumBtn.target = self; shadowMediumBtn.action = #selector(onShadowMedium)
        shadowOffBtn.target = self; shadowOffBtn.action = #selector(onShadowOff)
        aaOnBtn.target = self; aaOnBtn.action = #selector(onAAOn)
        aaOffBtn.target = self; aaOffBtn.action = #selector(onAAOff)
        scale20Btn.target = self; scale20Btn.action = #selector(onScale20)
        scale15Btn.target = self; scale15Btn.action = #selector(onScale15)
        scale10Btn.target = self; scale10Btn.action = #selector(onScale10)
        glassOnBtn.target = self; glassOnBtn.action = #selector(onGlassOn)
        glassOffBtn.target = self; glassOffBtn.action = #selector(onGlassOff)
        particlesFullBtn.target = self; particlesFullBtn.action = #selector(onParticlesFull)
        particlesReducedBtn.target = self; particlesReducedBtn.action = #selector(onParticlesReduced)
    }

    private func updateInfiniteButton() {
        if infiniteElixirEnabled {
            infiniteToggleBtn.setButtonTitle("∞ 无限圣水：开")
            infiniteToggleBtn.updatePalette(
                bgColor: NSColor(hex: 0x9333EA),
                borderColor: NSColor(hex: 0xF5D0FE, alpha: 0.78)
            )
        } else {
            infiniteToggleBtn.setButtonTitle("∞ 无限圣水：关")
            infiniteToggleBtn.updatePalette(
                bgColor: NSColor(hex: 0x1E293B),
                borderColor: NSColor(white: 1.0, alpha: 0.14)
            )
        }
    }

    private func refreshButtonHighlights() {
        let onBg = NSColor(hex: 0x2563EB)
        let onBorder = NSColor(hex: 0x93C5FD, alpha: 0.85)
        let offBg = NSColor(hex: 0x1E293B)
        let offBorder = NSColor(white: 1.0, alpha: 0.14)

        func style(_ btn: StyledActionButton, active: Bool, accent: NSColor = onBg) {
            btn.updatePalette(bgColor: active ? accent : offBg, borderColor: active ? onBorder : offBorder)
        }

        style(trayWoodBtn, active: trayTheme == .wood, accent: NSColor(hex: 0x8B5A3C))
        style(trayRoyalBtn, active: trayTheme == .royal, accent: NSColor(hex: 0x2563EB))
        style(trayObsidianBtn, active: trayTheme == .obsidian, accent: NSColor(hex: 0xB45309))

        style(presetUltraBtn, active: settings.preset == .ultra, accent: NSColor(hex: 0x7C3AED))
        style(presetHighBtn, active: settings.preset == .high)
        style(presetMediumBtn, active: settings.preset == .medium, accent: NSColor(hex: 0x059669))
        style(presetLowBtn, active: settings.preset == .low, accent: NSColor(hex: 0xD97706))
        style(presetCustomBtn, active: settings.preset == .custom, accent: NSColor(hex: 0x0284C7))

        style(shadowHighBtn, active: settings.shadowQuality == .high)
        style(shadowMediumBtn, active: settings.shadowQuality == .medium)
        style(shadowOffBtn, active: settings.shadowQuality == .off)

        style(aaOnBtn, active: settings.antialias)
        style(aaOffBtn, active: !settings.antialias)

        style(scale20Btn, active: settings.renderScale >= 1.8)
        style(scale15Btn, active: settings.renderScale >= 1.25 && settings.renderScale < 1.8)
        style(scale10Btn, active: settings.renderScale < 1.25)

        style(glassOnBtn, active: settings.glassBlur)
        style(glassOffBtn, active: !settings.glassBlur)

        style(particlesFullBtn, active: settings.particleDensity == .full)
        style(particlesReducedBtn, active: settings.particleDensity == .reduced)
    }

    private func emitUpdate(_ next: GraphicsQualitySettings) {
        settings = next
        ClientStorage.saveGraphicsSettings(next)
        refreshButtonHighlights()
        applyGlassBlur(next.glassBlur)
        onSettingsChanged?(next)
    }

    @objc private func onCloseTapped() {
        dismiss()
        onClose?()
    }

    @objc private func onReconnectTapped() {
        let trimmed = serverField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let addr = trimmed.isEmpty ? "127.0.0.1:3000" : trimmed
        serverField.stringValue = addr
        ClientStorage.saveServerAddress(addr)
        onReconnectServer?(addr)
    }

    @objc private func onInfiniteTapped() {
        onToggleInfiniteElixir?()
    }

    @objc private func onSandboxTapped() {
        dismiss()
        onEnterSandboxPreview?()
    }

    private func emitTrayTheme(_ next: BattleTrayTheme) {
        trayTheme = next
        ClientStorage.saveTrayTheme(next)
        refreshButtonHighlights()
        onTrayThemeChanged?(next)
    }

    @objc private func onTrayWood() { emitTrayTheme(.wood) }
    @objc private func onTrayRoyal() { emitTrayTheme(.royal) }
    @objc private func onTrayObsidian() { emitTrayTheme(.obsidian) }

    @objc private func onPresetUltra() { emitUpdate(.forPreset(.ultra)) }
    @objc private func onPresetHigh() { emitUpdate(.forPreset(.high)) }
    @objc private func onPresetMedium() { emitUpdate(.forPreset(.medium)) }
    @objc private func onPresetLow() { emitUpdate(.forPreset(.low)) }
    @objc private func onPresetCustom() {
        var next = settings; next.preset = .custom; emitUpdate(next)
    }
    @objc private func onShadowHigh() {
        var next = settings; next.preset = .custom; next.shadowQuality = .high; emitUpdate(next)
    }
    @objc private func onShadowMedium() {
        var next = settings; next.preset = .custom; next.shadowQuality = .medium; emitUpdate(next)
    }
    @objc private func onShadowOff() {
        var next = settings; next.preset = .custom; next.shadowQuality = .off; emitUpdate(next)
    }
    @objc private func onAAOn() {
        var next = settings; next.preset = .custom; next.antialias = true; emitUpdate(next)
    }
    @objc private func onAAOff() {
        var next = settings; next.preset = .custom; next.antialias = false; emitUpdate(next)
    }
    @objc private func onScale20() {
        var next = settings; next.preset = .custom; next.renderScale = 2.0; emitUpdate(next)
    }
    @objc private func onScale15() {
        var next = settings; next.preset = .custom; next.renderScale = 1.5; emitUpdate(next)
    }
    @objc private func onScale10() {
        var next = settings; next.preset = .custom; next.renderScale = 1.0; emitUpdate(next)
    }
    @objc private func onGlassOn() {
        var next = settings; next.preset = .custom; next.glassBlur = true; emitUpdate(next)
    }
    @objc private func onGlassOff() {
        var next = settings; next.preset = .custom; next.glassBlur = false; emitUpdate(next)
    }
    @objc private func onParticlesFull() {
        var next = settings; next.preset = .custom; next.particleDensity = .full; emitUpdate(next)
    }
    @objc private func onParticlesReduced() {
        var next = settings; next.preset = .custom; next.particleDensity = .reduced; emitUpdate(next)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)), control === serverField {
            onReconnectTapped()
            return true
        }
        return false
    }
}

private extension NSLayoutConstraint {
    func withSplashPriority(_ priority: NSLayoutConstraint.Priority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
