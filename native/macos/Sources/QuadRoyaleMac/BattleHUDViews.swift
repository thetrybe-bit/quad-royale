import AppKit
import CoreGraphics
import Foundation
import QuartzCore

private func makeCenteredScaleTransform(scale: CGFloat, bounds: CGRect) -> CATransform3D {
    let cx = bounds.midX
    let cy = bounds.midY
    var t = CATransform3DMakeTranslation(cx, cy, 0.0)
    t = CATransform3DScale(t, scale, scale, 1.0)
    t = CATransform3DTranslate(t, -cx, -cy, 0.0)
    return t
}

// MARK: - Battle Top HUD Bar (Mute, Bot ∞ Toggle, Leave, Blue/Red Crowns, Timer & Phase Pill)

@MainActor
protocol BattleHUDDelegate: AnyObject {
    func battleHudDidToggleMute()
    func battleHudDidToggleInfiniteElixir()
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

@MainActor
final class BattleTopBarView: NSView {
    weak var delegate: BattleHUDDelegate?

    private let topBarPill = NSView()
    private let muteBtn: StyledActionButton
    private let infiniteBtn: StyledActionButton
    private let leaveBtn: StyledActionButton

    private let blueCrownLabel = NSTextField(labelWithString: "0")
    private let crownColonLabel = NSTextField(labelWithString: ":")
    private let redCrownLabel = NSTextField(labelWithString: "0")
    private let arenaNameLabel = NSTextField(labelWithString: "摩登都市校园")
    private let phasePill = NSTextField(labelWithString: "")
    private let timerLabel = NSTextField(labelWithString: "03:00")

    override init(frame frameRect: NSRect) {
        let circleBg = NSColor(hex: 0x1B2742, alpha: 0.90)
        let circleBorder = NSColor(white: 1.0, alpha: 0.18)
        self.muteBtn = StyledActionButton(title: "🔊", bgColor: circleBg, borderColor: circleBorder, fontSize: 13.0, cornerRadius: 15.0)
        self.infiniteBtn = StyledActionButton(title: "∞", bgColor: circleBg, borderColor: circleBorder, fontSize: 15.0, weight: .heavy, cornerRadius: 15.0)
        self.leaveBtn = StyledActionButton(title: "✕", bgColor: circleBg, borderColor: circleBorder, fontSize: 13.0, weight: .bold, cornerRadius: 15.0)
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
        return topBarPill.frame.contains(local) ? super.hitTest(point) : nil
    }

    private func setupViews() {
        topBarPill.translatesAutoresizingMaskIntoConstraints = false
        topBarPill.wantsLayer = true
        topBarPill.layer?.backgroundColor = NSColor(hex: 0x0E162B, alpha: 0.86).cgColor
        topBarPill.layer?.cornerRadius = 22.0
        topBarPill.layer?.borderWidth = 1.0
        topBarPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        topBarPill.layer?.shadowColor = NSColor.black.cgColor
        topBarPill.layer?.shadowOpacity = 0.42
        topBarPill.layer?.shadowRadius = 10.0
        topBarPill.layer?.shadowOffset = CGSize(width: 0.0, height: -3.0)
        addSubview(topBarPill)

        muteBtn.target = self
        muteBtn.action = #selector(onMute)
        infiniteBtn.target = self
        infiniteBtn.action = #selector(onInfinite)
        leaveBtn.target = self
        leaveBtn.action = #selector(onLeave)
        leaveBtn.toolTip = "退出对局"

        let leftStack = NSStackView(views: [muteBtn, infiniteBtn, leaveBtn])
        leftStack.translatesAutoresizingMaskIntoConstraints = false
        leftStack.orientation = .horizontal
        leftStack.spacing = 6
        topBarPill.addSubview(leftStack)

        muteBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
        muteBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        infiniteBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
        infiniteBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        leaveBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
        leaveBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true

        // Recessed Center Crown Capsule matching stageA_battle_cr.png (● 0 : 0 ●)
        let crownPill = NSView()
        crownPill.translatesAutoresizingMaskIntoConstraints = false
        crownPill.wantsLayer = true
        crownPill.layer?.backgroundColor = NSColor(hex: 0x16223C, alpha: 0.94).cgColor
        crownPill.layer?.cornerRadius = 14.0
        crownPill.layer?.borderWidth = 1.0
        crownPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.12).cgColor
        topBarPill.addSubview(crownPill)

        let blueDot = NSView()
        blueDot.translatesAutoresizingMaskIntoConstraints = false
        blueDot.wantsLayer = true
        blueDot.layer?.backgroundColor = NSColor(hex: 0x3B82F6).cgColor
        blueDot.layer?.cornerRadius = 3.5

        let redDot = NSView()
        redDot.translatesAutoresizingMaskIntoConstraints = false
        redDot.wantsLayer = true
        redDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
        redDot.layer?.cornerRadius = 3.5

        blueCrownLabel.font = GameFont.display(size: 16.0, fallbackWeight: .heavy)
        blueCrownLabel.textColor = NSColor(hex: 0x60A5FA)
        crownColonLabel.font = GameFont.display(size: 14.0, fallbackWeight: .bold)
        crownColonLabel.textColor = NSColor(hex: 0x94A3B8)
        redCrownLabel.font = GameFont.display(size: 16.0, fallbackWeight: .heavy)
        redCrownLabel.textColor = NSColor(hex: 0xF87171)

        let crownStack = NSStackView(views: [blueDot, blueCrownLabel, crownColonLabel, redCrownLabel, redDot])
        crownStack.translatesAutoresizingMaskIntoConstraints = false
        crownStack.orientation = .horizontal
        crownStack.alignment = .centerY
        crownStack.spacing = 6
        crownPill.addSubview(crownStack)

        blueDot.widthAnchor.constraint(equalToConstant: 7).isActive = true
        blueDot.heightAnchor.constraint(equalToConstant: 7).isActive = true
        redDot.widthAnchor.constraint(equalToConstant: 7).isActive = true
        redDot.heightAnchor.constraint(equalToConstant: 7).isActive = true

        // Right cluster: "摩登都市校园" (or Double/Overtime pill) + ZCOOL KuaiLe timer ("02:58")
        arenaNameLabel.font = NSFont.systemFont(ofSize: 10.0, weight: .semibold)
        arenaNameLabel.textColor = NSColor(hex: 0x94A3B8)
        arenaNameLabel.lineBreakMode = .byTruncatingTail
        arenaNameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        phasePill.font = NSFont.systemFont(ofSize: 9.5, weight: .bold)
        phasePill.textColor = .white
        phasePill.alignment = .center
        phasePill.wantsLayer = true
        phasePill.layer?.cornerRadius = 7.0
        phasePill.isHidden = true

        timerLabel.font = GameFont.display(size: 16.5, fallbackWeight: .heavy)
        timerLabel.textColor = .white
        timerLabel.alignment = .right
        timerLabel.setContentCompressionResistancePriority(.required, for: .horizontal)

        let rightStack = NSStackView(views: [arenaNameLabel, phasePill, timerLabel])
        rightStack.translatesAutoresizingMaskIntoConstraints = false
        rightStack.orientation = .horizontal
        rightStack.alignment = .centerY
        rightStack.spacing = 5
        topBarPill.addSubview(rightStack)

        NSLayoutConstraint.activate([
            topBarPill.centerXAnchor.constraint(equalTo: centerXAnchor),
            topBarPill.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            topBarPill.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            topBarPill.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8),
            topBarPill.widthAnchor.constraint(lessThanOrEqualToConstant: 484),
            topBarPill.widthAnchor.constraint(equalTo: widthAnchor, constant: -16).withHudPriority(.defaultHigh),
            topBarPill.heightAnchor.constraint(equalToConstant: 44),

            leftStack.leadingAnchor.constraint(equalTo: topBarPill.leadingAnchor, constant: 8),
            leftStack.centerYAnchor.constraint(equalTo: topBarPill.centerYAnchor),

            crownPill.centerXAnchor.constraint(equalTo: topBarPill.centerXAnchor),
            crownPill.centerYAnchor.constraint(equalTo: topBarPill.centerYAnchor),
            crownPill.heightAnchor.constraint(equalToConstant: 28),
            crownPill.leadingAnchor.constraint(greaterThanOrEqualTo: leftStack.trailingAnchor, constant: 6),

            crownStack.leadingAnchor.constraint(equalTo: crownPill.leadingAnchor, constant: 12),
            crownStack.trailingAnchor.constraint(equalTo: crownPill.trailingAnchor, constant: -12),
            crownStack.centerYAnchor.constraint(equalTo: crownPill.centerYAnchor),

            rightStack.trailingAnchor.constraint(equalTo: topBarPill.trailingAnchor, constant: -12),
            rightStack.centerYAnchor.constraint(equalTo: topBarPill.centerYAnchor),
            rightStack.leadingAnchor.constraint(greaterThanOrEqualTo: crownPill.trailingAnchor, constant: 6),

            phasePill.widthAnchor.constraint(greaterThanOrEqualToConstant: 48),
            phasePill.heightAnchor.constraint(equalToConstant: 18)
        ])
    }

    func setMuted(_ muted: Bool) {
        muteBtn.setButtonTitle(muted ? "🔇" : "🔊")
    }

    func setMatchMode(_ mode: MatchMode) {
        infiniteBtn.isHidden = (mode != .bot)
        leaveBtn.setButtonTitle("✕")
    }

    func setReplayMode(_ isReplay: Bool) {
        if isReplay {
            infiniteBtn.isHidden = true
            leaveBtn.setButtonTitle("✕")
        }
    }

    func applyGlassBlur(_ enabled: Bool) {
        topBarPill.layer?.backgroundColor = NSColor(hex: 0x0E162B, alpha: enabled ? 0.85 : 0.98).cgColor
    }

    /// Converts the blue (mine) or red (enemy) crown counter center into the target view's coordinate space
    func crownAnchorInView(_ targetView: NSView, isMine: Bool) -> CGPoint {
        let lbl = isMine ? blueCrownLabel : redCrownLabel
        let centerInLabel = NSPoint(x: lbl.bounds.midX, y: lbl.bounds.midY)
        return targetView.convert(centerInLabel, from: lbl)
    }

    /// Brief Clash Royale-style scale pop on the scoreboard crown counter when a flying crown lands
    func popCrownScore(isMine: Bool) {
        let lbl = isMine ? blueCrownLabel : redCrownLabel
        lbl.wantsLayer = true
        guard let layer = lbl.layer else { return }
        let b = lbl.bounds
        let anim = CAKeyframeAnimation(keyPath: "transform")
        anim.values = [
            NSValue(caTransform3D: CATransform3DIdentity),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.38, bounds: b)),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.96, bounds: b)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        anim.keyTimes = [0.0, 0.38, 0.72, 1.0]
        anim.duration = 0.28
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(anim, forKey: "crownScorePop")
    }

    func update(snapshot: GameStateSnapshot) {
        let secs = max(0, Int(ceil(snapshot.timeRemaining)))
        let m = secs / 60
        let s = secs % 60
        let formatted = String(format: "%02d:%02d", m, s)
        if timerLabel.stringValue != formatted {
            timerLabel.stringValue = formatted
        }

        let mySide = snapshot.mySide
        let myC = mySide < snapshot.crowns.count ? snapshot.crowns[mySide] : 0
        let enemyIdx = mySide == 0 ? 1 : 0
        let enemyC = enemyIdx < snapshot.crowns.count ? snapshot.crowns[enemyIdx] : 0
        let blueText = "\(myC)"
        let redText = "\(enemyC)"
        if blueCrownLabel.stringValue != blueText { blueCrownLabel.stringValue = blueText }
        if redCrownLabel.stringValue != redText { redCrownLabel.stringValue = redText }

        if snapshot.phase == .overtime {
            arenaNameLabel.isHidden = true
            phasePill.isHidden = false
            phasePill.stringValue = "加时×2"
            phasePill.layer?.backgroundColor = NSColor(hex: 0xDC2626).cgColor
        } else if snapshot.doubleElixir {
            arenaNameLabel.isHidden = true
            phasePill.isHidden = false
            phasePill.stringValue = "双倍×2"
            phasePill.layer?.backgroundColor = NSColor(hex: 0x9333EA).cgColor
        } else {
            arenaNameLabel.isHidden = false
            phasePill.isHidden = true
        }

        let isInf = snapshot.infiniteElixir ?? false
        infiniteBtn.updatePalette(
            bgColor: isInf ? NSColor(hex: 0x9333EA) : NSColor(hex: 0x1B2742, alpha: 0.90),
            borderColor: isInf ? NSColor(hex: 0xF5D0FE, alpha: 0.85) : NSColor(white: 1.0, alpha: 0.18)
        )
    }

    @objc private func onMute() { delegate?.battleHudDidToggleMute() }
    @objc private func onInfinite() { delegate?.battleHudDidToggleInfiniteElixir() }
    @objc private func onLeave() { delegate?.battleHudDidRequestLeave() }
}

// MARK: - Interactive Hand Card Slot (Click-to-Select + Drag-to-Deploy)

@MainActor
final class HandCardSlotView: NSView {
    let slotIndex: Int
    var onDragMove: ((Int, NSPoint) -> Void)?
    var onDragRelease: ((Int, NSPoint, Bool) -> Void)?

    private let imageView = NSImageView()
    private let nameBanner = NSView()
    private let nameLabel = NSTextField(labelWithString: "")
    private let costDrop = ElixirTeardropBadgeView(costText: "", fontSize: 11.5)
    private let keyBadge = NSTextField(labelWithString: "")
    private let pourCurtainView = NSView()
    private let pourEdgeLine = NSView()
    private var pourCurtainHeightConstraint: NSLayoutConstraint?
    private var lastCurtainRatio: Double = 1.0

    private(set) var currentCardId: CardId?
    private var isAffordable: Bool = false
    private var isSelected: Bool = false
    private var mouseDownPoint: NSPoint = .zero
    private var draggedBeyondThreshold: Bool = false

    init(slotIndex: Int) {
        self.slotIndex = slotIndex
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 11.0
        layer?.masksToBounds = true
        layer?.backgroundColor = NSColor(hex: 0x162038, alpha: 0.96).cgColor
        layer?.borderWidth = 1.5
        layer?.borderColor = NSColor(white: 1.0, alpha: 0.18).cgColor
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews() {
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.imageScaling = .scaleProportionallyUpOrDown
        imageView.wantsLayer = true
        imageView.layer?.cornerRadius = 8.0
        imageView.layer?.masksToBounds = true
        addSubview(imageView)

        nameBanner.translatesAutoresizingMaskIntoConstraints = false
        nameBanner.wantsLayer = true
        nameBanner.layer?.backgroundColor = NSColor(hex: 0x0B1020, alpha: 0.94).cgColor
        addSubview(nameBanner)

        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .bold)
        nameLabel.textColor = .white
        nameLabel.alignment = .center
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        nameBanner.addSubview(nameLabel)

        pourCurtainView.translatesAutoresizingMaskIntoConstraints = false
        pourCurtainView.wantsLayer = true
        pourCurtainView.layer?.backgroundColor = NSColor(hex: 0x050812, alpha: 0.62).cgColor
        pourCurtainView.isHidden = true
        addSubview(pourCurtainView)

        pourEdgeLine.translatesAutoresizingMaskIntoConstraints = false
        pourEdgeLine.wantsLayer = true
        pourEdgeLine.layer?.backgroundColor = NSColor(hex: 0xE879F9, alpha: 0.95).cgColor
        pourCurtainView.addSubview(pourEdgeLine)

        let curtainH = pourCurtainView.heightAnchor.constraint(equalTo: heightAnchor, multiplier: 1.0)
        self.pourCurtainHeightConstraint = curtainH

        costDrop.translatesAutoresizingMaskIntoConstraints = false
        addSubview(costDrop)

        keyBadge.translatesAutoresizingMaskIntoConstraints = false
        keyBadge.stringValue = "\(slotIndex + 1)"
        keyBadge.font = NSFont.monospacedDigitSystemFont(ofSize: 8.5, weight: .bold)
        keyBadge.textColor = NSColor(hex: 0xCBD5E1, alpha: 0.85)
        keyBadge.alignment = .center
        keyBadge.wantsLayer = true
        keyBadge.layer?.backgroundColor = NSColor(hex: 0x0F172A, alpha: 0.72).cgColor
        keyBadge.layer?.cornerRadius = 4.5
        addSubview(keyBadge)

        NSLayoutConstraint.activate([
            nameBanner.leadingAnchor.constraint(equalTo: leadingAnchor),
            nameBanner.trailingAnchor.constraint(equalTo: trailingAnchor),
            nameBanner.bottomAnchor.constraint(equalTo: bottomAnchor),
            nameBanner.heightAnchor.constraint(equalToConstant: 20),

            nameLabel.leadingAnchor.constraint(equalTo: nameBanner.leadingAnchor, constant: 3),
            nameLabel.trailingAnchor.constraint(equalTo: nameBanner.trailingAnchor, constant: -3),
            nameLabel.centerYAnchor.constraint(equalTo: nameBanner.centerYAnchor),

            imageView.topAnchor.constraint(equalTo: topAnchor, constant: 3),
            imageView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 3),
            imageView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -3),
            imageView.bottomAnchor.constraint(equalTo: nameBanner.topAnchor, constant: -1),

            costDrop.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            costDrop.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            costDrop.widthAnchor.constraint(equalToConstant: 21),
            costDrop.heightAnchor.constraint(equalToConstant: 25),

            keyBadge.topAnchor.constraint(equalTo: topAnchor, constant: 3),
            keyBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -3),
            keyBadge.widthAnchor.constraint(equalToConstant: 14),
            keyBadge.heightAnchor.constraint(equalToConstant: 14),

            pourCurtainView.topAnchor.constraint(equalTo: topAnchor),
            pourCurtainView.leadingAnchor.constraint(equalTo: leadingAnchor),
            pourCurtainView.trailingAnchor.constraint(equalTo: trailingAnchor),
            curtainH,

            pourEdgeLine.leadingAnchor.constraint(equalTo: pourCurtainView.leadingAnchor),
            pourEdgeLine.trailingAnchor.constraint(equalTo: pourCurtainView.trailingAnchor),
            pourEdgeLine.bottomAnchor.constraint(equalTo: pourCurtainView.bottomAnchor),
            pourEdgeLine.heightAnchor.constraint(equalToConstant: 2.0)
        ])
    }

    func update(cardId: CardId, image: NSImage, elixir: Double, isInfinite: Bool, selected: Bool) {
        let card = CardCatalog.card(for: cardId)
        let cardChanged = (currentCardId != cardId)
        if cardChanged {
            currentCardId = cardId
            imageView.image = image
            costDrop.costText = "\(card.cost)"
            nameLabel.stringValue = card.name
        }

        let costDouble = max(1.0, Double(card.cost))
        let affordable = isInfinite || (elixir + 1e-4 >= costDouble)
        let becameAffordable = (!cardChanged && !isAffordable && affordable)
        isAffordable = affordable
        isSelected = selected
        costDrop.dimmed = !affordable

        if affordable {
            pourCurtainView.isHidden = true
        } else {
            pourCurtainView.isHidden = false
            // Recede top-down as elixir pours in bottom-to-top
            let missingRatio = max(0.02, min(1.0, 1.0 - (elixir / costDouble)))
            if abs(missingRatio - lastCurtainRatio) > 0.005 {
                lastCurtainRatio = missingRatio
                pourCurtainHeightConstraint?.isActive = false
                let nextC = pourCurtainView.heightAnchor.constraint(
                    equalTo: heightAnchor,
                    multiplier: CGFloat(missingRatio)
                )
                nextC.isActive = true
                pourCurtainHeightConstraint = nextC
            }
        }

        if selected {
            layer?.borderWidth = 2.5
            layer?.borderColor = NSColor(hex: 0x38BDF8).cgColor
            layer?.backgroundColor = NSColor(hex: 0x1E3A5F, alpha: 0.98).cgColor
        } else if affordable {
            layer?.borderWidth = 1.6
            layer?.borderColor = NSColor(hex: card.rarity.accentHex, alpha: 0.88).cgColor
            layer?.backgroundColor = NSColor(hex: 0x16223C, alpha: 0.96).cgColor
        } else {
            layer?.borderWidth = 1.0
            layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
            layer?.backgroundColor = NSColor(hex: 0x0F172A, alpha: 0.85).cgColor
        }

        if becameAffordable {
            playReadyBounce()
        }
    }

    private func playReadyBounce() {
        guard let layer else { return }
        let b = bounds
        let scaleAnim = CAKeyframeAnimation(keyPath: "transform")
        scaleAnim.values = [
            NSValue(caTransform3D: CATransform3DIdentity),
            NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.08, bounds: b)),
            NSValue(caTransform3D: CATransform3DIdentity)
        ]
        scaleAnim.keyTimes = [0.0, 0.45, 1.0]
        scaleAnim.duration = 0.22
        scaleAnim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(scaleAnim, forKey: "cardReadyBounce")

        let glowAnim = CABasicAnimation(keyPath: "borderColor")
        glowAnim.fromValue = NSColor(hex: 0xF0ABFC).cgColor
        glowAnim.toValue = layer.borderColor
        glowAnim.duration = 0.34
        layer.add(glowAnim, forKey: "cardReadyGlow")
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        mouseDownPoint = event.locationInWindow
        draggedBeyondThreshold = false
    }

    override func mouseDragged(with event: NSEvent) {
        let pt = event.locationInWindow
        let dist = hypot(pt.x - mouseDownPoint.x, pt.y - mouseDownPoint.y)
        if dist > 6.0 {
            draggedBeyondThreshold = true
        }
        if draggedBeyondThreshold {
            onDragMove?(slotIndex, pt)
        }
    }

    override func mouseUp(with event: NSEvent) {
        let pt = event.locationInWindow
        onDragRelease?(slotIndex, pt, draggedBeyondThreshold)
        draggedBeyondThreshold = false
    }
}

// MARK: - Battle Bottom Dock (Elixir Bar + 4 Hand Slots + Next Card Preview)

@MainActor
final class BattleBottomBarView: NSView {
    weak var delegate: BattleHUDDelegate?

    private let assets: AssetRepository
    private let dockCard = NSView()
    private let elixirOrb = GlossyElixirOrbView(frame: .zero)
    private let elixirTrack = NSView()
    private let elixirFill = NSView()
    private let elixirTicks = ElixirTicksOverlayView(frame: .zero)
    private var elixirFillWidthConstraint: NSLayoutConstraint?
    private var lastElixirRatio: Double = 0.5

    private var handSlotViews: [HandCardSlotView] = []
    private let nextCardImage = NSImageView()
    private let nextCardName = NSTextField(labelWithString: "")
    private var lastNextCard: CardId?

    init(assets: AssetRepository) {
        self.assets = assets
        super.init(frame: .zero)
        setupViews()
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

    func dockRectInWindow() -> NSRect {
        dockCard.convert(dockCard.bounds, to: nil)
    }

    func applyGlassBlur(_ enabled: Bool) {
        dockCard.layer?.backgroundColor = NSColor(hex: 0x0D1426, alpha: enabled ? 0.90 : 0.99).cgColor
    }

    private func setupViews() {
        dockCard.translatesAutoresizingMaskIntoConstraints = false
        dockCard.wantsLayer = true
        dockCard.layer?.backgroundColor = NSColor(hex: 0x0D1426, alpha: 0.92).cgColor
        dockCard.layer?.cornerRadius = 20.0
        dockCard.layer?.borderWidth = 1.1
        dockCard.layer?.borderColor = NSColor(white: 1.0, alpha: 0.16).cgColor
        dockCard.layer?.shadowColor = NSColor.black.cgColor
        dockCard.layer?.shadowOpacity = 0.50
        dockCard.layer?.shadowRadius = 12.0
        dockCard.layer?.shadowOffset = CGSize(width: 0.0, height: -2.0)
        addSubview(dockCard)

        // Top Row: 3D Glossy Purple Elixir Orb + 10-pip Segmented Elixir Bar + Rounded Next-Card Capsule
        elixirOrb.translatesAutoresizingMaskIntoConstraints = false
        dockCard.addSubview(elixirOrb)

        elixirTrack.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.wantsLayer = true
        elixirTrack.layer?.backgroundColor = NSColor(hex: 0x161D33).cgColor
        elixirTrack.layer?.cornerRadius = 5.5
        elixirTrack.layer?.borderWidth = 1.0
        elixirTrack.layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
        elixirTrack.layer?.masksToBounds = true
        dockCard.addSubview(elixirTrack)

        elixirFill.translatesAutoresizingMaskIntoConstraints = false
        elixirFill.wantsLayer = true
        elixirFill.layer?.backgroundColor = NSColor(hex: 0xD946EF).cgColor
        elixirFill.layer?.cornerRadius = 4.5
        elixirTrack.addSubview(elixirFill)

        elixirTicks.translatesAutoresizingMaskIntoConstraints = false
        elixirTrack.addSubview(elixirTicks)

        let widthC = elixirFill.widthAnchor.constraint(equalTo: elixirTrack.widthAnchor, multiplier: 0.5)
        self.elixirFillWidthConstraint = widthC

        // Next Card Capsule matching stageA_battle_cr.png ("下一张 [img] 轮滑冲锋手")
        let nextPill = NSView()
        nextPill.translatesAutoresizingMaskIntoConstraints = false
        nextPill.wantsLayer = true
        nextPill.layer?.backgroundColor = NSColor(hex: 0x151E34, alpha: 0.95).cgColor
        nextPill.layer?.cornerRadius = 14.0
        nextPill.layer?.borderWidth = 1.0
        nextPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.13).cgColor
        dockCard.addSubview(nextPill)

        let nextTitle = NSTextField(labelWithString: "下一张")
        nextTitle.translatesAutoresizingMaskIntoConstraints = false
        nextTitle.font = NSFont.systemFont(ofSize: 9.5, weight: .semibold)
        nextTitle.textColor = NSColor(hex: 0x94A3B8)
        nextTitle.setContentCompressionResistancePriority(.required, for: .horizontal)
        nextPill.addSubview(nextTitle)

        nextCardImage.translatesAutoresizingMaskIntoConstraints = false
        nextCardImage.imageScaling = .scaleProportionallyUpOrDown
        nextCardImage.wantsLayer = true
        nextCardImage.layer?.cornerRadius = 5.0
        nextCardImage.layer?.masksToBounds = true
        nextPill.addSubview(nextCardImage)

        nextCardName.translatesAutoresizingMaskIntoConstraints = false
        nextCardName.font = NSFont.systemFont(ofSize: 10.0, weight: .bold)
        nextCardName.textColor = .white
        nextCardName.lineBreakMode = .byTruncatingTail
        nextCardName.setContentCompressionResistancePriority(.required, for: .horizontal)
        nextCardName.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        nextPill.addSubview(nextCardName)

        // 4 Full-Width Clash Royale Hand Card Slots
        let cardsRow = NSStackView()
        cardsRow.translatesAutoresizingMaskIntoConstraints = false
        cardsRow.orientation = .horizontal
        cardsRow.distribution = .fillEqually
        cardsRow.spacing = 7
        dockCard.addSubview(cardsRow)

        for idx in 0..<4 {
            let slot = HandCardSlotView(slotIndex: idx)
            slot.onDragMove = { [weak self] sIdx, winPt in
                self?.delegate?.battleHudDidDragSlot(sIdx, windowPoint: winPt)
            }
            slot.onDragRelease = { [weak self] sIdx, winPt, moved in
                self?.delegate?.battleHudDidReleaseDrag(sIdx, windowPoint: winPt, didMoveAsDrag: moved)
            }
            handSlotViews.append(slot)
            cardsRow.addArrangedSubview(slot)
        }

        NSLayoutConstraint.activate([
            dockCard.centerXAnchor.constraint(equalTo: centerXAnchor),
            dockCard.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -5),
            dockCard.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 6),
            dockCard.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -6),
            dockCard.widthAnchor.constraint(lessThanOrEqualToConstant: 488),
            dockCard.widthAnchor.constraint(equalTo: widthAnchor, constant: -12).withHudPriority(.defaultHigh),
            dockCard.heightAnchor.constraint(equalToConstant: 138),

            elixirOrb.topAnchor.constraint(equalTo: dockCard.topAnchor, constant: 6),
            elixirOrb.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 9),
            elixirOrb.widthAnchor.constraint(equalToConstant: 32),
            elixirOrb.heightAnchor.constraint(equalToConstant: 32),

            nextPill.centerYAnchor.constraint(equalTo: elixirOrb.centerYAnchor),
            nextPill.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -9),
            nextPill.widthAnchor.constraint(greaterThanOrEqualToConstant: 136),
            nextPill.widthAnchor.constraint(lessThanOrEqualToConstant: 150),
            nextPill.heightAnchor.constraint(equalToConstant: 26),

            nextTitle.leadingAnchor.constraint(equalTo: nextPill.leadingAnchor, constant: 8),
            nextTitle.centerYAnchor.constraint(equalTo: nextPill.centerYAnchor),

            nextCardImage.leadingAnchor.constraint(equalTo: nextTitle.trailingAnchor, constant: 5),
            nextCardImage.centerYAnchor.constraint(equalTo: nextPill.centerYAnchor),
            nextCardImage.widthAnchor.constraint(equalToConstant: 19),
            nextCardImage.heightAnchor.constraint(equalToConstant: 19),

            nextCardName.leadingAnchor.constraint(equalTo: nextCardImage.trailingAnchor, constant: 5),
            nextCardName.trailingAnchor.constraint(equalTo: nextPill.trailingAnchor, constant: -7),
            nextCardName.centerYAnchor.constraint(equalTo: nextPill.centerYAnchor),

            elixirTrack.centerYAnchor.constraint(equalTo: elixirOrb.centerYAnchor),
            elixirTrack.leadingAnchor.constraint(equalTo: elixirOrb.trailingAnchor, constant: 8),
            elixirTrack.trailingAnchor.constraint(equalTo: nextPill.leadingAnchor, constant: -8),
            elixirTrack.heightAnchor.constraint(equalToConstant: 11),

            elixirFill.topAnchor.constraint(equalTo: elixirTrack.topAnchor),
            elixirFill.bottomAnchor.constraint(equalTo: elixirTrack.bottomAnchor),
            elixirFill.leadingAnchor.constraint(equalTo: elixirTrack.leadingAnchor),
            widthC,

            elixirTicks.topAnchor.constraint(equalTo: elixirTrack.topAnchor),
            elixirTicks.bottomAnchor.constraint(equalTo: elixirTrack.bottomAnchor),
            elixirTicks.leadingAnchor.constraint(equalTo: elixirTrack.leadingAnchor),
            elixirTicks.trailingAnchor.constraint(equalTo: elixirTrack.trailingAnchor),

            cardsRow.topAnchor.constraint(equalTo: elixirOrb.bottomAnchor, constant: 5),
            cardsRow.leadingAnchor.constraint(equalTo: dockCard.leadingAnchor, constant: 8),
            cardsRow.trailingAnchor.constraint(equalTo: dockCard.trailingAnchor, constant: -8),
            cardsRow.bottomAnchor.constraint(equalTo: dockCard.bottomAnchor, constant: -7)
        ])
    }

    func update(snapshot: GameStateSnapshot, selectedSlot: Int?) {
        let isInf = snapshot.infiniteElixir ?? false
        let ratio = isInf ? 1.0 : max(0.001, min(1.0, snapshot.elixir / max(1.0, snapshot.maxElixir)))
        let badgeText = isInf ? "∞" : "\(Int(floor(snapshot.elixir)))"
        elixirOrb.valueText = badgeText
        elixirOrb.isInfinite = isInf

        if abs(ratio - lastElixirRatio) > 0.002 {
            lastElixirRatio = ratio
            if let old = elixirFillWidthConstraint {
                old.isActive = false
            }
            let nextC = elixirFill.widthAnchor.constraint(equalTo: elixirTrack.widthAnchor, multiplier: CGFloat(ratio))
            nextC.isActive = true
            elixirFillWidthConstraint = nextC
        }

        if isInf {
            elixirFill.layer?.backgroundColor = NSColor(hex: 0xF59E0B).cgColor
        } else if snapshot.elixir >= snapshot.maxElixir - 0.01 {
            elixirFill.layer?.backgroundColor = NSColor(hex: 0xF0ABFC).cgColor
        } else {
            elixirFill.layer?.backgroundColor = NSColor(hex: 0xD946EF).cgColor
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
        }

        if lastNextCard != snapshot.nextCard {
            lastNextCard = snapshot.nextCard
            nextCardImage.image = assets.cardImage(for: snapshot.nextCard)
            nextCardName.stringValue = CardCatalog.card(for: snapshot.nextCard).name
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

// MARK: - Match Result Modal

@MainActor
final class ResultModalView: NSView {
    var onPlayAgain: (() -> Void)?
    var onReturnLobby: (() -> Void)?

    private let badgeLabel = NSTextField(labelWithString: "胜利")
    private let reasonLabel = NSTextField(wrappingLabelWithString: "")
    private let crownsLabel = NSTextField(labelWithString: "我方 0 : 0 对手")

    override init(frame frameRect: NSRect) {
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
        box.layer?.cornerRadius = 18.0
        box.layer?.borderWidth = 1.2
        box.layer?.borderColor = NSColor(white: 1.0, alpha: 0.18).cgColor
        addSubview(box)

        badgeLabel.translatesAutoresizingMaskIntoConstraints = false
        badgeLabel.font = NSFont.systemFont(ofSize: 28.0, weight: .heavy)
        badgeLabel.alignment = .center
        badgeLabel.wantsLayer = true
        badgeLabel.layer?.cornerRadius = 12.0
        box.addSubview(badgeLabel)

        reasonLabel.translatesAutoresizingMaskIntoConstraints = false
        reasonLabel.font = NSFont.systemFont(ofSize: 14.0, weight: .semibold)
        reasonLabel.textColor = NSColor(hex: 0xE2E8F0)
        reasonLabel.alignment = .center
        box.addSubview(reasonLabel)

        crownsLabel.translatesAutoresizingMaskIntoConstraints = false
        crownsLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 20.0, weight: .heavy)
        crownsLabel.textColor = .white
        crownsLabel.alignment = .center
        box.addSubview(crownsLabel)

        let againBtn = StyledActionButton(
            title: "再来一局",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 14.0,
            cornerRadius: 10.0,
            target: self,
            action: #selector(handleAgain)
        )
        let lobbyBtn = StyledActionButton(
            title: "返回大厅",
            bgColor: NSColor(hex: 0x334155),
            fontSize: 14.0,
            cornerRadius: 10.0,
            target: self,
            action: #selector(handleLobby)
        )
        let btnRow = NSStackView(views: [againBtn, lobbyBtn])
        btnRow.translatesAutoresizingMaskIntoConstraints = false
        btnRow.orientation = .horizontal
        btnRow.distribution = .fillEqually
        btnRow.spacing = 12
        box.addSubview(btnRow)

        NSLayoutConstraint.activate([
            box.centerXAnchor.constraint(equalTo: centerXAnchor),
            box.centerYAnchor.constraint(equalTo: centerYAnchor),
            box.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 16),
            box.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -16),
            box.widthAnchor.constraint(lessThanOrEqualToConstant: 376),
            box.widthAnchor.constraint(equalTo: widthAnchor, constant: -32).withHudPriority(.defaultHigh),
            box.heightAnchor.constraint(equalToConstant: 248),

            badgeLabel.topAnchor.constraint(equalTo: box.topAnchor, constant: 24),
            badgeLabel.centerXAnchor.constraint(equalTo: box.centerXAnchor),
            badgeLabel.widthAnchor.constraint(equalToConstant: 132),
            badgeLabel.heightAnchor.constraint(equalToConstant: 44),

            reasonLabel.topAnchor.constraint(equalTo: badgeLabel.bottomAnchor, constant: 14),
            reasonLabel.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 20),
            reasonLabel.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -20),

            crownsLabel.topAnchor.constraint(equalTo: reasonLabel.bottomAnchor, constant: 12),
            crownsLabel.centerXAnchor.constraint(equalTo: box.centerXAnchor),

            btnRow.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -20),
            btnRow.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 24),
            btnRow.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -24),
            btnRow.heightAnchor.constraint(equalToConstant: 38)
        ])
    }

    func show(winner: MatchWinner, mySide: Side, crowns: [Int], reason: String) {
        let myC = mySide < crowns.count ? crowns[mySide] : 0
        let enemyIdx = mySide == 0 ? 1 : 0
        let enemyC = enemyIdx < crowns.count ? crowns[enemyIdx] : 0

        switch winner {
        case .draw:
            badgeLabel.stringValue = "平局"
            badgeLabel.textColor = NSColor(hex: 0xFDE68A)
            badgeLabel.layer?.backgroundColor = NSColor(hex: 0x854D0E, alpha: 0.7).cgColor
            reasonLabel.stringValue = reason.isEmpty ? "势均力敌 · 平局收场" : reason
        case .side(let wSide) where wSide == mySide:
            badgeLabel.stringValue = "胜利"
            badgeLabel.textColor = NSColor(hex: 0x93C5FD)
            badgeLabel.layer?.backgroundColor = NSColor(hex: 0x1D4ED8, alpha: 0.78).cgColor
            reasonLabel.stringValue = reason
        default:
            badgeLabel.stringValue = "惜败"
            badgeLabel.textColor = NSColor(hex: 0xFECACA)
            badgeLabel.layer?.backgroundColor = NSColor(hex: 0x991B1B, alpha: 0.78).cgColor
            if enemyC >= 3 || reason.contains("国王塔") || reason.contains("主塔") {
                reasonLabel.stringValue = "我方国王塔被摧毁"
            } else if reason.contains("皇冠") {
                reasonLabel.stringValue = "皇冠数量落后 · 对局结束"
            } else {
                reasonLabel.stringValue = reason
            }
        }

        crownsLabel.stringValue = "我方 \(myC)  :  \(enemyC) 对手"
        isHidden = false
    }

    @objc private func handleAgain() { onPlayAgain?() }
    @objc private func handleLobby() { onReturnLobby?() }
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
    private let numberLabel = NSTextField(labelWithString: "")
    private let subLabel = NSTextField(labelWithString: "")
    private var triggerSeq: Int = 0

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        isHidden = true

        numberLabel.translatesAutoresizingMaskIntoConstraints = false
        numberLabel.font = GameFont.display(size: 84.0, fallbackWeight: .heavy)
        numberLabel.textColor = NSColor(hex: 0xFEF08A)
        numberLabel.alignment = .center
        numberLabel.wantsLayer = true
        numberLabel.shadow = {
            let s = NSShadow()
            s.shadowColor = NSColor(white: 0.0, alpha: 0.78)
            s.shadowBlurRadius = 10.0
            s.shadowOffset = NSSize(width: 0, height: -2)
            return s
        }()
        addSubview(numberLabel)

        subLabel.translatesAutoresizingMaskIntoConstraints = false
        subLabel.font = NSFont.systemFont(ofSize: 13.0, weight: .heavy)
        subLabel.textColor = NSColor(hex: 0xFDE68A)
        subLabel.alignment = .center
        addSubview(subLabel)

        NSLayoutConstraint.activate([
            numberLabel.centerXAnchor.constraint(equalTo: centerXAnchor),
            numberLabel.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -24),
            subLabel.topAnchor.constraint(equalTo: numberLabel.bottomAnchor, constant: -4),
            subLabel.centerXAnchor.constraint(equalTo: centerXAnchor)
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
        numberLabel.stringValue = "\(number)"
        numberLabel.textColor = (number <= 3) ? NSColor(hex: 0xFF453A) : NSColor(hex: 0xFEF08A)
        subLabel.stringValue = isOvertime ? "加时赛倒计时" : "常规赛最后倒计时"
        subLabel.textColor = (number <= 3) ? NSColor(hex: 0xFCA5A5) : NSColor(hex: 0xFDE68A)
        isHidden = false
        layoutSubtreeIfNeeded()

        if let lblLayer = numberLabel.layer {
            lblLayer.removeAllAnimations()
            let b = numberLabel.bounds
            let scaleAnim = CAKeyframeAnimation(keyPath: "transform")
            scaleAnim.values = [
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 0.52, bounds: b)),
                NSValue(caTransform3D: makeCenteredScaleTransform(scale: 1.18, bounds: b)),
                NSValue(caTransform3D: CATransform3DIdentity)
            ]
            scaleAnim.keyTimes = [0.0, 0.34, 1.0]
            scaleAnim.duration = 0.42
            scaleAnim.timingFunction = CAMediaTimingFunction(name: .easeOut)
            lblLayer.add(scaleAnim, forKey: "countdownScale")

            let fadeAnim = CAKeyframeAnimation(keyPath: "opacity")
            fadeAnim.values = [0.0, 1.0, 0.92, 0.0]
            fadeAnim.keyTimes = [0.0, 0.14, 0.72, 1.0]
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
        numberLabel.layer?.removeAllAnimations()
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
