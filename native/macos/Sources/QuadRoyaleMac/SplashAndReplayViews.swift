import AppKit
import CoreGraphics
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

// MARK: - Stage 1 Radial Blue-Gold Glow Backdrop & Stage 2 Aspect-Fill Poster Helpers

@MainActor
private final class SplashLogoBackdropView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.setFillColor(NSColor(hex: 0x050507).cgColor)
        ctx.fill(bounds)

        let center = CGPoint(x: bounds.midX, y: bounds.midY + 12.0)
        let maxR = max(bounds.width, bounds.height) * 0.52
        let space = CGColorSpaceCreateDeviceRGB()

        // Soft ambient blue radial halo
        let blueColors = [
            NSColor(hex: 0x2563EB, alpha: 0.22).cgColor,
            NSColor(hex: 0x1D4ED8, alpha: 0.08).cgColor,
            NSColor(hex: 0x050507, alpha: 0.0).cgColor
        ] as CFArray
        if let blueGrad = CGGradient(colorsSpace: space, colors: blueColors, locations: [0.0, 0.48, 1.0]) {
            ctx.drawRadialGradient(
                blueGrad,
                startCenter: CGPoint(x: center.x - 40.0, y: center.y - 24.0),
                startRadius: 0.0,
                endCenter: center,
                endRadius: maxR,
                options: []
            )
        }

        // Warm gold core halo behind emblem
        let goldColors = [
            NSColor(hex: 0xFACC15, alpha: 0.24).cgColor,
            NSColor(hex: 0xF59E0B, alpha: 0.08).cgColor,
            NSColor(hex: 0x050507, alpha: 0.0).cgColor
        ] as CFArray
        if let goldGrad = CGGradient(colorsSpace: space, colors: goldColors, locations: [0.0, 0.42, 1.0]) {
            ctx.drawRadialGradient(
                goldGrad,
                startCenter: CGPoint(x: center.x + 18.0, y: center.y + 18.0),
                startRadius: 0.0,
                endCenter: center,
                endRadius: maxR * 0.72,
                options: []
            )
        }
    }
}

@MainActor
private final class SplashAspectFillImageView: NSView {
    var image: NSImage? {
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

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }

        // Fallback warm dark gradient behind artwork
        let space = CGColorSpaceCreateDeviceRGB()
        let bgColors = [
            NSColor(hex: 0x4B2220).cgColor,
            NSColor(hex: 0x2B1511).cgColor,
            NSColor(hex: 0x110906).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: bgColors, locations: [0.0, 0.55, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0, y: bounds.height),
                end: CGPoint(x: 0, y: 0),
                options: []
            )
        }

        guard let img = image,
              img.size.width > 1.0,
              img.size.height > 1.0,
              bounds.width > 1.0,
              bounds.height > 1.0 else {
            return
        }

        // Aspect-fill cover crop centered for any window aspect ratio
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
}

@MainActor
private final class SplashScrimView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let space = CGColorSpaceCreateDeviceRGB()
        // Non-flipped AppKit: y=height is top, y=0 is bottom
        let colors = [
            NSColor(srgbRed: 0.03, green: 0.02, blue: 0.02, alpha: 0.96).cgColor,
            NSColor(srgbRed: 0.04, green: 0.02, blue: 0.02, alpha: 0.80).cgColor,
            NSColor(srgbRed: 0.05, green: 0.03, blue: 0.02, alpha: 0.14).cgColor,
            NSColor(srgbRed: 0.05, green: 0.03, blue: 0.02, alpha: 0.34).cgColor
        ] as CFArray
        let locs: [CGFloat] = [0.0, 0.24, 0.62, 1.0]
        if let grad = CGGradient(colorsSpace: space, colors: colors, locations: locs) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0, y: 0),
                end: CGPoint(x: 0, y: bounds.height),
                options: []
            )
        }
    }
}

@MainActor
private final class SplashGoldPurpleBarFillView: NSView {
    private let gradLayer = CAGradientLayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.cornerRadius = 6.0
        layer?.masksToBounds = true

        gradLayer.colors = [
            NSColor(hex: 0xFEF08A).cgColor,
            NSColor(hex: 0xF59E0B).cgColor,
            NSColor(hex: 0xC084FC).cgColor
        ]
        gradLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
        gradLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
        gradLayer.cornerRadius = 6.0
        layer?.addSublayer(gradLayer)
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
        CATransaction.commit()
    }
}

// MARK: - 2-Stage Fullscreen Opening Splash Overlay (1:1 Parity, Strictly Zero Skip)

@MainActor
final class SplashOverlayView: NSView {
    private static let tacticalTips: [String] = [
        "隐形地刺能直接打断轮滑冲锋手与过河冲刺的布依野狗并造成双倍暴击",
        "布依狗窝落地起每5.8秒派出只拆建筑的布依野狗，过半场即触发高速冲刺",
        "舞王僵尸落地就会召唤 3 只削弱野狗",
        "社团侦察机飞过河道可自动反隐排雷",
        "电磁脉冲弹即使看不见地刺也能盲扫排雷",
        "野狗血薄但攻速极快，适合低费拉扯与切后排"
    ]

    // Stage 1: Studio Logo Emblem
    private let logoStageView = NSView()
    private let logoBackdrop = SplashLogoBackdropView(frame: .zero)
    private let logoCenterStack = NSView()
    private let logoTitleLabel = NSTextField(labelWithString: "野狗战争")
    private let logoSubCnLabel = NSTextField(labelWithString: "都市校园实时对战")
    private let logoSubEnLabel = NSTextField(labelWithString: "WILD DOG WAR")

    // Stage 2: Full-Bleed Key-Art Loading Screen
    private let loadingStageView = NSView()
    private let posterImageView = SplashAspectFillImageView(frame: .zero)
    private let scrimView = SplashScrimView(frame: .zero)
    private let topBadgeView = NSView()
    private let progressStatusLabel = NSTextField(labelWithString: "正在加载 3D 校园模型 (0/14)...")
    private let progressPctLabel = NSTextField(labelWithString: "0%")
    private let progressTrack = NSView()
    private let progressInnerTrack = NSView()
    private let progressFill = SplashGoldPurpleBarFillView(frame: .zero)
    private let tipLabel = NSTextField(labelWithString: "")
    private var progressWidthConstraint: NSLayoutConstraint?
    private var lastProgressFraction: Double = 0.0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x050507).cgColor
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // Consume all clicks so splash cannot be bypassed or leak clicks to underlying lobby
    override func mouseDown(with event: NSEvent) {}
    override func rightMouseDown(with event: NSEvent) {}

    private func setupViews() {
        // Stage 1 container
        logoStageView.translatesAutoresizingMaskIntoConstraints = false
        logoStageView.wantsLayer = true
        logoStageView.layer?.backgroundColor = NSColor(hex: 0x050507).cgColor
        addSubview(logoStageView)

        logoBackdrop.translatesAutoresizingMaskIntoConstraints = false
        logoStageView.addSubview(logoBackdrop)

        logoCenterStack.translatesAutoresizingMaskIntoConstraints = false
        logoCenterStack.wantsLayer = true
        logoStageView.addSubview(logoCenterStack)

        let titleShadow = NSShadow()
        titleShadow.shadowColor = NSColor(hex: 0xFACC15, alpha: 0.55)
        titleShadow.shadowBlurRadius = 22.0
        titleShadow.shadowOffset = .zero

        logoTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        logoTitleLabel.font = NSFont.systemFont(ofSize: 66.0, weight: .black)
        logoTitleLabel.textColor = NSColor(hex: 0xFFFDF5)
        logoTitleLabel.alignment = .center
        logoTitleLabel.shadow = titleShadow
        logoCenterStack.addSubview(logoTitleLabel)

        let divider = NSView()
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.wantsLayer = true
        divider.layer?.backgroundColor = NSColor(hex: 0xFACC15, alpha: 0.65).cgColor
        divider.layer?.cornerRadius = 1.5
        logoCenterStack.addSubview(divider)

        logoSubCnLabel.translatesAutoresizingMaskIntoConstraints = false
        logoSubCnLabel.font = NSFont.systemFont(ofSize: 18.0, weight: .bold)
        logoSubCnLabel.textColor = NSColor(hex: 0xE2E8F0)
        logoSubCnLabel.alignment = .center
        logoCenterStack.addSubview(logoSubCnLabel)

        logoSubEnLabel.translatesAutoresizingMaskIntoConstraints = false
        logoSubEnLabel.font = NSFont.monospacedSystemFont(ofSize: 12.5, weight: .heavy)
        logoSubEnLabel.textColor = NSColor(hex: 0x93C5FD)
        logoSubEnLabel.alignment = .center
        logoCenterStack.addSubview(logoSubEnLabel)

        // Stage 2 container
        loadingStageView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.wantsLayer = true
        loadingStageView.isHidden = true
        addSubview(loadingStageView)

        posterImageView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.addSubview(posterImageView)

        scrimView.translatesAutoresizingMaskIntoConstraints = false
        loadingStageView.addSubview(scrimView)

        topBadgeView.translatesAutoresizingMaskIntoConstraints = false
        topBadgeView.wantsLayer = true
        topBadgeView.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.72).cgColor
        topBadgeView.layer?.cornerRadius = 14.0
        topBadgeView.layer?.borderWidth = 1.0
        topBadgeView.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.45).cgColor
        loadingStageView.addSubview(topBadgeView)

        let badgeLabel = NSTextField(labelWithString: "👑 野狗战争 · WILD DOG WAR")
        badgeLabel.translatesAutoresizingMaskIntoConstraints = false
        badgeLabel.font = NSFont.systemFont(ofSize: 14.0, weight: .heavy)
        badgeLabel.textColor = NSColor(hex: 0xFEF08A)
        badgeLabel.alignment = .center
        topBadgeView.addSubview(badgeLabel)

        progressStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        progressStatusLabel.font = NSFont.systemFont(ofSize: 13.0, weight: .bold)
        progressStatusLabel.textColor = NSColor(hex: 0xFFF1D6)
        loadingStageView.addSubview(progressStatusLabel)

        progressPctLabel.translatesAutoresizingMaskIntoConstraints = false
        progressPctLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 13.5, weight: .heavy)
        progressPctLabel.textColor = NSColor(hex: 0xFDE047)
        progressPctLabel.alignment = .right
        loadingStageView.addSubview(progressPctLabel)

        progressTrack.translatesAutoresizingMaskIntoConstraints = false
        progressTrack.wantsLayer = true
        progressTrack.layer?.backgroundColor = NSColor(hex: 0x100906, alpha: 0.92).cgColor
        progressTrack.layer?.cornerRadius = 9.0
        progressTrack.layer?.borderWidth = 1.5
        progressTrack.layer?.borderColor = NSColor(hex: 0xFBBF24, alpha: 0.52).cgColor
        progressTrack.layer?.masksToBounds = true
        loadingStageView.addSubview(progressTrack)

        progressInnerTrack.translatesAutoresizingMaskIntoConstraints = false
        progressTrack.addSubview(progressInnerTrack)

        progressFill.translatesAutoresizingMaskIntoConstraints = false
        progressFill.isHidden = true
        progressInnerTrack.addSubview(progressFill)

        let fillW = progressFill.widthAnchor.constraint(equalTo: progressInnerTrack.widthAnchor, multiplier: 0.02)
        self.progressWidthConstraint = fillW

        tipLabel.translatesAutoresizingMaskIntoConstraints = false
        tipLabel.font = NSFont.systemFont(ofSize: 12.0, weight: .medium)
        tipLabel.textColor = NSColor(hex: 0xF5E8D6, alpha: 0.84)
        tipLabel.alignment = .center
        tipLabel.lineBreakMode = .byTruncatingTail
        loadingStageView.addSubview(tipLabel)

        NSLayoutConstraint.activate([
            logoStageView.topAnchor.constraint(equalTo: topAnchor),
            logoStageView.bottomAnchor.constraint(equalTo: bottomAnchor),
            logoStageView.leadingAnchor.constraint(equalTo: leadingAnchor),
            logoStageView.trailingAnchor.constraint(equalTo: trailingAnchor),

            logoBackdrop.topAnchor.constraint(equalTo: logoStageView.topAnchor),
            logoBackdrop.bottomAnchor.constraint(equalTo: logoStageView.bottomAnchor),
            logoBackdrop.leadingAnchor.constraint(equalTo: logoStageView.leadingAnchor),
            logoBackdrop.trailingAnchor.constraint(equalTo: logoStageView.trailingAnchor),

            logoCenterStack.centerXAnchor.constraint(equalTo: logoStageView.centerXAnchor),
            logoCenterStack.centerYAnchor.constraint(equalTo: logoStageView.centerYAnchor),
            logoCenterStack.widthAnchor.constraint(equalToConstant: 440),
            logoCenterStack.heightAnchor.constraint(equalToConstant: 180),

            logoTitleLabel.topAnchor.constraint(equalTo: logoCenterStack.topAnchor, constant: 6),
            logoTitleLabel.centerXAnchor.constraint(equalTo: logoCenterStack.centerXAnchor),

            divider.topAnchor.constraint(equalTo: logoTitleLabel.bottomAnchor, constant: 12),
            divider.centerXAnchor.constraint(equalTo: logoCenterStack.centerXAnchor),
            divider.widthAnchor.constraint(equalToConstant: 140),
            divider.heightAnchor.constraint(equalToConstant: 3),

            logoSubCnLabel.topAnchor.constraint(equalTo: divider.bottomAnchor, constant: 14),
            logoSubCnLabel.centerXAnchor.constraint(equalTo: logoCenterStack.centerXAnchor),

            logoSubEnLabel.topAnchor.constraint(equalTo: logoSubCnLabel.bottomAnchor, constant: 6),
            logoSubEnLabel.centerXAnchor.constraint(equalTo: logoCenterStack.centerXAnchor),

            loadingStageView.topAnchor.constraint(equalTo: topAnchor),
            loadingStageView.bottomAnchor.constraint(equalTo: bottomAnchor),
            loadingStageView.leadingAnchor.constraint(equalTo: leadingAnchor),
            loadingStageView.trailingAnchor.constraint(equalTo: trailingAnchor),

            posterImageView.topAnchor.constraint(equalTo: loadingStageView.topAnchor),
            posterImageView.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor),
            posterImageView.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            posterImageView.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor),

            scrimView.topAnchor.constraint(equalTo: loadingStageView.topAnchor),
            scrimView.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor),
            scrimView.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor),
            scrimView.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor),

            topBadgeView.topAnchor.constraint(equalTo: loadingStageView.topAnchor, constant: 24),
            topBadgeView.centerXAnchor.constraint(equalTo: loadingStageView.centerXAnchor),
            topBadgeView.heightAnchor.constraint(equalToConstant: 32),

            badgeLabel.leadingAnchor.constraint(equalTo: topBadgeView.leadingAnchor, constant: 16),
            badgeLabel.trailingAnchor.constraint(equalTo: topBadgeView.trailingAnchor, constant: -16),
            badgeLabel.centerYAnchor.constraint(equalTo: topBadgeView.centerYAnchor),

            tipLabel.bottomAnchor.constraint(equalTo: loadingStageView.bottomAnchor, constant: -24),
            tipLabel.leadingAnchor.constraint(equalTo: loadingStageView.leadingAnchor, constant: 36),
            tipLabel.trailingAnchor.constraint(equalTo: loadingStageView.trailingAnchor, constant: -36),

            progressTrack.bottomAnchor.constraint(equalTo: tipLabel.topAnchor, constant: -12),
            progressTrack.centerXAnchor.constraint(equalTo: loadingStageView.centerXAnchor),
            progressTrack.widthAnchor.constraint(lessThanOrEqualToConstant: 560),
            progressTrack.leadingAnchor.constraint(greaterThanOrEqualTo: loadingStageView.leadingAnchor, constant: 48),
            progressTrack.trailingAnchor.constraint(lessThanOrEqualTo: loadingStageView.trailingAnchor, constant: -48),
            progressTrack.widthAnchor.constraint(equalToConstant: 560).withSplashPriority(.defaultHigh),
            progressTrack.heightAnchor.constraint(equalToConstant: 18),

            progressInnerTrack.topAnchor.constraint(equalTo: progressTrack.topAnchor, constant: 3),
            progressInnerTrack.bottomAnchor.constraint(equalTo: progressTrack.bottomAnchor, constant: -3),
            progressInnerTrack.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor, constant: 3),
            progressInnerTrack.trailingAnchor.constraint(equalTo: progressTrack.trailingAnchor, constant: -3),

            progressFill.topAnchor.constraint(equalTo: progressInnerTrack.topAnchor),
            progressFill.bottomAnchor.constraint(equalTo: progressInnerTrack.bottomAnchor),
            progressFill.leadingAnchor.constraint(equalTo: progressInnerTrack.leadingAnchor),
            fillW,

            progressStatusLabel.bottomAnchor.constraint(equalTo: progressTrack.topAnchor, constant: -8),
            progressStatusLabel.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor, constant: 2),

            progressPctLabel.centerYAnchor.constraint(equalTo: progressStatusLabel.centerYAnchor),
            progressPctLabel.trailingAnchor.constraint(equalTo: progressTrack.trailingAnchor, constant: -2)
        ])
    }

    func beginStage1Logo(posterImage: NSImage?) {
        posterImageView.image = posterImage
        alphaValue = 1.0
        isHidden = false
        logoStageView.isHidden = false
        logoStageView.alphaValue = 1.0
        loadingStageView.isHidden = true
        loadingStageView.alphaValue = 0.0
        tipLabel.stringValue = Self.tacticalTips.randomElement() ?? Self.tacticalTips[0]
        updateProgress(fraction: 0.0, text: "正在加载 3D 校园模型 (0/14)...")

        layoutSubtreeIfNeeded()
        if let centerLayer = logoCenterStack.layer {
            centerLayer.removeAllAnimations()
            let b = logoCenterStack.bounds

            let fadeIn = CABasicAnimation(keyPath: "opacity")
            fadeIn.fromValue = 0.0
            fadeIn.toValue = 1.0
            fadeIn.duration = 0.55
            fadeIn.timingFunction = CAMediaTimingFunction(name: .easeOut)
            centerLayer.add(fadeIn, forKey: "logoFadeIn")

            let pulseScale = CAKeyframeAnimation(keyPath: "transform")
            pulseScale.values = [
                NSValue(caTransform3D: splashCenteredScale(0.78, bounds: b)),
                NSValue(caTransform3D: splashCenteredScale(1.04, bounds: b)),
                NSValue(caTransform3D: splashCenteredScale(1.0, bounds: b)),
                NSValue(caTransform3D: splashCenteredScale(1.055, bounds: b))
            ]
            pulseScale.keyTimes = [0.0, 0.24, 0.42, 1.0]
            pulseScale.duration = 2.25
            pulseScale.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            centerLayer.add(pulseScale, forKey: "logoScalePulse")
        }
    }

    func beginStage1Blackout() {
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.24
            logoStageView.animator().alphaValue = 0.0
        }
    }

    func enterStage2Loading(fraction: Double, text: String) {
        logoStageView.isHidden = true
        loadingStageView.isHidden = false
        loadingStageView.alphaValue = 0.0
        updateProgress(fraction: fraction, text: text)

        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.26
            loadingStageView.animator().alphaValue = 1.0
        }

        layoutSubtreeIfNeeded()
        if let artLayer = posterImageView.layer {
            artLayer.removeAllAnimations()
            let b = posterImageView.bounds
            let zoom = CABasicAnimation(keyPath: "transform")
            zoom.fromValue = NSValue(caTransform3D: CATransform3DIdentity)
            zoom.toValue = NSValue(caTransform3D: splashCenteredScale(1.045, bounds: b))
            zoom.duration = 2.6
            zoom.timingFunction = CAMediaTimingFunction(name: .easeOut)
            zoom.fillMode = .forwards
            zoom.isRemovedOnCompletion = false
            artLayer.add(zoom, forKey: "loadingArtZoom")
        }
    }

    func triggerBarkPunch() {
        guard !loadingStageView.isHidden, let artLayer = posterImageView.layer else { return }
        let b = posterImageView.bounds
        let punch = CAKeyframeAnimation(keyPath: "transform")
        punch.values = [
            NSValue(caTransform3D: splashCenteredScale(1.02, bounds: b)),
            NSValue(caTransform3D: splashCenteredScale(1.06, bounds: b)),
            NSValue(caTransform3D: splashCenteredScale(1.03, bounds: b))
        ]
        punch.keyTimes = [0.0, 0.42, 1.0]
        punch.duration = 0.34
        punch.timingFunction = CAMediaTimingFunction(name: .easeOut)
        artLayer.add(punch, forKey: "posterBarkPunch")
    }

    func updateProgress(fraction: Double, text: String) {
        let clamped = max(0.0, min(1.0, fraction))
        progressStatusLabel.stringValue = text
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

    func fadeOutAndHide(completion: @escaping @MainActor () -> Void) {
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.36
            self.animator().alphaValue = 0.0
        }, completionHandler: {
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.isHidden = true
                self.alphaValue = 1.0
                self.posterImageView.layer?.removeAllAnimations()
                self.logoCenterStack.layer?.removeAllAnimations()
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
        self.playPauseBtn = StyledActionButton(title: "⏸ 暂停", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.5, cornerRadius: 8.0)
        self.speed1Btn = StyledActionButton(title: "1×", bgColor: NSColor(hex: 0x7C3AED), fontSize: 12.0, weight: .bold, cornerRadius: 7.0)
        self.speed2Btn = StyledActionButton(title: "2×", bgColor: baseBg, fontSize: 12.0, weight: .bold, cornerRadius: 7.0)
        self.speed4Btn = StyledActionButton(title: "4×", bgColor: baseBg, fontSize: 12.0, weight: .bold, cornerRadius: 7.0)
        self.flipSideBtn = StyledActionButton(title: "🔄 蓝方视角", bgColor: NSColor(hex: 0x0F766E), fontSize: 12.0, cornerRadius: 8.0)
        self.exitBtn = StyledActionButton(title: "退出回放", bgColor: NSColor(hex: 0x991B1B), fontSize: 12.0, cornerRadius: 8.0)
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
        badgeLabel.font = NSFont.systemFont(ofSize: 12.0, weight: .heavy)
        badgeLabel.textColor = NSColor(hex: 0xF5D0FE)
        dockCard.addSubview(badgeLabel)

        timeLabel.translatesAutoresizingMaskIntoConstraints = false
        timeLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .bold)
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
        progressTrack.layer?.cornerRadius = 4.5
        progressTrack.layer?.masksToBounds = true
        dockCard.addSubview(progressTrack)

        progressFill.translatesAutoresizingMaskIntoConstraints = false
        progressFill.wantsLayer = true
        progressFill.layer?.backgroundColor = NSColor(hex: 0xFACC15).cgColor
        progressFill.layer?.cornerRadius = 4.5
        progressTrack.addSubview(progressFill)

        let pWidth = progressFill.widthAnchor.constraint(equalTo: progressTrack.widthAnchor, multiplier: 0.02)
        self.progressWidthConstraint = pWidth

        let speedStack = NSStackView(views: [speed1Btn, speed2Btn, speed4Btn])
        speedStack.orientation = .horizontal
        speedStack.distribution = .fillEqually
        speedStack.spacing = 4

        let btnRow = NSStackView(views: [playPauseBtn, speedStack, flipSideBtn, exitBtn])
        btnRow.translatesAutoresizingMaskIntoConstraints = false
        btnRow.orientation = .horizontal
        btnRow.alignment = .centerY
        btnRow.spacing = 8
        dockCard.addSubview(btnRow)

        playPauseBtn.widthAnchor.constraint(equalToConstant: 92).isActive = true
        playPauseBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        speedStack.widthAnchor.constraint(equalToConstant: 146).isActive = true
        speedStack.heightAnchor.constraint(equalToConstant: 30).isActive = true
        flipSideBtn.widthAnchor.constraint(equalToConstant: 104).isActive = true
        flipSideBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        exitBtn.widthAnchor.constraint(equalToConstant: 88).isActive = true
        exitBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true

        NSLayoutConstraint.activate([
            dockCard.centerXAnchor.constraint(equalTo: centerXAnchor),
            dockCard.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
            dockCard.widthAnchor.constraint(equalToConstant: 520),
            dockCard.heightAnchor.constraint(equalToConstant: 96),

            badgeLabel.topAnchor.constraint(equalTo: dockCard.topAnchor, constant: 10),
            badgeLabel.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 16),

            timeLabel.centerYAnchor.constraint(equalTo: badgeLabel.centerYAnchor),
            timeLabel.centerXAnchor.constraint(equalTo: dockCard.centerXAnchor),

            statusTag.centerYAnchor.constraint(equalTo: badgeLabel.centerYAnchor),
            statusTag.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -16),

            progressTrack.topAnchor.constraint(equalTo: badgeLabel.bottomAnchor, constant: 8),
            progressTrack.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 16),
            progressTrack.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -16),
            progressTrack.heightAnchor.constraint(equalToConstant: 9),

            progressFill.topAnchor.constraint(equalTo: progressTrack.topAnchor),
            progressFill.bottomAnchor.constraint(equalTo: progressTrack.bottomAnchor),
            progressFill.leadingAnchor.constraint(equalTo: progressTrack.leadingAnchor),
            pWidth,

            btnRow.bottomAnchor.constraint(equalTo: dockCard.bottomAnchor, constant: -10),
            btnRow.centerXAnchor.constraint(equalTo: dockCard.centerXAnchor)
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

// MARK: - Graphics Quality Settings Modal Popup (Triggered from Lobby Header "⚙ 画质")

@MainActor
final class GraphicsSettingsModalView: NSView {
    var onSettingsChanged: ((GraphicsQualitySettings) -> Void)?
    var onClose: (() -> Void)?

    private var settings: GraphicsQualitySettings
    private let modalCard = NSView()
    private let closeBtn: StyledActionButton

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

    init(initialSettings: GraphicsQualitySettings) {
        self.settings = initialSettings
        let optBg = NSColor(hex: 0x1E293B)
        self.closeBtn = StyledActionButton(title: "完成", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.5, cornerRadius: 8.0)

        self.presetUltraBtn = StyledActionButton(title: "极致", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.presetHighBtn = StyledActionButton(title: "高 (默认)", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 7.0)
        self.presetMediumBtn = StyledActionButton(title: "中", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.presetLowBtn = StyledActionButton(title: "低", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.presetCustomBtn = StyledActionButton(title: "自定义", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)

        self.shadowHighBtn = StyledActionButton(title: "高 2048²", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.shadowMediumBtn = StyledActionButton(title: "中 1024²", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.shadowOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.aaOnBtn = StyledActionButton(title: "4× MSAA", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.aaOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.scale20Btn = StyledActionButton(title: "2.0× 原生", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.scale15Btn = StyledActionButton(title: "1.5× 平衡", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.scale10Btn = StyledActionButton(title: "1.0× 流畅", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.glassOnBtn = StyledActionButton(title: "开启", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.glassOffBtn = StyledActionButton(title: "关闭", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.particlesFullBtn = StyledActionButton(title: "完整 (180)", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.particlesReducedBtn = StyledActionButton(title: "精简 (60)", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)

        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x050812, alpha: 0.72).cgColor
        isHidden = true
        setupViews()
        wireActions()
        refreshButtonHighlights()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        if !modalCard.frame.contains(local) {
            isHidden = true
            onClose?()
        }
    }

    func present(with current: GraphicsQualitySettings) {
        self.settings = current
        refreshButtonHighlights()
        isHidden = false
    }

    func applyGlassBlur(_ enabled: Bool) {
        modalCard.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: enabled ? 0.94 : 0.99).cgColor
    }

    private func setupViews() {
        modalCard.translatesAutoresizingMaskIntoConstraints = false
        modalCard.wantsLayer = true
        modalCard.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: 0.96).cgColor
        modalCard.layer?.cornerRadius = 18.0
        modalCard.layer?.borderWidth = 1.2
        modalCard.layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        addSubview(modalCard)

        let titleLbl = NSTextField(labelWithString: "⚙️ 设置与画质")
        titleLbl.translatesAutoresizingMaskIntoConstraints = false
        titleLbl.font = NSFont.systemFont(ofSize: 17.0, weight: .heavy)
        titleLbl.textColor = .white
        modalCard.addSubview(titleLbl)

        closeBtn.translatesAutoresizingMaskIntoConstraints = false
        modalCard.addSubview(closeBtn)

        let subtitleLbl = NSTextField(
            wrappingLabelWithString: "画质完全由玩家自主控制：默认「高 (100% 原画无损)」且永不后台自动降画质，调整即刻生效并永久保存。"
        )
        subtitleLbl.translatesAutoresizingMaskIntoConstraints = false
        subtitleLbl.font = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        subtitleLbl.textColor = NSColor(hex: 0x93C5FD)
        modalCard.addSubview(subtitleLbl)

        let stack = NSStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        modalCard.addSubview(stack)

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
            tLbl.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
            tLbl.textColor = .white
            box.addSubview(tLbl)

            let sLbl = NSTextField(labelWithString: sub)
            sLbl.translatesAutoresizingMaskIntoConstraints = false
            sLbl.font = NSFont.systemFont(ofSize: 10.0, weight: .regular)
            sLbl.textColor = NSColor(hex: 0x94A3B8)
            box.addSubview(sLbl)

            let btnRow = NSStackView(views: buttons)
            btnRow.translatesAutoresizingMaskIntoConstraints = false
            btnRow.orientation = .horizontal
            btnRow.distribution = .fillEqually
            btnRow.spacing = 5
            box.addSubview(btnRow)

            let rowW: CGFloat = buttons.count >= 5 ? 360 : (buttons.count == 3 ? 256 : 180)
            NSLayoutConstraint.activate([
                box.heightAnchor.constraint(equalToConstant: 48),
                tLbl.topAnchor.constraint(equalTo: box.topAnchor, constant: 8),
                tLbl.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 12),
                sLbl.topAnchor.constraint(equalTo: tLbl.bottomAnchor, constant: 2),
                sLbl.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 12),
                sLbl.trailingAnchor.constraint(lessThanOrEqualTo: btnRow.leadingAnchor, constant: -8),
                btnRow.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -10),
                btnRow.centerYAnchor.constraint(equalTo: box.centerYAnchor),
                btnRow.widthAnchor.constraint(equalToConstant: rowW),
                btnRow.heightAnchor.constraint(equalToConstant: 26)
            ])
            return box
        }

        let rows: [NSView] = [
            makeRow(title: "画质预设", sub: "一键切换 Metal 渲染与 UI 档位", buttons: [presetUltraBtn, presetHighBtn, presetMediumBtn, presetLowBtn, presetCustomBtn]),
            makeRow(title: "实时阴影", sub: "方向光阴影贴图分辨率（默认 2048²）", buttons: [shadowHighBtn, shadowMediumBtn, shadowOffBtn]),
            makeRow(title: "抗锯齿 (MSAA)", sub: "Metal 硬件多重采样边缘平滑", buttons: [aaOnBtn, aaOffBtn]),
            makeRow(title: "渲染清晰度", sub: "Retina 屏幕渲染缩放倍率（默认 2.0×）", buttons: [scale20Btn, scale15Btn, scale10Btn]),
            makeRow(title: "界面毛玻璃", sub: "大厅与战斗 HUD 磨砂透明层次", buttons: [glassOnBtn, glassOffBtn]),
            makeRow(title: "粒子特效密度", sub: "爆炸碎片与受击粒子池上限", buttons: [particlesFullBtn, particlesReducedBtn])
        ]
        for row in rows {
            stack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        NSLayoutConstraint.activate([
            modalCard.centerXAnchor.constraint(equalTo: centerXAnchor),
            modalCard.centerYAnchor.constraint(equalTo: centerYAnchor),
            modalCard.widthAnchor.constraint(equalToConstant: 630),
            modalCard.heightAnchor.constraint(equalToConstant: 446),

            titleLbl.topAnchor.constraint(equalTo: modalCard.topAnchor, constant: 16),
            titleLbl.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 20),

            closeBtn.centerYAnchor.constraint(equalTo: titleLbl.centerYAnchor),
            closeBtn.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -18),
            closeBtn.widthAnchor.constraint(equalToConstant: 68),
            closeBtn.heightAnchor.constraint(equalToConstant: 28),

            subtitleLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 8),
            subtitleLbl.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 20),
            subtitleLbl.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -20),

            stack.topAnchor.constraint(equalTo: subtitleLbl.bottomAnchor, constant: 12),
            stack.leadingAnchor.constraint(equalTo: modalCard.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: modalCard.trailingAnchor, constant: -18)
        ])
    }

    private func wireActions() {
        closeBtn.target = self; closeBtn.action = #selector(onCloseTapped)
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

    private func refreshButtonHighlights() {
        let onBg = NSColor(hex: 0x2563EB)
        let onBorder = NSColor(hex: 0x93C5FD, alpha: 0.85)
        let offBg = NSColor(hex: 0x1E293B)
        let offBorder = NSColor(white: 1.0, alpha: 0.14)

        func style(_ btn: StyledActionButton, active: Bool, accent: NSColor = onBg) {
            btn.updatePalette(bgColor: active ? accent : offBg, borderColor: active ? onBorder : offBorder)
        }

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
        isHidden = true
        onClose?()
    }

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
}

private extension NSLayoutConstraint {
    func withSplashPriority(_ priority: NSLayoutConstraint.Priority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
