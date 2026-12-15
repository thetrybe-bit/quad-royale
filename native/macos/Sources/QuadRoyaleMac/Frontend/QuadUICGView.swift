import AppKit
import CoreGraphics
import CoreImage

// MARK: - QuadUICGView Delegate

@MainActor
protocol QuadUICGViewDelegate: AnyObject {
    func quadUIView(_ view: QuadUICGView, didTriggerAction action: QuadActionId, param: String?, index: Int?)
    func quadUIView(_ view: QuadUICGView, didChangeInput fieldKey: String, value: String)
    func quadUIView(_ view: QuadUICGView, didSubmitInput fieldKey: String, value: String)
    func quadUIViewDidEndInputFocus(_ view: QuadUICGView)
    func quadUIView(_ view: QuadUICGView, didDragHandSlot slot: Int, windowPoint: NSPoint)
    func quadUIView(_ view: QuadUICGView, didReleaseHandSlot slot: Int, windowPoint: NSPoint, didDrag: Bool)
}

// MARK: - Pure CoreGraphics + CoreText QuadUI Renderer

@MainActor
final class QuadUICGView: NSView, NSTextFieldDelegate {
    override var isFlipped: Bool { true }

    weak var delegate: QuadUICGViewDelegate?

    private let bundle: QuadUiBundle
    private let assets: FrontendAssetCache

    private var activeBaseScreen: QuadScreenKey? = .lobbyBattle
    private var showResultOverlay: Bool = false
    private var showWaitingOverlay: Bool = false
    private var showModeModal: Bool = false
    private var showSettingsModal: Bool = false
    private var showToastOverlay: Bool = false

    private var uiState = QuadUiState()
    private var evaluatedLayers: [(screen: QuadScreenKey, layout: QuadLayoutResult)] = []
    private var scrollOffsets: [String: Double] = [:]

    // Pointer / drag state
    private var hoverHitKey: String?
    private var pressedHitKey: String?
    private var downHit: QuadHitRect?
    private var downWindowPoint: NSPoint = .zero
    private var draggingHandSlot: Int?
    private var draggedBeyondThreshold: Bool = false

    // Floating native text input (shared single field for focus_room_code / focus_server)
    private let floatingField = NSTextField(frame: .zero)
    private var activeInputFieldKey: String?
    private var lastSyncedInputKey: String?
    private var activeInputMaxLen: Int = 64
    private var inputRects: [String: CGRect] = [:]
    private var isSyncingFieldProgrammatically: Bool = false

    // Cached CGImages (already converted once per artKey; drawn exclusively through drawFlippedCGImage)
    private var colorImageCache: [String: CGImage] = [:]
    private var grayImageCache: [String: CGImage] = [:]
    private var colorCache: [String: NSColor] = [:]
    private let ciContext = CIContext(options: nil)

    // Animation uniforms
    private var animTime: CFTimeInterval = 0
    private var lastTickTime: CFTimeInterval = 0
    private var resultAnimStartTime: CFTimeInterval?
    private var confettiSeeds: [(xRatio: Double, speed: Double, swayAmp: Double, phase: Double, size: Double, hex: String)] = []

    private var trackingArea: NSTrackingArea?

    init(bundle: QuadUiBundle, assets: FrontendAssetCache, frame: NSRect = .zero) {
        self.bundle = bundle
        self.assets = assets
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = NSColor.clear.cgColor
        setupFloatingField()
        setupConfettiSeeds()
        rebuildLayout()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupFloatingField() {
        floatingField.isHidden = true
        floatingField.delegate = self
        floatingField.isBordered = false
        floatingField.isBezeled = false
        floatingField.drawsBackground = false
        floatingField.focusRingType = .none
        floatingField.textColor = NSColor(hex: 0xF8FAFC)
        floatingField.font = GameFont.display(size: 13.5, fallbackWeight: .bold)
        floatingField.maximumNumberOfLines = 1
        floatingField.cell?.usesSingleLineMode = true
        floatingField.cell?.wraps = false
        floatingField.cell?.isScrollable = true
        addSubview(floatingField)
    }

    private func setupConfettiSeeds() {
        let palette = ["#FACC15", "#38BDF8", "#FB7185", "#4ADE80", "#C084FC", "#F97316"]
        var seeds: [(Double, Double, Double, Double, Double, String)] = []
        for i in 0..<44 {
            let f = Double(i)
            let xR = ((f * 37.0 + 13.0).truncatingRemainder(dividingBy: 100.0)) / 100.0
            let sp = 0.24 + ((f * 19.0).truncatingRemainder(dividingBy: 17.0)) / 40.0
            let sw = 10.0 + ((f * 11.0).truncatingRemainder(dividingBy: 14.0))
            let ph = f * 0.73
            let sz = 4.5 + ((f * 7.0).truncatingRemainder(dividingBy: 5.0))
            seeds.append((xR, sp, sw, ph, sz, palette[i % palette.count]))
        }
        confettiSeeds = seeds
    }

    // MARK: - Public API

    func apply(
        baseScreen: QuadScreenKey?,
        state: QuadUiState,
        waiting: Bool,
        modeModal: Bool,
        settingsModal: Bool,
        resultOverlay: Bool,
        toast: Bool
    ) {
        let resultJustOpened = (!self.showResultOverlay && resultOverlay)
        self.activeBaseScreen = baseScreen
        self.uiState = state
        self.showWaitingOverlay = waiting
        self.showModeModal = modeModal
        self.showSettingsModal = settingsModal
        self.showResultOverlay = resultOverlay
        self.showToastOverlay = toast

        if resultJustOpened {
            resultAnimStartTime = animTime
        } else if !resultOverlay {
            resultAnimStartTime = nil
        }

        rebuildLayout()
        syncFloatingFieldVisibilityAndFrame()
        needsDisplay = true
    }

    func updateStateOnly(_ state: QuadUiState) {
        self.uiState = state
        rebuildLayout()
        syncFloatingFieldVisibilityAndFrame()
        needsDisplay = true
    }

    func tick(now: CFTimeInterval) {
        let dt = lastTickTime > 0 ? min(0.05, max(0.0, now - lastTickTime)) : 0.016
        lastTickTime = now
        animTime += dt

        if hasAnimatedPrimitivesVisible() {
            needsDisplay = true
        }
    }

    func focusTextInput(fieldKey: String) {
        activeInputFieldKey = fieldKey
        syncFloatingFieldVisibilityAndFrame(activateResponder: true)
        needsDisplay = true
    }

    func blurTextInput() {
        activeInputFieldKey = nil
        lastSyncedInputKey = nil
        if window?.firstResponder === floatingField.currentEditor() || window?.firstResponder === floatingField {
            window?.makeFirstResponder(nil)
        }
        floatingField.isHidden = true
        needsDisplay = true
    }

    func resetScroll(forKey key: String) {
        scrollOffsets[key] = 0
        rebuildLayout()
        needsDisplay = true
    }

    /// Screen-space (bottom-left window coordinates) anchor of the result/HUD right crown badge for flying crown VFX.
    func rightCrownAnchorInSuperview(isMyCrown: Bool) -> CGPoint {
        let w = bounds.width
        return CGPoint(x: w - 31.0, y: bounds.height - (isMyCrown ? 406.0 : 352.0))
    }

    // MARK: - Layout & Stacking

    private func activeScreenStack() -> [QuadScreenKey] {
        var list: [QuadScreenKey] = []
        if let base = activeBaseScreen {
            list.append(base)
        }
        if showResultOverlay { list.append(.resultOverlay) }
        if showWaitingOverlay { list.append(.waiting) }
        if showModeModal { list.append(.modalModes) }
        if showSettingsModal { list.append(.modalSettings) }
        if showToastOverlay { list.append(.toast) }
        return list
    }

    private func rebuildLayout() {
        let w = Double(max(1.0, bounds.width))
        let h = Double(max(1.0, bounds.height))
        var layers: [(QuadScreenKey, QuadLayoutResult)] = []
        var capturedInputs: [String: CGRect] = [:]

        for screen in activeScreenStack() {
            let res = QuadLayoutSolver.evaluate(
                screen: screen,
                bundle: bundle,
                width: w,
                height: h,
                state: uiState,
                scrollOffsets: scrollOffsets
            )
            for (sk, maxVal) in res.scrollRanges {
                let current = scrollOffsets[sk] ?? 0
                if current > maxVal {
                    scrollOffsets[sk] = maxVal
                } else if current < 0 {
                    scrollOffsets[sk] = 0
                }
            }
            for op in res.draws where op.kind == .textInput {
                if let fk = op.props.str("fieldKey") {
                    capturedInputs[fk] = op.rect.cgRect
                }
            }
            layers.append((screen, res))
        }
        evaluatedLayers = layers
        inputRects = capturedInputs
    }

    private func hasAnimatedPrimitivesVisible() -> Bool {
        if showResultOverlay || showWaitingOverlay { return true }
        for (_, layer) in evaluatedLayers {
            for op in layer.draws {
                if op.kind == .elixirDrop && (op.props.bool("pulse") == true || op.props.bool("goldGlow") == true) {
                    return true
                }
                if op.kind == .progressBar && op.props.bool("shimmer") == true {
                    return true
                }
                if op.kind == .crown && op.props.bool("starburst") == true {
                    return true
                }
                if op.kind == .textInput && op.props.bool("focused") == true {
                    return true
                }
                if op.kind == .cardTile {
                    if (op.props.num("cycleSlide") ?? 0) > 0.001
                        || (op.props.num("dealDelay") ?? 0) > 0.001
                        || (op.props.num("readyFlash") ?? 0) > 0.001 {
                        return true
                    }
                }
            }
        }
        return false
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        rebuildLayout()
        syncFloatingFieldVisibilityAndFrame()
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let trackingArea {
            removeTrackingArea(trackingArea)
        }
        let ta = NSTrackingArea(
            rect: bounds,
            options: [.activeInKeyWindow, .mouseMoved, .mouseEnteredAndExited, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(ta)
        trackingArea = ta
    }

    // MARK: - Hit Testing & Mouse / Scroll Events

    private func hitKey(_ hit: QuadHitRect) -> String {
        "\(hit.action.rawValue)|\(hit.id ?? "")|\(hit.param ?? "")|\(hit.index ?? -1)"
    }

    private func topHit(atLocal point: NSPoint) -> QuadHitRect? {
        for layer in evaluatedLayers.reversed() {
            if let hit = QuadLayoutSolver.hitTest(x: Double(point.x), y: Double(point.y), layout: layer.layout) {
                return hit
            }
            if layer.screen == .waiting {
                return QuadHitRect(
                    id: "waiting_blocker",
                    rect: QuadRect(x: 0, y: 0, w: Double(bounds.width), h: Double(bounds.height)),
                    clip: nil,
                    action: .none,
                    param: nil,
                    index: nil,
                    blocksPointer: true,
                    cursor: nil
                )
            }
        }
        return nil
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard !isHidden, let superview else { return nil }
        let local = convert(point, from: superview)
        guard bounds.contains(local) else { return nil }
        if !floatingField.isHidden && floatingField.frame.contains(local) {
            return floatingField.hitTest(local) ?? floatingField
        }
        return topHit(atLocal: local) != nil ? self : nil
    }

    override func mouseMoved(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let hit = topHit(atLocal: local)
        let newKey = hit.flatMap { $0.action != .none ? hitKey($0) : nil }
        if newKey != hoverHitKey {
            hoverHitKey = newKey
            needsDisplay = true
        }
        if let hit, hit.action != .none {
            if hit.cursor == "text" {
                NSCursor.iBeam.set()
            } else {
                NSCursor.pointingHand.set()
            }
        } else {
            NSCursor.arrow.set()
        }
    }

    override func mouseExited(with event: NSEvent) {
        if hoverHitKey != nil {
            hoverHitKey = nil
            needsDisplay = true
        }
        NSCursor.arrow.set()
    }

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let hit = topHit(atLocal: local)
        downHit = hit
        downWindowPoint = event.locationInWindow
        draggedBeyondThreshold = false

        if activeInputFieldKey != nil {
            let clickingInput = (hit?.action == .focusRoomCode || hit?.action == .focusServer)
            if !clickingInput {
                blurTextInput()
                delegate?.quadUIViewDidEndInputFocus(self)
            }
        }

        guard let hit, hit.action != .none else {
            pressedHitKey = nil
            return
        }

        pressedHitKey = hitKey(hit)
        if hit.action == .handSlotDown {
            draggingHandSlot = hit.index ?? 0
        }
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        if let slot = draggingHandSlot {
            let dist = hypot(
                event.locationInWindow.x - downWindowPoint.x,
                event.locationInWindow.y - downWindowPoint.y
            )
            if dist > 6.0 {
                draggedBeyondThreshold = true
                if pressedHitKey != nil {
                    pressedHitKey = nil
                    needsDisplay = true
                }
            }
            if draggedBeyondThreshold {
                delegate?.quadUIView(self, didDragHandSlot: slot, windowPoint: event.locationInWindow)
            }
            return
        }

        let local = convert(event.locationInWindow, from: nil)
        let hit = topHit(atLocal: local)
        let downKey = downHit.map(hitKey)
        let curKey = hit.map(hitKey)
        let nextPressed = (downKey != nil && downKey == curKey) ? downKey : nil
        if nextPressed != pressedHitKey {
            pressedHitKey = nextPressed
            needsDisplay = true
        }
    }

    override func mouseUp(with event: NSEvent) {
        if pressedHitKey != nil {
            pressedHitKey = nil
            needsDisplay = true
        }

        if let slot = draggingHandSlot {
            draggingHandSlot = nil
            let didDrag = draggedBeyondThreshold
            draggedBeyondThreshold = false
            downHit = nil
            delegate?.quadUIView(self, didReleaseHandSlot: slot, windowPoint: event.locationInWindow, didDrag: didDrag)
            return
        }

        let local = convert(event.locationInWindow, from: nil)
        let upHit = topHit(atLocal: local)
        defer { downHit = nil }

        guard let down = downHit, down.action != .none, let up = upHit else { return }
        if down.action == up.action && down.param == up.param && down.index == up.index {
            if down.action == .focusRoomCode {
                activeInputFieldKey = "room_code"
            } else if down.action == .focusServer {
                activeInputFieldKey = "server_addr"
            }
            delegate?.quadUIView(self, didTriggerAction: down.action, param: down.param, index: down.index)
        }
    }

    override func scrollWheel(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        let px = Double(local.x)
        let py = Double(local.y)

        for layer in evaluatedLayers.reversed() {
            for sb in layer.layout.scrollBounds.reversed() where sb.rect.contains(x: px, y: py) {
                let deltaY = event.hasPreciseScrollingDeltas ? Double(event.scrollingDeltaY) : Double(event.scrollingDeltaY) * 14.0
                let current = scrollOffsets[sb.key] ?? 0
                let next = min(max(0.0, current - deltaY), sb.maxScroll)
                if abs(next - current) > 0.1 {
                    scrollOffsets[sb.key] = next
                    rebuildLayout()
                    needsDisplay = true
                }
                return
            }
        }
        super.scrollWheel(with: event)
    }

    // MARK: - Floating Native TextField Synchronization

    private func syncFloatingFieldVisibilityAndFrame(activateResponder: Bool = false) {
        let wantsRoom = uiState.flags["focusRoomCode"] ?? false
        let wantsServer = uiState.flags["focusServer"] ?? false
        let targetKey: String? = wantsServer ? "server_addr" : (wantsRoom ? "room_code" : activeInputFieldKey)

        guard let key = targetKey, let rect = inputRects[key], rect.width > 16, rect.height > 12 else {
            if !floatingField.isHidden {
                floatingField.isHidden = true
            }
            lastSyncedInputKey = nil
            return
        }

        activeInputFieldKey = key
        let textKey = (key == "room_code") ? "roomCodeInput" : "serverInput"
        let currentVal = uiState.strings[textKey] ?? ""
        activeInputMaxLen = (key == "room_code") ? 4 : 64

        let insetRect = rect.insetBy(dx: 8.0, dy: max(4.0, (rect.height - 20.0) * 0.5))
        if abs(floatingField.frame.origin.x - insetRect.origin.x) > 0.5
            || abs(floatingField.frame.origin.y - insetRect.origin.y) > 0.5
            || abs(floatingField.frame.size.width - insetRect.size.width) > 0.5
            || abs(floatingField.frame.size.height - insetRect.size.height) > 0.5 {
            floatingField.frame = insetRect
        }
        if lastSyncedInputKey != key {
            floatingField.font = GameFont.display(size: key == "room_code" ? 14.0 : 12.5, fallbackWeight: .bold)
            floatingField.alignment = (key == "room_code") ? .center : .left
            lastSyncedInputKey = key
        }

        if floatingField.stringValue != currentVal {
            isSyncingFieldProgrammatically = true
            floatingField.stringValue = currentVal
            isSyncingFieldProgrammatically = false
        }

        if floatingField.isHidden {
            floatingField.isHidden = false
        }
        if activateResponder, let win = window, win.firstResponder !== floatingField.currentEditor() {
            win.makeFirstResponder(floatingField)
        }
    }

    func controlTextDidChange(_ obj: Notification) {
        guard !isSyncingFieldProgrammatically, let key = activeInputFieldKey else { return }
        var val = floatingField.stringValue
        if key == "room_code" {
            val = val.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
        }
        if val.count > activeInputMaxLen {
            val = String(val.prefix(activeInputMaxLen))
        }
        if floatingField.stringValue != val {
            isSyncingFieldProgrammatically = true
            floatingField.stringValue = val
            isSyncingFieldProgrammatically = false
        }
        delegate?.quadUIView(self, didChangeInput: key, value: val)
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        guard let key = activeInputFieldKey else { return false }
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            delegate?.quadUIView(self, didSubmitInput: key, value: floatingField.stringValue)
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            blurTextInput()
            delegate?.quadUIViewDidEndInputFocus(self)
            return true
        }
        return false
    }

    // MARK: - CoreGraphics Drawing Pipeline

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        func renderOp(_ op: QuadDrawOp, screen: QuadScreenKey) {
            if op.rect.w <= 0.1 || op.rect.h <= 0.1 { return }
            let hasClip = (op.clip != nil)
            if let clip = op.clip {
                ctx.saveGState()
                ctx.clip(to: clip.cgRect)
            }
            drawOp(op, screen: screen, ctx: ctx)
            if hasClip {
                ctx.restoreGState()
            }
        }

        for (screen, layer) in evaluatedLayers {
            if screen == .resultOverlay {
                drawResultConfettiBackdrop(ctx: ctx)
            }
            var deferredHeroElixirs: [QuadDrawOp] = []
            for op in layer.draws {
                if op.kind == .elixirDrop && op.props.str("elixirStyle") == "hero_overlap" {
                    deferredHeroElixirs.append(op)
                    continue
                }
                renderOp(op, screen: screen)
                if op.kind == .progressBar && !deferredHeroElixirs.isEmpty {
                    for orb in deferredHeroElixirs {
                        renderOp(orb, screen: screen)
                    }
                    deferredHeroElixirs.removeAll()
                }
            }
            for orb in deferredHeroElixirs {
                renderOp(orb, screen: screen)
            }
        }
    }

    // MARK: - CoreGraphics Safety & Coordinate Helpers

    private func safeRoundedRectPath(rect: CGRect, radius: CGFloat) -> CGPath {
        let clampedR = min(max(0, radius), min(rect.width, rect.height) * 0.5)
        guard clampedR > 0.01 else {
            return CGPath(rect: rect, transform: nil)
        }
        return CGPath(roundedRect: rect, cornerWidth: clampedR, cornerHeight: clampedR, transform: nil)
    }

    /// Mandatory CGImage draw helper inside `isFlipped == true` views: flips Y inside target rect so images never render upside down.
    private func drawFlippedCGImage(_ cgImage: CGImage, in rect: CGRect, context ctx: CGContext, clipRadius: CGFloat = 0, alpha: CGFloat = 1.0) {
        guard rect.width > 0.5, rect.height > 0.5 else { return }
        ctx.saveGState()
        if clipRadius > 0 {
            ctx.addPath(safeRoundedRectPath(rect: rect, radius: clipRadius))
            ctx.clip()
        }
        if alpha < 0.999 {
            ctx.setAlpha(alpha)
        }
        ctx.translateBy(x: 0, y: rect.minY + rect.maxY)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(cgImage, in: rect)
        ctx.restoreGState()
    }

    private func color(_ hex: String?, fallback: UInt32 = 0xFFFFFF, alpha: CGFloat = 1.0) -> NSColor {
        let cacheKey = "\(hex ?? "nil")_\(alpha)"
        if let cached = colorCache[cacheKey] { return cached }
        let base = NSColor.fromCSSHex(hex, fallback: NSColor(hex: fallback))
        let out = alpha < 0.999 ? base.withAlphaComponent(alpha) : base
        colorCache[cacheKey] = out
        return out
    }

    private func drawVerticalGradient(
        ctx: CGContext,
        rect: CGRect,
        topColor: NSColor,
        botColor: NSColor,
        clipPath: CGPath? = nil
    ) {
        let space = CGColorSpaceCreateDeviceRGB()
        guard let grad = CGGradient(
            colorsSpace: space,
            colors: [topColor.cgColor, botColor.cgColor] as CFArray,
            locations: [0.0, 1.0]
        ) else { return }
        ctx.saveGState()
        if let clipPath {
            ctx.addPath(clipPath)
            ctx.clip()
        } else {
            ctx.clip(to: rect)
        }
        ctx.drawLinearGradient(
            grad,
            start: CGPoint(x: rect.midX, y: rect.minY),
            end: CGPoint(x: rect.midX, y: rect.maxY),
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
        ctx.restoreGState()
    }

    private func drawRadialGlow(ctx: CGContext, center: CGPoint, radius: CGFloat, innerColor: NSColor, outerColor: NSColor) {
        let space = CGColorSpaceCreateDeviceRGB()
        guard let grad = CGGradient(
            colorsSpace: space,
            colors: [innerColor.cgColor, outerColor.cgColor] as CFArray,
            locations: [0.0, 1.0]
        ) else { return }
        ctx.drawRadialGradient(grad, startCenter: center, startRadius: 0, endCenter: center, endRadius: radius, options: [.drawsAfterEndLocation])
    }

    private func cgImage(forArtKey artKey: String, fallbackTitle: String = "") -> CGImage? {
        if artKey.isEmpty { return nil }
        if let cached = colorImageCache[artKey] { return cached }
        let nsImg: NSImage?
        if artKey == "arena_campus" {
            nsImg = assets.arenaCampusImage()
        } else if let cid = CardId(rawValue: artKey) {
            nsImg = assets.cardImage(for: cid)
        } else {
            nsImg = assets.spriteImage(named: artKey, fallbackTitle: fallbackTitle, accentHex: 0x38BDF8)
        }
        guard let nsImg else { return nil }
        var proposedRect = NSRect(origin: .zero, size: nsImg.size)
        guard let cg = nsImg.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil) else { return nil }
        colorImageCache[artKey] = cg
        return cg
    }

    private func grayCGImage(forArtKey artKey: String, source: CGImage) -> CGImage {
        if let cached = grayImageCache[artKey] { return cached }
        let ciImg = CIImage(cgImage: source)
        let filter = CIFilter(name: "CIColorControls")
        filter?.setValue(ciImg, forKey: kCIInputImageKey)
        filter?.setValue(0.0, forKey: kCIInputSaturationKey)
        filter?.setValue(-0.08, forKey: kCIInputBrightnessKey)
        filter?.setValue(1.06, forKey: kCIInputContrastKey)
        if let out = filter?.outputImage,
           let cg = ciContext.createCGImage(out, from: ciImg.extent) {
            grayImageCache[artKey] = cg
            return cg
        }
        grayImageCache[artKey] = source
        return source
    }

    private func drawOp(_ op: QuadDrawOp, screen: QuadScreenKey, ctx: CGContext) {
        let rect = op.rect.cgRect
        switch op.kind {
        case .vbox, .hbox, .zbox, .grid:
            drawContainerDebugOrTint(op: op, rect: rect, ctx: ctx)
        case .diamondBg:
            drawDiamondBg(rect: rect, ctx: ctx)
        case .panel:
            drawPanel(op: op, rect: rect, ctx: ctx)
        case .bevelBtn:
            drawBevelBtn(op: op, rect: rect, ctx: ctx)
        case .text:
            drawTextOp(op: op, rect: rect, ctx: ctx)
        case .image:
            drawImageOp(op: op, rect: rect, ctx: ctx)
        case .levelStar:
            drawLevelStar(op: op, rect: rect, ctx: ctx)
        case .elixirDrop:
            drawElixirDrop(op: op, rect: rect, ctx: ctx)
        case .crown:
            drawCrown(op: op, rect: rect, screen: screen, ctx: ctx)
        case .swallowRibbon:
            drawSwallowRibbon(op: op, rect: rect, ctx: ctx)
        case .velvetCushion:
            drawVelvetCushion(op: op, rect: rect, ctx: ctx)
        case .progressBar:
            drawProgressBar(op: op, rect: rect, ctx: ctx)
        case .arenaPedestal:
            drawArenaPedestal(op: op, rect: rect, ctx: ctx)
        case .navBar:
            drawNavBar(op: op, rect: rect, ctx: ctx)
        case .cardTile:
            drawCardTile(op: op, rect: rect, ctx: ctx)
        case .icon:
            let name = op.props.str("icon") ?? "star"
            let cHex = op.props.str("iconColor") ?? op.props.str("colorHex")
            let tint = color(cHex, fallback: 0xFFFFFF)
            drawIcon(name: name, in: rect, color: tint, ctx: ctx)
        case .textInput:
            drawTextInput(op: op, rect: rect, ctx: ctx)
        }
    }

    private func drawContainerDebugOrTint(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        if let topHex = op.props.str("topHex"), let botHex = op.props.str("botHex") {
            let r = CGFloat(op.props.num("radius") ?? 0)
            let path = safeRoundedRectPath(rect: rect, radius: r)
            drawVerticalGradient(ctx: ctx, rect: rect, topColor: color(topHex), botColor: color(botHex), clipPath: path)
        } else if let topHex = op.props.str("topHex") {
            ctx.saveGState()
            ctx.setFillColor(color(topHex).cgColor)
            ctx.fill(rect)
            ctx.restoreGState()
        }
    }

    // MARK: - Primitive 1: diamond_bg

    private func drawDiamondBg(rect: CGRect, ctx: CGContext) {
        let tok = bundle.tokens.diamondBg
        ctx.saveGState()
        ctx.clip(to: rect)
        ctx.setFillColor(color(tok.tileDark).cgColor)
        ctx.fill(rect)

        let tile = CGFloat(tok.tileSize)
        let diag = tile * 1.41421356
        let lightColor = color(tok.tileLight, alpha: 0.42).cgColor
        ctx.setFillColor(lightColor)

        let cols = Int(ceil(rect.width / diag)) + 2
        let rows = Int(ceil(rect.height / (diag * 0.5))) + 2
        for r in -1...rows {
            let cy = rect.minY + CGFloat(r) * (diag * 0.5)
            let shiftX: CGFloat = (r % 2 == 0) ? 0 : (diag * 0.5)
            for c in -1...cols {
                let cx = rect.minX + CGFloat(c) * diag + shiftX
                let p = CGMutablePath()
                p.move(to: CGPoint(x: cx, y: cy - diag * 0.5))
                p.addLine(to: CGPoint(x: cx + diag * 0.5, y: cy))
                p.addLine(to: CGPoint(x: cx, y: cy + diag * 0.5))
                p.addLine(to: CGPoint(x: cx - diag * 0.5, y: cy))
                p.closeSubpath()
                ctx.addPath(p)
                ctx.fillPath()
            }
        }

        // Top sunlit bloom
        drawRadialGlow(
            ctx: ctx,
            center: CGPoint(x: rect.midX, y: rect.minY + rect.height * 0.16),
            radius: max(rect.width, rect.height) * 0.62,
            innerColor: color(tok.topGlow, alpha: 0.34),
            outerColor: color(tok.topGlow, alpha: 0.0)
        )

        // Subtle dark corner vignette
        drawRadialGlow(
            ctx: ctx,
            center: CGPoint(x: rect.midX, y: rect.midY),
            radius: hypot(rect.width, rect.height) * 0.64,
            innerColor: color(tok.vignette, alpha: 0.0),
            outerColor: color(tok.vignette, alpha: 0.58)
        )
        ctx.restoreGState()
    }

    // MARK: - Primitive 2: panel (incl. battle tray theme & next_card_well)

    private func drawPanel(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let radius = CGFloat(p.num("radius") ?? 10)
        let strokeW = CGFloat(p.num("strokeW") ?? 1.5)
        let variant = p.str("variant")

        if variant == "tray_next" {
            let themeKey = uiState.strings["trayTheme"] ?? "wood"
            let tray = bundle.tokens.trays[themeKey] ?? bundle.tokens.trays["wood"]
            let nextBg = color(tray?.nextBg, fallback: 0x2C1E14)
            let stroke = color(tray?.stroke, fallback: 0x1F130B)
            let path = safeRoundedRectPath(rect: rect, radius: radius)
            ctx.saveGState()
            ctx.addPath(path)
            ctx.setFillColor(nextBg.cgColor)
            ctx.fillPath()
            drawVerticalGradient(
                ctx: ctx,
                rect: CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: min(14, rect.height * 0.3)),
                topColor: NSColor(white: 0, alpha: 0.36),
                botColor: NSColor(white: 0, alpha: 0.0),
                clipPath: path
            )
            if strokeW > 0 {
                ctx.addPath(safeRoundedRectPath(rect: rect.insetBy(dx: strokeW * 0.5, dy: strokeW * 0.5), radius: max(0, radius - strokeW * 0.5)))
                ctx.setStrokeColor(stroke.cgColor)
                ctx.setLineWidth(strokeW)
                ctx.strokePath()
            }
            ctx.restoreGState()
            return
        }

        if let themeKey = p.str("theme"), let tray = bundle.tokens.trays[themeKey] {
            let path = safeRoundedRectPath(rect: rect, radius: radius)
            drawVerticalGradient(ctx: ctx, rect: rect, topColor: color(tray.top), botColor: color(tray.bot), clipPath: path)

            ctx.saveGState()
            ctx.addPath(path)
            ctx.clip()

            if tray.grainAlpha > 0.01 {
                ctx.setStrokeColor(NSColor(white: 0.0, alpha: CGFloat(tray.grainAlpha)).cgColor)
                ctx.setLineWidth(1.2)
                var y = rect.minY + 12
                while y < rect.maxY {
                    let gPath = CGMutablePath()
                    gPath.move(to: CGPoint(x: rect.minX, y: y))
                    gPath.addCurve(
                        to: CGPoint(x: rect.maxX, y: y + 2),
                        control1: CGPoint(x: rect.minX + rect.width * 0.33, y: y - 4),
                        control2: CGPoint(x: rect.minX + rect.width * 0.66, y: y + 4)
                    )
                    ctx.addPath(gPath)
                    ctx.strokePath()
                    y += 18
                }
            }

            // Top bevel edge
            ctx.setFillColor(color(tray.bevel, alpha: 0.72).cgColor)
            ctx.fill(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: 3.0))

            if strokeW > 0 {
                ctx.addPath(safeRoundedRectPath(rect: rect.insetBy(dx: strokeW * 0.5, dy: strokeW * 0.5), radius: max(0, radius - strokeW * 0.5)))
                ctx.setStrokeColor(color(tray.stroke).cgColor)
                ctx.setLineWidth(strokeW)
                ctx.strokePath()
            }
            ctx.restoreGState()
            return
        }

        let topC = color(p.str("topHex"), fallback: 0x1E293B, alpha: CGFloat(p.num("alpha") ?? 1.0))
        let botC = color(p.str("botHex") ?? p.str("topHex"), fallback: 0x0F172A, alpha: CGFloat(p.num("alpha") ?? 1.0))
        let panelAlpha = CGFloat(p.num("alpha") ?? 1.0)
        let slotStyle = p.str("slotStyle")
        let dockStyle = p.str("dockStyle")
        let crownPattern = p.bool("crownPattern") ?? false
        let lipH = CGFloat(p.num("lipH") ?? 0)
        let bodyRect = (lipH > 0 && rect.height > lipH + 4)
            ? CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height - lipH)
            : rect

        ctx.saveGState()
        if lipH > 0, let lipHex = p.str("lipHex") {
            let lipPath = safeRoundedRectPath(rect: rect, radius: radius)
            ctx.addPath(lipPath)
            ctx.setFillColor(color(lipHex, alpha: panelAlpha).cgColor)
            ctx.fillPath()
        }

        let bodyPath = safeRoundedRectPath(rect: bodyRect, radius: radius)
        drawVerticalGradient(ctx: ctx, rect: bodyRect, topColor: topC, botColor: botC, clipPath: bodyPath)

        if crownPattern {
            ctx.saveGState()
            ctx.addPath(bodyPath)
            ctx.clip()
            ctx.setFillColor(NSColor(hex: 0x60A5FA, alpha: 0.065).cgColor)
            let stepX: CGFloat = 52
            let stepY: CGFloat = 44
            var row = 0
            var y = bodyRect.minY + 12
            while y < bodyRect.maxY {
                let shift: CGFloat = (row % 2 == 0) ? 0 : stepX * 0.5
                var x = bodyRect.minX + 10 + shift
                while x < bodyRect.maxX {
                    let cp = CGMutablePath()
                    cp.move(to: CGPoint(x: x, y: y + 10))
                    cp.addLine(to: CGPoint(x: x - 1, y: y + 2))
                    cp.addLine(to: CGPoint(x: x + 4, y: y + 6))
                    cp.addLine(to: CGPoint(x: x + 8, y: y))
                    cp.addLine(to: CGPoint(x: x + 12, y: y + 6))
                    cp.addLine(to: CGPoint(x: x + 17, y: y + 2))
                    cp.addLine(to: CGPoint(x: x + 16, y: y + 10))
                    cp.closeSubpath()
                    ctx.addPath(cp)
                    ctx.fillPath()
                    x += stepX
                }
                y += stepY
                row += 1
            }
            ctx.restoreGState()
        }

        if slotStyle == "quest_card" {
            ctx.saveGState()
            ctx.addPath(bodyPath)
            ctx.clip()
            let sheen = CGMutablePath()
            sheen.move(to: CGPoint(x: bodyRect.minX, y: bodyRect.minY))
            sheen.addLine(to: CGPoint(x: bodyRect.minX + bodyRect.width * 0.52, y: bodyRect.minY))
            sheen.addLine(to: CGPoint(x: bodyRect.minX + bodyRect.width * 0.24, y: bodyRect.maxY))
            sheen.addLine(to: CGPoint(x: bodyRect.minX, y: bodyRect.maxY))
            sheen.closeSubpath()
            ctx.addPath(sheen)
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.065).cgColor)
            ctx.fillPath()
            ctx.setFillColor(NSColor(hex: 0x93C5FD, alpha: 0.34).cgColor)
            ctx.fill(CGRect(x: bodyRect.minX + 2, y: bodyRect.minY + 1, width: max(0, bodyRect.width - 4), height: 1.5))
            ctx.restoreGState()
        } else if dockStyle == "clash_battle_dock" {
            ctx.saveGState()
            ctx.addPath(bodyPath)
            ctx.clip()
            ctx.setFillColor(NSColor(hex: 0x60A5FA, alpha: 0.24).cgColor)
            ctx.fill(CGRect(x: bodyRect.minX, y: bodyRect.minY, width: bodyRect.width, height: 2.0))
            ctx.setFillColor(NSColor(white: 0.0, alpha: 0.28).cgColor)
            ctx.fill(CGRect(x: bodyRect.minX, y: bodyRect.maxY - 3, width: bodyRect.width, height: 3.0))
            ctx.restoreGState()
        }

        if let gloss = p.num("gloss"), gloss > 0 {
            let gRect = CGRect(x: bodyRect.minX + 2, y: bodyRect.minY + 1.5, width: max(0, bodyRect.width - 4), height: min(16, bodyRect.height * 0.34))
            drawVerticalGradient(
                ctx: ctx,
                rect: gRect,
                topColor: NSColor(white: 1.0, alpha: CGFloat(gloss)),
                botColor: NSColor(white: 1.0, alpha: 0.0),
                clipPath: bodyPath
            )
        }

        if p.bool("innerShadow") == true {
            let sRect = CGRect(x: bodyRect.minX, y: bodyRect.minY, width: bodyRect.width, height: min(14, bodyRect.height * 0.30))
            drawVerticalGradient(
                ctx: ctx,
                rect: sRect,
                topColor: NSColor(white: 0.0, alpha: slotStyle == "chest_bay" ? 0.42 : 0.32),
                botColor: NSColor(white: 0.0, alpha: 0.0),
                clipPath: bodyPath
            )
        }

        if slotStyle == "chest_bay" {
            ctx.saveGState()
            ctx.addPath(bodyPath)
            ctx.clip()
            let rivetOffsets: [(CGFloat, CGFloat)] = [
                (bodyRect.minX + 8, bodyRect.minY + 7),
                (bodyRect.maxX - 8, bodyRect.minY + 7),
                (bodyRect.minX + 8, bodyRect.maxY - 7),
                (bodyRect.maxX - 8, bodyRect.maxY - 7)
            ]
            for (rx, ry) in rivetOffsets {
                ctx.setFillColor(NSColor(hex: 0x091322, alpha: 0.85).cgColor)
                ctx.fillEllipse(in: CGRect(x: rx - 2.2, y: ry - 2.2, width: 4.4, height: 4.4))
                ctx.setFillColor(NSColor(hex: 0x93C5FD, alpha: 0.55).cgColor)
                ctx.fillEllipse(in: CGRect(x: rx - 1.4, y: ry - 1.6, width: 2.6, height: 2.4))
            }
            // Top center lock-clasp indent
            let claspR = CGRect(x: bodyRect.midX - 11, y: bodyRect.minY + 1.5, width: 22, height: 4.5)
            ctx.addPath(safeRoundedRectPath(rect: claspR, radius: 2))
            ctx.setFillColor(NSColor(hex: 0x091220, alpha: 0.85).cgColor)
            ctx.fillPath()
            ctx.restoreGState()
        }

        if let barHex = p.str("accentBarHex"), bodyRect.width > 10 {
            ctx.saveGState()
            ctx.addPath(bodyPath)
            ctx.clip()
            ctx.setFillColor(color(barHex).cgColor)
            ctx.fill(CGRect(x: bodyRect.minX, y: bodyRect.minY, width: 5.0, height: bodyRect.height))
            ctx.restoreGState()
        }

        if strokeW > 0, let strokeHex = p.str("strokeHex") {
            let strokePath = safeRoundedRectPath(rect: rect.insetBy(dx: strokeW * 0.5, dy: strokeW * 0.5), radius: max(0, radius - strokeW * 0.5))
            ctx.addPath(strokePath)
            ctx.setStrokeColor(color(strokeHex, alpha: min(1.0, panelAlpha + 0.1)).cgColor)
            ctx.setLineWidth(strokeW)
            ctx.strokePath()
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 3: bevel_btn

    private func drawBevelBtn(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let variant = p.str("variant") ?? "blue"
        let tok = bundle.tokens.buttons[variant] ?? bundle.tokens.buttons["blue"]
        let topC = color(tok?.top, fallback: 0x52B8FF)
        let botC = color(tok?.bot, fallback: 0x1D6EE0)
        let lipC = color(tok?.lip, fallback: 0x0E3E8C)
        let strokeC = color(tok?.stroke, fallback: 0x0C1729)
        let textC = color(tok?.text, fallback: 0xFFFFFF)
        let glossVal = CGFloat(tok?.gloss ?? 0.42)

        let radius = CGFloat(p.num("radius") ?? (variant == "dark_pill" ? min(12, rect.height * 0.45) : 11))
        let lipH: CGFloat = CGFloat(p.num("lipH") ?? Double(min(5.0, max(2.5, rect.height * 0.12))))

        let key = op.action.map { "\($0.rawValue)|\(op.id ?? "")|\(op.param ?? "")|\(op.index ?? -1)" }
        let isPressed = (pressedHitKey != nil && pressedHitKey == key)
        let isHovered = (hoverHitKey != nil && hoverHitKey == key)
        let sink: CGFloat = isPressed ? 2.5 : (isHovered ? -0.5 : 0.0)

        let outerRect = rect.offsetBy(dx: 0, dy: max(0, sink))
        let bodyRect = CGRect(
            x: outerRect.minX,
            y: outerRect.minY,
            width: outerRect.width,
            height: max(8, outerRect.height - max(1.5, lipH - max(0, sink * 0.7)))
        )

        ctx.saveGState()
        // Drop shadow
        ctx.addPath(safeRoundedRectPath(rect: outerRect.offsetBy(dx: 0, dy: 2.5), radius: radius))
        ctx.setFillColor(NSColor(white: 0, alpha: 0.35).cgColor)
        ctx.fillPath()

        // 3D Bottom Lip
        ctx.addPath(safeRoundedRectPath(rect: outerRect, radius: radius))
        ctx.setFillColor(lipC.cgColor)
        ctx.fillPath()

        // Gradient Face
        let bodyPath = safeRoundedRectPath(rect: bodyRect, radius: max(4, radius - 1))
        let faceTop = isHovered ? topC.blended(withFraction: 0.14, of: .white) ?? topC : topC
        drawVerticalGradient(ctx: ctx, rect: bodyRect, topColor: faceTop, botColor: botC, clipPath: bodyPath)

        // Top gloss band
        if glossVal > 0.01 {
            let gRect = CGRect(x: bodyRect.minX + 3, y: bodyRect.minY + 2, width: max(0, bodyRect.width - 6), height: bodyRect.height * 0.44)
            drawVerticalGradient(
                ctx: ctx,
                rect: gRect,
                topColor: NSColor(white: 1.0, alpha: glossVal),
                botColor: NSColor(white: 1.0, alpha: 0.02),
                clipPath: safeRoundedRectPath(rect: gRect, radius: max(2, radius - 2))
            )
        }

        // Crisp dark outline
        ctx.addPath(safeRoundedRectPath(rect: outerRect.insetBy(dx: 0.9, dy: 0.9), radius: max(2, radius - 0.9)))
        ctx.setStrokeColor(strokeC.cgColor)
        ctx.setLineWidth(1.8)
        ctx.strokePath()

        // Icon + Label + SubLabel layout inside bodyRect
        let label = p.str("label") ?? ""
        let subLabel = p.str("subLabel") ?? ""
        let iconName = p.str("icon")
        let iconSz = CGFloat(p.num("iconSize") ?? min(18, bodyRect.height * 0.48))
        let padX: CGFloat = 8.0
        let fontSize = CGFloat(p.num("fontSize") ?? (bodyRect.height >= 48 ? 16.0 : (bodyRect.height >= 36 ? 13.0 : 11.5)))

        if let iconName, !iconName.isEmpty, label.isEmpty && subLabel.isEmpty {
            let iconRect = CGRect(x: bodyRect.midX - iconSz * 0.5, y: bodyRect.midY - iconSz * 0.5, width: iconSz, height: iconSz)
            drawIcon(name: iconName, in: iconRect, color: color(p.str("iconColor"), fallback: 0xFFFFFF), ctx: ctx)
        } else if !subLabel.isEmpty {
            let hasIcon = iconName != nil && !(iconName ?? "").isEmpty
            if hasIcon && bodyRect.width < 130 {
                if let iconName {
                    let sqIcon = min(iconSz, 22.0)
                    let ir = CGRect(x: bodyRect.midX - sqIcon * 0.5, y: bodyRect.minY + 8, width: sqIcon, height: sqIcon)
                    drawIcon(name: iconName, in: ir, color: color(p.str("iconColor"), fallback: 0xFFFFFF), ctx: ctx)
                }
                let titleR = CGRect(x: bodyRect.minX + 4, y: bodyRect.minY + 31, width: max(12, bodyRect.width - 8), height: 18)
                let subR = CGRect(x: bodyRect.minX + 4, y: bodyRect.maxY - 21, width: max(12, bodyRect.width - 8), height: 15)
                drawStyledText(label, in: titleR, fontSize: min(fontSize, 14.0), bold: true, color: textC, shadowDy: 1.4, strokeW: 2.0, align: .center, shrinkToFit: true)
                drawStyledText(subLabel, in: subR, fontSize: 10.5, bold: true, color: NSColor(hex: 0xE2E8F0), shadowDy: 1.0, strokeW: 1.3, align: .center, shrinkToFit: true)
            } else {
                let contentLeft = bodyRect.minX + padX + (hasIcon ? iconSz + 6 : 0)
                if let iconName, hasIcon {
                    let ir = CGRect(x: bodyRect.minX + padX, y: bodyRect.midY - iconSz * 0.5, width: iconSz, height: iconSz)
                    drawIcon(name: iconName, in: ir, color: color(p.str("iconColor"), fallback: 0xFFFFFF), ctx: ctx)
                }
                let availW = max(20, bodyRect.maxX - padX - contentLeft)
                let titleH = min(bodyRect.height * 0.58, fontSize * 1.24)
                let topGap = max(4.0, (bodyRect.height - titleH - 16.0) * 0.5)
                let titleR = CGRect(x: hasIcon ? contentLeft : bodyRect.minX + 6, y: bodyRect.minY + topGap, width: hasIcon ? availW : bodyRect.width - 12, height: titleH)
                let subR = CGRect(x: hasIcon ? contentLeft : bodyRect.minX + 6, y: titleR.maxY + 1.0, width: hasIcon ? availW : bodyRect.width - 12, height: 15.0)
                drawStyledText(label, in: titleR, fontSize: fontSize, bold: true, color: textC, shadowDy: 1.6, strokeW: 2.4, align: hasIcon ? .left : .center, shrinkToFit: true)
                drawStyledText(subLabel, in: subR, fontSize: 10.8, bold: true, color: NSColor(white: 1.0, alpha: 0.92), shadowDy: 1.0, strokeW: 1.4, align: hasIcon ? .left : .center, shrinkToFit: true)
            }
        } else if let iconName, !iconName.isEmpty {
            let titleFont = GameFont.display(size: fontSize, fallbackWeight: .heavy)
            let labelSize = (label as NSString).size(withAttributes: [.font: titleFont])
            let gap: CGFloat = 6.0
            let maxTextW = max(12, bodyRect.width - padX * 2 - iconSz - gap)
            let drawTextW = min(labelSize.width + 4, maxTextW)
            let totalW = iconSz + gap + drawTextW
            let startX = bodyRect.midX - totalW * 0.5
            let ir = CGRect(x: startX, y: bodyRect.midY - iconSz * 0.5, width: iconSz, height: iconSz)
            drawIcon(name: iconName, in: ir, color: color(p.str("iconColor"), fallback: 0xFFFFFF), ctx: ctx)
            let tr = CGRect(x: startX + iconSz + gap, y: bodyRect.minY + 2, width: drawTextW, height: bodyRect.height - 4)
            drawStyledText(label, in: tr, fontSize: fontSize, bold: true, color: textC, shadowDy: 1.5, strokeW: 2.0, align: .left, shrinkToFit: true)
        } else if !label.isEmpty {
            let tr = bodyRect.insetBy(dx: 6, dy: 2)
            drawStyledText(label, in: tr, fontSize: fontSize, bold: true, color: textC, shadowDy: 1.5, strokeW: 2.0, align: .center, shrinkToFit: true)
        }

        ctx.restoreGState()
    }

    // MARK: - Primitive 4: text

    private func drawTextOp(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let text = p.str("text") ?? ""
        if text.isEmpty { return }
        let fontSize = CGFloat(p.num("fontSize") ?? 13)
        let bold = p.bool("bold") ?? false
        let textColor = color(p.str("colorHex"), fallback: 0xFFFFFF)
        let shadowDy = CGFloat(p.num("shadowDy") ?? 0)
        let strokeW = CGFloat(p.num("strokeW") ?? (shadowDy >= 1.5 ? 2.4 : 0))
        let strokeC = color(p.str("strokeHex"), fallback: 0x090F1D)
        let shrink = p.bool("shrinkToFit") ?? false
        let alignStr = p.str("textAlign") ?? "center"
        let align: NSTextAlignment = (alignStr == "left") ? .left : ((alignStr == "right") ? .right : .center)

        drawStyledText(text, in: rect, fontSize: fontSize, bold: bold, color: textColor, shadowDy: shadowDy, strokeColor: strokeC, strokeW: strokeW, align: align, shrinkToFit: shrink)
    }

    private func drawStyledText(
        _ text: String,
        in rect: CGRect,
        fontSize: CGFloat,
        bold: Bool,
        color: NSColor,
        shadowDy: CGFloat,
        strokeColor: NSColor = NSColor(hex: 0x090F1D),
        strokeW: CGFloat,
        align: NSTextAlignment,
        shrinkToFit: Bool
    ) {
        guard rect.width > 2, rect.height > 2 else { return }
        var actualSize = fontSize
        let weight: NSFont.Weight = bold ? .heavy : .medium
        if shrinkToFit {
            while actualSize > 7.5 {
                let f = bold ? GameFont.display(size: actualSize, fallbackWeight: weight) : NSFont.systemFont(ofSize: actualSize, weight: .semibold)
                let measured = (text as NSString).size(withAttributes: [.font: f])
                if measured.width <= rect.width - 2 { break }
                actualSize -= 0.75
            }
        }

        let font = bold ? GameFont.display(size: actualSize, fallbackWeight: weight) : NSFont.systemFont(ofSize: actualSize, weight: .medium)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = align
        paragraph.lineBreakMode = shrinkToFit ? .byClipping : .byWordWrapping

        let shadow = NSShadow()
        if shadowDy > 0.1 {
            shadow.shadowColor = NSColor(white: 0, alpha: 0.78)
            shadow.shadowOffset = NSSize(width: 0, height: -shadowDy)
            shadow.shadowBlurRadius = 1.0
        }

        let singleMeasured = (text as NSString).boundingRect(
            with: CGSize(width: rect.width, height: 400),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: [.font: font, .paragraphStyle: paragraph]
        )
        let drawY = rect.minY + max(0, (rect.height - singleMeasured.height) * 0.5)
        let targetRect = CGRect(x: rect.minX, y: drawY, width: rect.width, height: min(rect.height, singleMeasured.height + 4))

        if strokeW > 0.2 {
            var strokeAttrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: color,
                .strokeColor: strokeColor,
                .strokeWidth: NSNumber(value: Double(min(18.0, strokeW * 3.0))),
                .paragraphStyle: paragraph
            ]
            if shadowDy > 0.1 { strokeAttrs[.shadow] = shadow }
            (text as NSString).draw(with: targetRect, options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: strokeAttrs)
        }

        var fillAttrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: color,
            .paragraphStyle: paragraph
        ]
        if shadowDy > 0.1 && strokeW <= 0.2 { fillAttrs[.shadow] = shadow }
        (text as NSString).draw(with: targetRect, options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: fillAttrs)
    }

    // MARK: - Primitive 5: image

    private func drawImageOp(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let key = op.props.str("artKey") ?? ""
        let alpha = CGFloat(op.props.num("alpha") ?? 1.0)
        guard let cg = cgImage(forArtKey: key) else { return }
        drawFlippedCGImage(cg, in: rect, context: ctx, clipRadius: CGFloat(op.props.num("radius") ?? 0), alpha: alpha)
    }

    // MARK: - Primitive 6: level_star

    private func drawLevelStar(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let val = op.props.str("value") ?? "1"
        let cx = rect.midX
        let cy = rect.midY
        let outerR = min(rect.width, rect.height) * 0.48
        let innerR = outerR * 0.72

        let path = CGMutablePath()
        let points = 16
        for i in 0..<points {
            let ang = CGFloat(i) * (.pi / CGFloat(points / 2)) - .pi * 0.5
            let r = (i % 2 == 0) ? outerR : innerR
            let pt = CGPoint(x: cx + cos(ang) * r, y: cy + sin(ang) * r)
            if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        path.closeSubpath()

        ctx.saveGState()
        drawVerticalGradient(ctx: ctx, rect: rect, topColor: NSColor(hex: 0x60A5FA), botColor: NSColor(hex: 0x1D4ED8), clipPath: path)
        ctx.addPath(path)
        ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
        ctx.setLineWidth(2.0)
        ctx.strokePath()

        drawStyledText(val, in: rect.insetBy(dx: 2, dy: 2), fontSize: min(15, rect.height * 0.44), bold: true, color: .white, shadowDy: 1.5, strokeW: 2.2, align: .center, shrinkToFit: true)
        ctx.restoreGState()
    }

    // MARK: - Primitive 7: elixir_drop

    private func drawElixirDrop(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let tok = bundle.tokens.elixir
        let value = op.props.str("value") ?? ""
        let showMax = op.props.str("showMax") ?? ""
        let pulse = op.props.bool("pulse") ?? false
        let goldGlow = op.props.bool("goldGlow") ?? false
        let isHeroOverlap = (op.props.str("elixirStyle") == "hero_overlap")

        let dropRect = isHeroOverlap
            ? CGRect(x: rect.minX - 1.0, y: rect.minY - 3.0, width: rect.width + 5.0, height: rect.height + 4.0)
            : rect

        drawTeardrop(
            rect: dropRect,
            value: value,
            fillTop: color(tok.fillTop),
            fillMid: color(tok.fillMid),
            fillBot: color(tok.fillBot),
            goldRim: goldGlow ? color(tok.goldRim) : nil,
            pulse: pulse,
            dimmed: false,
            ctx: ctx
        )

        if !showMax.isEmpty {
            let pillR = CGRect(x: dropRect.midX - 20, y: dropRect.maxY - 6, width: 40, height: 11)
            ctx.saveGState()
            let pPath = safeRoundedRectPath(rect: pillR, radius: 5)
            ctx.addPath(pPath)
            ctx.setFillColor(NSColor(hex: 0x090E1A, alpha: 0.92).cgColor)
            ctx.fillPath()
            ctx.addPath(pPath)
            ctx.setStrokeColor(color(tok.fillTop, alpha: 0.7).cgColor)
            ctx.setLineWidth(0.8)
            ctx.strokePath()
            drawStyledText(showMax, in: pillR, fontSize: 8.5, bold: true, color: NSColor(hex: 0xFDE047), shadowDy: 0.5, strokeW: 0.8, align: .center, shrinkToFit: true)
            ctx.restoreGState()
        }
    }

    private func drawTeardrop(
        rect: CGRect,
        value: String,
        fillTop: NSColor,
        fillMid: NSColor,
        fillBot: NSColor,
        goldRim: NSColor?,
        pulse: Bool,
        dimmed: Bool,
        ctx: CGContext
    ) {
        let s: CGFloat = pulse ? CGFloat(1.0 + 0.06 * sin(animTime * 6.0)) : 1.0
        let cx = rect.midX
        let cy = rect.midY
        let w = rect.width * s
        let h = rect.height * s
        let r = CGRect(x: cx - w * 0.5, y: cy - h * 0.5, width: w, height: h)

        let dropPath = CGMutablePath()
        dropPath.move(to: CGPoint(x: r.midX, y: r.minY + 1))
        dropPath.addCurve(
            to: CGPoint(x: r.midX, y: r.maxY - 1),
            control1: CGPoint(x: r.maxX + w * 0.14, y: r.minY + h * 0.54),
            control2: CGPoint(x: r.maxX - w * 0.04, y: r.maxY - 1)
        )
        dropPath.addCurve(
            to: CGPoint(x: r.midX, y: r.minY + 1),
            control1: CGPoint(x: r.minX + w * 0.04, y: r.maxY - 1),
            control2: CGPoint(x: r.minX - w * 0.14, y: r.minY + h * 0.54)
        )
        dropPath.closeSubpath()

        ctx.saveGState()
        if pulse || goldRim != nil {
            let auraAlpha: CGFloat = pulse ? CGFloat(0.32 + 0.20 * sin(animTime * 6.0)) : 0.36
            drawRadialGlow(ctx: ctx, center: CGPoint(x: cx, y: cy + 2), radius: max(w, h) * 0.82, innerColor: (goldRim ?? fillTop).withAlphaComponent(auraAlpha), outerColor: .clear)
        }

        let topC = dimmed ? NSColor(hex: 0x64748B) : fillTop
        let botC = dimmed ? NSColor(hex: 0x334155) : fillBot
        drawVerticalGradient(ctx: ctx, rect: r, topColor: topC, botColor: botC, clipPath: dropPath)

        if !dimmed {
            let specR = CGRect(x: r.minX + w * 0.26, y: r.minY + h * 0.34, width: w * 0.18, height: h * 0.24)
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.45).cgColor)
            ctx.fillEllipse(in: specR)
        }

        ctx.addPath(dropPath)
        ctx.setStrokeColor((goldRim ?? NSColor(hex: 0x1F0A2E)).cgColor)
        ctx.setLineWidth(goldRim != nil ? 2.2 : 1.7)
        ctx.strokePath()

        if !value.isEmpty {
            let textRect = CGRect(x: r.minX - 2, y: r.minY + h * 0.24, width: r.width + 4, height: h * 0.68)
            drawStyledText(value, in: textRect, fontSize: min(17, h * 0.48), bold: true, color: .white, shadowDy: 1.5, strokeW: 2.2, align: .center, shrinkToFit: true)
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 8: crown

    private func drawCrown(op: QuadDrawOp, rect: CGRect, screen: QuadScreenKey, ctx: CGContext) {
        let earned = op.props.bool("earned") ?? true
        let starburst = op.props.bool("starburst") ?? false
        let teamBand = op.props.str("teamBand") ?? "blue"

        var scale: CGFloat = 1.0
        if screen == .resultOverlay, let startT = resultAnimStartTime, earned {
            let age = animTime - startT
            if age < 0.28 {
                let p = CGFloat(max(0, min(1, age / 0.28)))
                scale = 0.3 + 0.85 * sin(p * .pi * 0.65)
            }
        }

        let drawR = CGRect(
            x: rect.midX - rect.width * scale * 0.5,
            y: rect.midY - rect.height * scale * 0.5,
            width: rect.width * scale,
            height: rect.height * scale
        )

        ctx.saveGState()
        if starburst && earned {
            let cx = drawR.midX
            let cy = drawR.midY
            let rayCount = 12
            let rot = CGFloat(animTime * 0.65)
            drawRadialGlow(
                ctx: ctx,
                center: CGPoint(x: cx, y: cy),
                radius: max(drawR.width, drawR.height) * 0.88,
                innerColor: NSColor(hex: 0xFEF08A, alpha: 0.48),
                outerColor: NSColor(hex: 0xF59E0B, alpha: 0.0)
            )
            ctx.setFillColor(NSColor(hex: 0xFEF08A, alpha: 0.38).cgColor)
            for i in 0..<rayCount {
                let a = rot + CGFloat(i) * (.pi * 2 / CGFloat(rayCount))
                let ray = CGMutablePath()
                ray.move(to: CGPoint(x: cx, y: cy))
                ray.addLine(to: CGPoint(x: cx + cos(a - 0.13) * drawR.width * 0.90, y: cy + sin(a - 0.13) * drawR.height * 0.90))
                ray.addLine(to: CGPoint(x: cx + cos(a + 0.13) * drawR.width * 0.90, y: cy + sin(a + 0.13) * drawR.height * 0.90))
                ray.closeSubpath()
                ctx.addPath(ray)
                ctx.fillPath()
            }
        }

        let w = drawR.width
        let h = drawR.height
        let x0 = drawR.minX + w * 0.08
        let x1 = drawR.maxX - w * 0.08
        let baseLeftX = x0 + w * 0.07
        let baseRightX = x1 - w * 0.07
        let yBase = drawR.maxY - h * 0.12
        let yBandTop = yBase - h * 0.21
        let yValley = drawR.minY + h * 0.45
        let ySideTip = drawR.minY + h * 0.22
        let yMidTip = drawR.minY + h * 0.10

        // Drop shadow under 3D crown
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 3.0), blur: 4.5, color: NSColor(white: 0, alpha: 0.55).cgColor)

        // 1. Inner dark concave cavity visible inside the cylindrical crown bowl behind the front prongs
        let innerBack = CGMutablePath()
        innerBack.move(to: CGPoint(x: drawR.minX + w * 0.14, y: ySideTip + h * 0.05))
        innerBack.addQuadCurve(
            to: CGPoint(x: drawR.maxX - w * 0.14, y: ySideTip + h * 0.05),
            control: CGPoint(x: drawR.midX, y: yValley - h * 0.16)
        )
        innerBack.addLine(to: CGPoint(x: baseRightX - w * 0.02, y: yBandTop))
        innerBack.addLine(to: CGPoint(x: baseLeftX + w * 0.02, y: yBandTop))
        innerBack.closeSubpath()
        let cavityTop = earned ? NSColor(hex: 0x78350F) : NSColor(hex: 0x1E293B, alpha: 0.72)
        let cavityBot = earned ? NSColor(hex: 0x451A03) : NSColor(hex: 0x0F172A, alpha: 0.72)
        drawVerticalGradient(ctx: ctx, rect: drawR, topColor: cavityTop, botColor: cavityBot, clipPath: innerBack)
        ctx.restoreGState()

        // 2. Sculpted outer front golden crown silhouette with curved cylindrical base
        let frontPath = CGMutablePath()
        frontPath.move(to: CGPoint(x: baseLeftX, y: yBase))
        frontPath.addQuadCurve(
            to: CGPoint(x: x0, y: ySideTip),
            control: CGPoint(x: x0 + w * 0.01, y: yBase - h * 0.30)
        )
        frontPath.addLine(to: CGPoint(x: drawR.minX + w * 0.33, y: yValley))
        frontPath.addLine(to: CGPoint(x: drawR.midX, y: yMidTip))
        frontPath.addLine(to: CGPoint(x: drawR.maxX - w * 0.33, y: yValley))
        frontPath.addQuadCurve(
            to: CGPoint(x: baseRightX, y: yBase),
            control: CGPoint(x: x1 - w * 0.01, y: yBase - h * 0.30)
        )
        frontPath.addQuadCurve(
            to: CGPoint(x: baseLeftX, y: yBase),
            control: CGPoint(x: drawR.midX, y: yBase + h * 0.05)
        )
        frontPath.closeSubpath()

        let topGold = earned ? NSColor(hex: 0xFEF9C3) : NSColor(hex: 0x64748B, alpha: 0.70)
        let botGold = earned ? NSColor(hex: 0xD97706) : NSColor(hex: 0x1E293B, alpha: 0.70)
        drawVerticalGradient(ctx: ctx, rect: drawR, topColor: topGold, botColor: botGold, clipPath: frontPath)

        // Horizontal cylindrical metallic sheen across curved gold face
        ctx.saveGState()
        ctx.addPath(frontPath)
        ctx.clip()
        let space = CGColorSpaceCreateDeviceRGB()
        let cylColors: [CGColor] = earned
            ? [
                NSColor(hex: 0x92400E, alpha: 0.50).cgColor,
                NSColor(hex: 0xFEF9C3, alpha: 0.56).cgColor,
                NSColor(hex: 0xFACC15, alpha: 0.14).cgColor,
                NSColor(hex: 0x78350F, alpha: 0.55).cgColor
            ]
            : [
                NSColor(hex: 0x0F172A, alpha: 0.35).cgColor,
                NSColor(hex: 0x94A3B8, alpha: 0.25).cgColor,
                NSColor(hex: 0x0F172A, alpha: 0.40).cgColor
            ]
        let cylLocs: [CGFloat] = earned ? [0.0, 0.30, 0.60, 1.0] : [0.0, 0.34, 1.0]
        if let cylGrad = CGGradient(colorsSpace: space, colors: cylColors as CFArray, locations: cylLocs) {
            ctx.drawLinearGradient(
                cylGrad,
                start: CGPoint(x: drawR.minX + w * 0.10, y: drawR.midY),
                end: CGPoint(x: drawR.maxX - w * 0.10, y: drawR.midY),
                options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
            )
        }

        // 3. Curved cylindrical enamel team band + top/bottom gold rim molding
        let bandTopC: NSColor
        let bandBotC: NSColor
        if !earned {
            bandTopC = NSColor(hex: 0x475569, alpha: 0.72)
            bandBotC = NSColor(hex: 0x1E293B, alpha: 0.72)
        } else if teamBand == "red" {
            bandTopC = NSColor(hex: 0xF87171)
            bandBotC = NSColor(hex: 0x991B1B)
        } else {
            bandTopC = NSColor(hex: 0x60A5FA)
            bandBotC = NSColor(hex: 0x1E3A8A)
        }
        let bandRect = CGRect(x: drawR.minX, y: yBandTop, width: w, height: yBase - yBandTop + h * 0.06)
        drawVerticalGradient(ctx: ctx, rect: bandRect, topColor: bandTopC, botColor: bandBotC)

        // Gold rim lines framing team band
        ctx.setStrokeColor((earned ? NSColor(hex: 0xFDE047) : NSColor(hex: 0x64748B)).cgColor)
        ctx.setLineWidth(1.5)
        ctx.move(to: CGPoint(x: drawR.minX + w * 0.10, y: yBandTop))
        ctx.addQuadCurve(to: CGPoint(x: drawR.maxX - w * 0.10, y: yBandTop), control: CGPoint(x: drawR.midX, y: yBandTop + h * 0.04))
        ctx.strokePath()
        ctx.restoreGState()

        // Outer crisp dark ink outline
        ctx.addPath(frontPath)
        ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
        ctx.setLineWidth(earned ? 2.1 : 1.5)
        ctx.strokePath()

        // 4. Sculpted golden ball finials capping the 3 crown prongs
        let prongTips: [(CGPoint, CGFloat)] = [
            (CGPoint(x: x0, y: ySideTip), max(2.4, w * 0.052)),
            (CGPoint(x: drawR.midX, y: yMidTip), max(2.9, w * 0.062)),
            (CGPoint(x: x1, y: ySideTip), max(2.4, w * 0.052))
        ]
        for (pt, pr) in prongTips {
            let ballR = CGRect(x: pt.x - pr, y: pt.y - pr, width: pr * 2, height: pr * 2)
            ctx.setFillColor((earned ? NSColor(hex: 0xFACC15) : NSColor(hex: 0x475569)).cgColor)
            ctx.fillEllipse(in: ballR)
            if earned {
                ctx.setFillColor(NSColor(hex: 0xFEF9C3, alpha: 0.85).cgColor)
                ctx.fillEllipse(in: CGRect(x: pt.x - pr * 0.55, y: pt.y - pr * 0.58, width: pr * 0.72, height: pr * 0.72))
            }
            ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
            ctx.setLineWidth(1.4)
            ctx.strokeEllipse(in: ballR)
        }

        // 5. Bezel-set faceted center jewel on the front rim band
        let gemCx = drawR.midX
        let gemCy = (yBandTop + yBase) * 0.51
        let gw = max(4.2, w * 0.105)
        let gh = max(4.8, h * 0.13)
        let bezelR = CGRect(x: gemCx - gw * 1.15, y: gemCy - gh * 1.15, width: gw * 2.3, height: gh * 2.3)
        ctx.setFillColor((earned ? NSColor(hex: 0x92400E) : NSColor(hex: 0x1E293B)).cgColor)
        ctx.fillEllipse(in: bezelR)
        ctx.setStrokeColor((earned ? NSColor(hex: 0xFEF08A) : NSColor(hex: 0x475569)).cgColor)
        ctx.setLineWidth(1.2)
        ctx.strokeEllipse(in: bezelR)

        let gemPath = CGMutablePath()
        gemPath.move(to: CGPoint(x: gemCx, y: gemCy - gh))
        gemPath.addLine(to: CGPoint(x: gemCx + gw, y: gemCy))
        gemPath.addLine(to: CGPoint(x: gemCx, y: gemCy + gh))
        gemPath.addLine(to: CGPoint(x: gemCx - gw, y: gemCy))
        gemPath.closeSubpath()
        let gemTop = earned ? (teamBand == "red" ? NSColor(hex: 0x38BDF8) : NSColor(hex: 0x34D399)) : NSColor(hex: 0x64748B)
        let gemBot = earned ? (teamBand == "red" ? NSColor(hex: 0x0284C7) : NSColor(hex: 0x059669)) : NSColor(hex: 0x334155)
        drawVerticalGradient(ctx: ctx, rect: bezelR, topColor: gemTop, botColor: gemBot, clipPath: gemPath)
        ctx.setFillColor(NSColor(white: 1.0, alpha: earned ? 0.85 : 0.25).cgColor)
        ctx.fillEllipse(in: CGRect(x: gemCx - gw * 0.35, y: gemCy - gh * 0.55, width: gw * 0.45, height: gh * 0.42))

        ctx.restoreGState()
    }

    // MARK: - Primitive 9: swallow_ribbon

    private func drawSwallowRibbon(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let isRed = (op.props.str("team") == "red")
        let label = op.props.str("label") ?? ""
        let subLabel = op.props.str("subLabel") ?? ""
        let medalText = op.props.str("medalText") ?? ""
        let mainTop = isRed ? NSColor(hex: 0xF43F5E) : NSColor(hex: 0x3B82F6)
        let mainBot = isRed ? NSColor(hex: 0xBE123C) : NSColor(hex: 0x1D4ED8)
        let foldC = isRed ? NSColor(hex: 0x881337) : NSColor(hex: 0x1E3A8A)

        ctx.saveGState()
        let wingW = min(28, rect.width * 0.14)
        let bodyR = rect.insetBy(dx: wingW * 0.45, dy: 2)

        // Left & right swallowtail wings
        for sign in [-1.0, 1.0] {
            let wp = CGMutablePath()
            if sign < 0 {
                wp.move(to: CGPoint(x: rect.minX, y: rect.minY + 6))
                wp.addLine(to: CGPoint(x: bodyR.minX + 6, y: rect.minY + 6))
                wp.addLine(to: CGPoint(x: bodyR.minX + 6, y: rect.maxY - 2))
                wp.addLine(to: CGPoint(x: rect.minX, y: rect.maxY - 2))
                wp.addLine(to: CGPoint(x: rect.minX + wingW * 0.42, y: rect.midY + 2))
            } else {
                wp.move(to: CGPoint(x: rect.maxX, y: rect.minY + 6))
                wp.addLine(to: CGPoint(x: bodyR.maxX - 6, y: rect.minY + 6))
                wp.addLine(to: CGPoint(x: bodyR.maxX - 6, y: rect.maxY - 2))
                wp.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - 2))
                wp.addLine(to: CGPoint(x: rect.maxX - wingW * 0.42, y: rect.midY + 2))
            }
            wp.closeSubpath()
            ctx.addPath(wp)
            ctx.setFillColor(foldC.cgColor)
            ctx.fillPath()
            ctx.addPath(wp)
            ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
            ctx.setLineWidth(1.5)
            ctx.strokePath()
        }

        let bodyPath = safeRoundedRectPath(rect: bodyR, radius: 9)
        drawVerticalGradient(ctx: ctx, rect: bodyR, topColor: mainTop, botColor: mainBot, clipPath: bodyPath)
        ctx.addPath(bodyPath)
        ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
        ctx.setLineWidth(2.0)
        ctx.strokePath()

        let pillReserve: CGFloat = medalText.isEmpty ? 12.0 : 72.0
        let textArea = CGRect(x: bodyR.minX + pillReserve, y: bodyR.minY + 8, width: max(40, bodyR.width - pillReserve * 2.0), height: bodyR.height - 14)
        if !label.isEmpty {
            let lR = CGRect(x: textArea.minX, y: textArea.minY, width: textArea.width, height: subLabel.isEmpty ? textArea.height : textArea.height * 0.56)
            drawStyledText(label, in: lR, fontSize: 17.5, bold: true, color: .white, shadowDy: 1.5, strokeW: 2.4, align: .center, shrinkToFit: true)
        }
        if !subLabel.isEmpty {
            let sR = CGRect(x: textArea.minX, y: textArea.minY + textArea.height * 0.56, width: textArea.width, height: textArea.height * 0.44)
            drawStyledText(subLabel, in: sR, fontSize: 11.5, bold: true, color: NSColor(hex: 0xE2E8F0), shadowDy: 1.0, strokeW: 1.4, align: .center, shrinkToFit: true)
        }

        if !medalText.isEmpty {
            let pillR = CGRect(x: bodyR.maxX - 66, y: bodyR.midY - 12, width: 56, height: 24)
            let pp = safeRoundedRectPath(rect: pillR, radius: 7)
            ctx.addPath(pp)
            ctx.setFillColor(NSColor(hex: 0x0F172A, alpha: 0.84).cgColor)
            ctx.fillPath()
            ctx.addPath(pp)
            ctx.setStrokeColor(NSColor(hex: 0xFACC15, alpha: 0.8).cgColor)
            ctx.setLineWidth(1.2)
            ctx.strokePath()
            drawStyledText(medalText, in: pillR, fontSize: 11.5, bold: true, color: NSColor(hex: 0xFDE047), shadowDy: 1, strokeW: 1.4, align: .center, shrinkToFit: true)
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 10: velvet_cushion

    private func drawVelvetCushion(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let isRed = (op.props.str("team") == "red")
        let hiC = isRed ? NSColor(hex: 0xFB7185) : NSColor(hex: 0x60A5FA)
        let midC = isRed ? NSColor(hex: 0xE11D48) : NSColor(hex: 0x2563EB)
        let botC = isRed ? NSColor(hex: 0x881337) : NSColor(hex: 0x1E3A8A)
        let lipTopC = isRed ? NSColor(hex: 0x6B0F2B) : NSColor(hex: 0x172554)
        let lipBotC = isRed ? NSColor(hex: 0x3B0715) : NSColor(hex: 0x0A1229)

        let bow = min(rect.width, rect.height) * 0.035
        func makePuffedPath(for r: CGRect, radius: CGFloat) -> CGPath {
            let p = CGMutablePath()
            let rad = min(radius, min(r.width, r.height) * 0.45)
            p.move(to: CGPoint(x: r.minX + rad, y: r.minY))
            p.addQuadCurve(to: CGPoint(x: r.maxX - rad, y: r.minY), control: CGPoint(x: r.midX, y: r.minY - bow))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + rad), control: CGPoint(x: r.maxX, y: r.minY))
            p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.maxY - rad), control: CGPoint(x: r.maxX + bow, y: r.midY))
            p.addQuadCurve(to: CGPoint(x: r.maxX - rad, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY))
            p.addQuadCurve(to: CGPoint(x: r.minX + rad, y: r.maxY), control: CGPoint(x: r.midX, y: r.maxY + bow))
            p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - rad), control: CGPoint(x: r.minX, y: r.maxY))
            p.addQuadCurve(to: CGPoint(x: r.minX, y: r.minY + rad), control: CGPoint(x: r.minX - bow, y: r.midY))
            p.addQuadCurve(to: CGPoint(x: r.minX + rad, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
            p.closeSubpath()
            return p
        }

        let topRect = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: max(12, rect.height - 5.5))
        let lipRect = topRect.offsetBy(dx: 0, dy: 5.5)
        let topPath = makePuffedPath(for: topRect, radius: 14)
        let lipPath = makePuffedPath(for: lipRect, radius: 14)

        ctx.saveGState()

        // 1. Thick 3D bottom sidewall + drop shadow
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 4.5), blur: 7.0, color: NSColor(white: 0, alpha: 0.62).cgColor)
        drawVerticalGradient(ctx: ctx, rect: lipRect, topColor: lipTopC, botColor: lipBotC, clipPath: lipPath)
        ctx.restoreGState()
        ctx.addPath(lipPath)
        ctx.setStrokeColor(NSColor(hex: 0x0B0F1A).cgColor)
        ctx.setLineWidth(1.8)
        ctx.strokePath()

        // 2. Plush puffed velvet cushion face with dome highlight
        drawVerticalGradient(ctx: ctx, rect: topRect, topColor: midC, botColor: botC, clipPath: topPath)
        ctx.saveGState()
        ctx.addPath(topPath)
        ctx.clip()

        drawRadialGlow(
            ctx: ctx,
            center: CGPoint(x: topRect.midX, y: topRect.minY + topRect.height * 0.34),
            radius: max(topRect.width, topRect.height) * 0.56,
            innerColor: hiC.withAlphaComponent(0.42),
            outerColor: .clear
        )

        // Quilted diagonal stitch creases (dark crease + adjacent silk highlight)
        let step: CGFloat = 18.0
        var sx = topRect.minX - topRect.height
        while sx < topRect.maxX + topRect.height {
            ctx.setStrokeColor(NSColor(hex: 0x050814, alpha: 0.34).cgColor)
            ctx.setLineWidth(1.8)
            ctx.move(to: CGPoint(x: sx, y: topRect.minY - 6))
            ctx.addLine(to: CGPoint(x: sx + topRect.height + 12, y: topRect.maxY + 6))
            ctx.move(to: CGPoint(x: sx + topRect.height + 12, y: topRect.minY - 6))
            ctx.addLine(to: CGPoint(x: sx, y: topRect.maxY + 6))
            ctx.strokePath()

            ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.16).cgColor)
            ctx.setLineWidth(1.0)
            ctx.move(to: CGPoint(x: sx + 1.4, y: topRect.minY - 6))
            ctx.addLine(to: CGPoint(x: sx + topRect.height + 13.4, y: topRect.maxY + 6))
            ctx.move(to: CGPoint(x: sx + topRect.height + 13.4, y: topRect.minY - 6))
            ctx.addLine(to: CGPoint(x: sx + 1.4, y: topRect.maxY + 6))
            ctx.strokePath()
            sx += step
        }

        // Quilted satin button dimples anchored across cushion belly
        let dimpleXs: [CGFloat] = [0.22, 0.50, 0.78]
        let dimpleYs: [CGFloat] = topRect.height > 62 ? [0.34, 0.68] : [0.50]
        for ny in dimpleYs {
            for nx in dimpleXs {
                let dx = topRect.minX + topRect.width * nx
                let dy = topRect.minY + topRect.height * ny
                drawRadialGlow(
                    ctx: ctx,
                    center: CGPoint(x: dx, y: dy),
                    radius: 6.5,
                    innerColor: NSColor(hex: 0x050814, alpha: 0.52),
                    outerColor: .clear
                )
                let btnR = CGRect(x: dx - 2.3, y: dy - 2.3, width: 4.6, height: 4.6)
                ctx.setFillColor(NSColor(hex: 0xFACC15, alpha: 0.82).cgColor)
                ctx.fillEllipse(in: btnR)
                ctx.setFillColor(NSColor(white: 1.0, alpha: 0.78).cgColor)
                ctx.fillEllipse(in: CGRect(x: dx - 1.1, y: dy - 1.2, width: 1.8, height: 1.6))
            }
        }
        ctx.restoreGState()

        // 3. Twisted gold piping border & upper gleam
        ctx.addPath(topPath)
        ctx.setStrokeColor(NSColor(hex: 0x0B0F1A).cgColor)
        ctx.setLineWidth(3.2)
        ctx.strokePath()

        ctx.addPath(topPath)
        ctx.setStrokeColor(NSColor(hex: 0xFACC15, alpha: 0.94).cgColor)
        ctx.setLineWidth(1.9)
        ctx.strokePath()

        ctx.restoreGState()
    }

    // MARK: - Primitive 11: progress_bar

    private func drawProgressBar(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let ratio = CGFloat(min(1.0, max(0.0, p.num("ratio") ?? 0.0)))
        let fillTop = color(p.str("fillTopHex") ?? bundle.tokens.elixir.fillTop)
        let fillBot = color(p.str("fillBotHex") ?? bundle.tokens.elixir.fillBot)
        let trackC = color(p.str("trackHex") ?? bundle.tokens.elixir.track)
        let goldBorder = p.bool("goldBorder") ?? false
        let shimmer = p.bool("shimmer") ?? false
        let ticks = Int(p.num("ticks") ?? 0)
        let labelText = p.str("centerText") ?? p.str("text") ?? ""
        let isHeroOverlap = (p.str("elixirStyle") == "hero_overlap")
        let barRect = isHeroOverlap
            ? CGRect(x: rect.minX - 12.0, y: rect.minY, width: rect.width + 12.0, height: rect.height)
            : rect

        let radius = min(8.0, barRect.height * 0.45)
        let outerPath = safeRoundedRectPath(rect: barRect, radius: radius)

        ctx.saveGState()
        ctx.addPath(outerPath)
        ctx.setFillColor(trackC.cgColor)
        ctx.fillPath()

        let innerRect = barRect.insetBy(dx: 2.0, dy: 2.0)
        if ratio > 0.005, innerRect.width > 2, innerRect.height > 2 {
            let fillRect = CGRect(x: innerRect.minX, y: innerRect.minY, width: innerRect.width * ratio, height: innerRect.height)
            let fillPath = safeRoundedRectPath(rect: fillRect, radius: max(2, radius - 2))
            drawVerticalGradient(ctx: ctx, rect: fillRect, topColor: fillTop, botColor: fillBot, clipPath: fillPath)

            if shimmer {
                ctx.saveGState()
                ctx.addPath(fillPath)
                ctx.clip()
                let phase = CGFloat((animTime * 0.9).truncatingRemainder(dividingBy: 1.0))
                let bandX = fillRect.minX - 40 + (fillRect.width + 80) * phase
                let band = CGMutablePath()
                band.move(to: CGPoint(x: bandX, y: fillRect.minY))
                band.addLine(to: CGPoint(x: bandX + 24, y: fillRect.minY))
                band.addLine(to: CGPoint(x: bandX + 8, y: fillRect.maxY))
                band.addLine(to: CGPoint(x: bandX - 16, y: fillRect.maxY))
                band.closeSubpath()
                ctx.addPath(band)
                ctx.setFillColor(NSColor(white: 1.0, alpha: 0.34).cgColor)
                ctx.fillPath()
                ctx.restoreGState()
            }
        }

        if ticks > 1 {
            ctx.saveGState()
            ctx.addPath(safeRoundedRectPath(rect: innerRect, radius: max(2, radius - 2)))
            ctx.clip()
            ctx.setStrokeColor(NSColor(white: 0.0, alpha: 0.45).cgColor)
            ctx.setLineWidth(1.2)
            for t in 1..<ticks {
                let tx = innerRect.minX + innerRect.width * (CGFloat(t) / CGFloat(ticks))
                ctx.move(to: CGPoint(x: tx, y: innerRect.minY))
                ctx.addLine(to: CGPoint(x: tx, y: innerRect.maxY))
            }
            ctx.strokePath()
            ctx.restoreGState()
        }

        ctx.addPath(safeRoundedRectPath(rect: barRect.insetBy(dx: 0.8, dy: 0.8), radius: max(1, radius - 0.8)))
        ctx.setStrokeColor((goldBorder ? color(bundle.tokens.elixir.goldRim) : NSColor(hex: 0x0B1220)).cgColor)
        ctx.setLineWidth(goldBorder ? 2.2 : 1.5)
        ctx.strokePath()

        if !labelText.isEmpty {
            drawStyledText(labelText, in: rect, fontSize: min(12, rect.height * 0.62), bold: true, color: .white, shadowDy: 1.0, strokeW: 1.8, align: .center, shrinkToFit: true)
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 12: arena_pedestal

    private func drawArenaPedestal(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let artKey = p.str("artKey") ?? "arena_campus"
        let haloColor = color(p.str("haloHex"), fallback: 0x52B4FF)
        let ribbonStyle = p.str("ribbonStyle") ?? ""
        let ribbonText = p.str("ribbonText") ?? ""
        let titleText = p.str("titleText") ?? ""
        let subText = p.str("subText") ?? ""
        let lobby3dActive = (uiState.flags["lobby3dActive"] ?? false)

        ctx.saveGState()

        if lobby3dActive {
            // Live 3D floating diorama renders behind this view in ArenaSceneView:
            // Skip opaque 2D octagonal box & arena_campus bitmap, leaving center transparent.
            let imgH = min(rect.height * 0.64, rect.width * 0.56)
            let imgW = min(rect.width * 0.86, imgH * 1.50)
            let islandR = CGRect(x: rect.midX - imgW * 0.5, y: rect.minY + 6, width: imgW, height: imgH)

            // Soft pedestal floor spotlight ellipse under the floating 3D island
            ctx.saveGState()
            let spotCenterY = islandR.maxY - 6.0
            ctx.translateBy(x: rect.midX, y: spotCenterY)
            ctx.scaleBy(x: 1.0, y: 0.28)
            drawRadialGlow(
                ctx: ctx,
                center: .zero,
                radius: imgW * 0.56,
                innerColor: haloColor.withAlphaComponent(0.38),
                outerColor: .clear
            )
            drawRadialGlow(
                ctx: ctx,
                center: CGPoint(x: 0, y: 12.0),
                radius: imgW * 0.42,
                innerColor: NSColor(hex: 0x040B1A, alpha: 0.45),
                outerColor: .clear
            )
            ctx.restoreGState()

            // Beveled stone & gold base accent shelf
            let plinthR = CGRect(x: islandR.minX - 6, y: islandR.maxY - 11, width: islandR.width + 12, height: 18)
            let plinthPath = CGMutablePath()
            plinthPath.move(to: CGPoint(x: plinthR.minX + 12, y: plinthR.minY))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX - 12, y: plinthR.minY))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX, y: plinthR.maxY - 5))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX - 14, y: plinthR.maxY))
            plinthPath.addLine(to: CGPoint(x: plinthR.minX + 14, y: plinthR.maxY))
            plinthPath.addLine(to: CGPoint(x: plinthR.minX, y: plinthR.maxY - 5))
            plinthPath.closeSubpath()
            drawVerticalGradient(ctx: ctx, rect: plinthR, topColor: NSColor(hex: 0x475569, alpha: 0.88), botColor: NSColor(hex: 0x0F172A, alpha: 0.92), clipPath: plinthPath)
            ctx.addPath(plinthPath)
            ctx.setStrokeColor(NSColor(hex: 0xF59E0B, alpha: 0.90).cgColor)
            ctx.setLineWidth(1.6)
            ctx.strokePath()

            // Classic gold-orange ribbon + title + subtitle
            if !ribbonText.isEmpty {
                let ribR = CGRect(x: rect.midX - 90, y: islandR.maxY - 4, width: 180, height: 25)
                let ribP = safeRoundedRectPath(rect: ribR, radius: 9)
                drawVerticalGradient(ctx: ctx, rect: ribR, topColor: NSColor(hex: 0xFFD42E), botColor: NSColor(hex: 0xF58C00), clipPath: ribP)
                ctx.addPath(ribP)
                ctx.setStrokeColor(NSColor(hex: 0x1C0F04).cgColor)
                ctx.setLineWidth(1.8)
                ctx.strokePath()
                ctx.move(to: CGPoint(x: ribR.minX + 10, y: ribR.minY + 1.5))
                ctx.addLine(to: CGPoint(x: ribR.maxX - 10, y: ribR.minY + 1.5))
                ctx.setStrokeColor(NSColor(hex: 0xFEF9C3, alpha: 0.72).cgColor)
                ctx.setLineWidth(1.0)
                ctx.strokePath()
                drawStyledText(ribbonText, in: ribR, fontSize: 12.2, bold: true, color: .white, shadowDy: 1.2, strokeW: 2.0, align: .center, shrinkToFit: true)
            }

            let titleY = islandR.maxY + 24
            if !titleText.isEmpty {
                let tr = CGRect(x: rect.minX + 8, y: titleY, width: rect.width - 16, height: 22)
                drawStyledText(titleText, in: tr, fontSize: 17.5, bold: true, color: .white, shadowDy: 1.6, strokeW: 2.5, align: .center, shrinkToFit: true)
            }
            if !subText.isEmpty {
                let sr = CGRect(x: rect.minX + 8, y: titleY + 21, width: rect.width - 16, height: 16)
                drawStyledText(subText, in: sr, fontSize: 11.5, bold: false, color: NSColor(hex: 0xE2E8F0), shadowDy: 1.0, strokeW: 1.2, align: .center, shrinkToFit: true)
            }
            ctx.restoreGState()
            return
        }

        drawRadialGlow(
            ctx: ctx,
            center: CGPoint(x: rect.midX, y: rect.midY - 8),
            radius: max(rect.width, rect.height) * 0.58,
            innerColor: haloColor.withAlphaComponent(0.40),
            outerColor: haloColor.withAlphaComponent(0.0)
        )

        if ribbonStyle == "bottom_classic" {
            // V2 Royal Floating Pedestal (no clunky black outer box!) + chamfered stone-gold plinth + bottom scroll ribbon
            let imgH = min(rect.height * 0.64, rect.width * 0.56)
            let imgW = min(rect.width * 0.86, imgH * 1.50)
            let islandR = CGRect(x: rect.midX - imgW * 0.5, y: rect.minY + 6, width: imgW, height: imgH)

            // Soft floating arena shadow
            drawRadialGlow(
                ctx: ctx,
                center: CGPoint(x: islandR.midX, y: islandR.maxY + 12),
                radius: islandR.width * 0.46,
                innerColor: NSColor(hex: 0x040B1A, alpha: 0.55),
                outerColor: .clear
            )

            // Sculpted stone & gold bevel plinth beneath floating arena island
            let plinthR = CGRect(x: islandR.minX - 6, y: islandR.maxY - 12, width: islandR.width + 12, height: 22)
            let plinthPath = CGMutablePath()
            plinthPath.move(to: CGPoint(x: plinthR.minX + 10, y: plinthR.minY))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX - 10, y: plinthR.minY))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX, y: plinthR.maxY - 5))
            plinthPath.addLine(to: CGPoint(x: plinthR.maxX - 12, y: plinthR.maxY))
            plinthPath.addLine(to: CGPoint(x: plinthR.minX + 12, y: plinthR.maxY))
            plinthPath.addLine(to: CGPoint(x: plinthR.minX, y: plinthR.maxY - 5))
            plinthPath.closeSubpath()
            drawVerticalGradient(ctx: ctx, rect: plinthR, topColor: NSColor(hex: 0x64748B), botColor: NSColor(hex: 0x1E293B), clipPath: plinthPath)
            ctx.addPath(plinthPath)
            ctx.setStrokeColor(NSColor(hex: 0xF59E0B, alpha: 0.85).cgColor)
            ctx.setLineWidth(1.6)
            ctx.strokePath()

            // Crisp floating arena preview without dark box rim
            if let cg = cgImage(forArtKey: artKey) {
                drawFlippedCGImage(cg, in: islandR, context: ctx, clipRadius: 16)
            } else {
                let fallbackP = safeRoundedRectPath(rect: islandR, radius: 16)
                drawVerticalGradient(ctx: ctx, rect: islandR, topColor: NSColor(hex: 0x38BDF8), botColor: NSColor(hex: 0x1D4ED8), clipPath: fallbackP)
            }

            // Sunlit inner top rim sheen on floating arena
            let islandRim = safeRoundedRectPath(rect: islandR.insetBy(dx: 0.8, dy: 0.8), radius: 15)
            ctx.addPath(islandRim)
            ctx.setStrokeColor(NSColor(hex: 0x93C5FD, alpha: 0.55).cgColor)
            ctx.setLineWidth(1.4)
            ctx.strokePath()

            // Classic bottom royal scroll ribbon anchored at plinth bottom edge
            if !ribbonText.isEmpty {
                let ribR = CGRect(x: rect.midX - 86, y: islandR.maxY - 4, width: 172, height: 24)
                let ribP = safeRoundedRectPath(rect: ribR, radius: 9)
                drawVerticalGradient(ctx: ctx, rect: ribR, topColor: NSColor(hex: 0xFFD42E), botColor: NSColor(hex: 0xF58C00), clipPath: ribP)
                ctx.addPath(ribP)
                ctx.setStrokeColor(NSColor(hex: 0x1C0F04).cgColor)
                ctx.setLineWidth(1.8)
                ctx.strokePath()
                drawStyledText(ribbonText, in: ribR, fontSize: 12.0, bold: true, color: .white, shadowDy: 1.2, strokeW: 2.0, align: .center, shrinkToFit: true)
            }

            let titleY = islandR.maxY + 23
            if !titleText.isEmpty {
                let tr = CGRect(x: rect.minX + 8, y: titleY, width: rect.width - 16, height: 22)
                drawStyledText(titleText, in: tr, fontSize: 17.5, bold: true, color: .white, shadowDy: 1.6, strokeW: 2.5, align: .center, shrinkToFit: true)
            }
            if !subText.isEmpty {
                let sr = CGRect(x: rect.minX + 8, y: titleY + 21, width: rect.width - 16, height: 16)
                drawStyledText(subText, in: sr, fontSize: 11.5, bold: false, color: NSColor(hex: 0xE2E8F0), shadowDy: 1.0, strokeW: 1.2, align: .center, shrinkToFit: true)
            }
            ctx.restoreGState()
            return
        }

        let imgH = min(rect.height * 0.64, rect.width * 0.56)
        let imgW = min(rect.width * 0.86, imgH * 1.48)
        let cardRect = CGRect(x: rect.midX - imgW * 0.5, y: rect.minY + 10, width: imgW, height: imgH)

        let baseR = CGRect(x: cardRect.minX - 6, y: cardRect.maxY - 12, width: cardRect.width + 12, height: 18)
        let baseP = safeRoundedRectPath(rect: baseR, radius: 9)
        drawVerticalGradient(ctx: ctx, rect: baseR, topColor: NSColor(hex: 0x475569), botColor: NSColor(hex: 0x0F172A), clipPath: baseP)

        let frameR = cardRect.insetBy(dx: -4, dy: -4)
        let frameP = safeRoundedRectPath(rect: frameR, radius: 16)
        drawVerticalGradient(ctx: ctx, rect: frameR, topColor: NSColor(hex: 0xFACC15), botColor: NSColor(hex: 0xB45309), clipPath: frameP)
        ctx.addPath(frameP)
        ctx.setStrokeColor(NSColor(hex: 0x0B1220).cgColor)
        ctx.setLineWidth(2.0)
        ctx.strokePath()

        if let cg = cgImage(forArtKey: artKey) {
            drawFlippedCGImage(cg, in: cardRect, context: ctx, clipRadius: 12)
        } else {
            let fallbackP = safeRoundedRectPath(rect: cardRect, radius: 12)
            drawVerticalGradient(ctx: ctx, rect: cardRect, topColor: NSColor(hex: 0x38BDF8), botColor: NSColor(hex: 0x1E3A8A), clipPath: fallbackP)
        }

        if !ribbonText.isEmpty {
            let ribR = CGRect(x: rect.midX - 88, y: frameR.minY - 8, width: 176, height: 22)
            let ribP = safeRoundedRectPath(rect: ribR, radius: 8)
            drawVerticalGradient(ctx: ctx, rect: ribR, topColor: NSColor(hex: 0xFFE24D), botColor: NSColor(hex: 0xF59806), clipPath: ribP)
            ctx.addPath(ribP)
            ctx.setStrokeColor(NSColor(hex: 0x1B1106).cgColor)
            ctx.setLineWidth(1.5)
            ctx.strokePath()
            drawStyledText(ribbonText, in: ribR, fontSize: 11.5, bold: true, color: .white, shadowDy: 1.0, strokeW: 1.8, align: .center, shrinkToFit: true)
        }

        let titleY = cardRect.maxY + 8
        if !titleText.isEmpty {
            let tr = CGRect(x: rect.minX + 8, y: titleY, width: rect.width - 16, height: 22)
            drawStyledText(titleText, in: tr, fontSize: 17, bold: true, color: .white, shadowDy: 1.5, strokeW: 2.2, align: .center, shrinkToFit: true)
        }
        if !subText.isEmpty {
            let sr = CGRect(x: rect.minX + 8, y: titleY + 21, width: rect.width - 16, height: 16)
            drawStyledText(subText, in: sr, fontSize: 11.5, bold: false, color: NSColor(hex: 0xCBD5E1), shadowDy: 1.0, strokeW: 0.8, align: .center, shrinkToFit: true)
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 13: nav_bar

    private func drawNavBar(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let tok = bundle.tokens.navBar
        let tabs = op.props.tabs
        let activeTab = op.props.str("activeTab") ?? ""
        let quadRect = QuadRect(x: Double(rect.minX), y: Double(rect.minY), w: Double(rect.width), h: Double(rect.height))
        let tabRects = QuadLayoutSolver.computeNavTabRects(barRect: quadRect, tabs: tabs, activeTab: activeTab, tokens: tok)

        ctx.saveGState()
        // Brushed slate steel dock rail
        drawVerticalGradient(ctx: ctx, rect: rect, topColor: color(tok.top), botColor: color(tok.bot))
        ctx.setFillColor(NSColor(white: 1.0, alpha: 0.04).cgColor)
        var brushY = rect.minY + 4
        while brushY < rect.maxY {
            ctx.fill(CGRect(x: rect.minX, y: brushY, width: rect.width, height: 1.0))
            brushY += 4.0
        }
        ctx.setFillColor(color(tok.rim).cgColor)
        ctx.fill(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: 2.0))

        // Vertical seams & inactive tabs first, then popped active tab on top
        for (idx, tab) in tabs.enumerated() where idx < tabRects.count {
            let tr = tabRects[idx].cgRect
            let isActive = (tab.id == activeTab)
            if !isActive {
                if idx > 0 {
                    ctx.setFillColor(color(tok.seam).cgColor)
                    ctx.fill(CGRect(x: tr.minX, y: tr.minY + 8, width: 1.5, height: tr.height - 16))
                }
                let iconR = CGRect(x: tr.midX - 13, y: tr.minY + 13, width: 26, height: 26)
                drawIcon(name: tab.icon, in: iconR, color: NSColor(hex: 0xCBD5E1), ctx: ctx)
                let lblR = CGRect(x: tr.minX + 4, y: tr.maxY - 26, width: tr.width - 8, height: 18)
                drawStyledText(tab.label, in: lblR, fontSize: 12.0, bold: true, color: NSColor(hex: 0xCBD5E1), shadowDy: 1.0, strokeW: 1.2, align: .center, shrinkToFit: true)
            }
        }

        // Draw popped active tab above base bar (no clipping on upward pop!)
        for (idx, tab) in tabs.enumerated() where idx < tabRects.count && tab.id == activeTab {
            let tr = tabRects[idx].cgRect
            let activeP = safeRoundedRectPath(rect: tr, radius: 10)
            drawVerticalGradient(ctx: ctx, rect: tr, topColor: color(tok.activeTop), botColor: color(tok.activeBot), clipPath: activeP)

            ctx.addPath(activeP)
            ctx.setStrokeColor(color(tok.rim).cgColor)
            ctx.setLineWidth(1.8)
            ctx.strokePath()

            let iconR = CGRect(x: tr.midX - 16, y: tr.minY + 10, width: 32, height: 32)
            drawIcon(name: tab.icon, in: iconR, color: .white, ctx: ctx)

            let lblR = CGRect(x: tr.minX + 18, y: tr.maxY - 28, width: max(16, tr.width - 36), height: 20)
            drawStyledText(tab.label, in: lblR, fontSize: 14.5, bold: true, color: .white, shadowDy: 1.5, strokeW: 2.0, align: .center, shrinkToFit: true)

            // Flanking cyan triangles (◀ ▶)
            let arrowC = color(tok.arrow).cgColor
            let cy = lblR.midY
            let arrowHalf: CGFloat = 4.2
            let leftTipX = tr.minX + 10
            let lp = CGMutablePath()
            lp.move(to: CGPoint(x: leftTipX, y: cy))
            lp.addLine(to: CGPoint(x: leftTipX + 6, y: cy - arrowHalf))
            lp.addLine(to: CGPoint(x: leftTipX + 6, y: cy + arrowHalf))
            lp.closeSubpath()
            ctx.setFillColor(arrowC)
            ctx.addPath(lp)
            ctx.fillPath()

            let rightTipX = tr.maxX - 10
            let rp = CGMutablePath()
            rp.move(to: CGPoint(x: rightTipX, y: cy))
            rp.addLine(to: CGPoint(x: rightTipX - 6, y: cy - arrowHalf))
            rp.addLine(to: CGPoint(x: rightTipX - 6, y: cy + arrowHalf))
            rp.closeSubpath()
            ctx.addPath(rp)
            ctx.fillPath()
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 14: card_tile

    private func drawCardTile(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let artKey = p.str("artKey") ?? p.str("cardId") ?? ""
        let label = p.str("label") ?? ""
        let rarity = p.str("rarity") ?? "common"
        let cost = Int((p.num("cost") ?? 0).rounded())
        let costPlacement = p.str("costPlacement") ?? "topLeft"
        let selected = p.bool("selected") ?? false
        let disabled = p.bool("disabled") ?? false
        let curtainRatio = min(1.0, max(0.0, p.num("curtainRatio") ?? 0.0))
        let badge = p.str("badge") ?? ""
        let hotkey = p.str("hotkey") ?? ""
        let cycleSlide = CGFloat(min(1.0, max(0.0, p.num("cycleSlide") ?? 0.0)))
        let deal = CGFloat(min(1.0, max(0.0, p.num("dealDelay") ?? 0.0)))
        let dealFrac: CGFloat = deal > 0.001 ? min(1.0, deal * 1.65) : 0.0
        let readyFlash = CGFloat(min(1.0, max(0.0, p.num("readyFlash") ?? 0.0)))
        let lift = selected ? CGFloat(p.num("liftPx") ?? 0.0) : 0.0

        let drawRect = rect.offsetBy(dx: -cycleSlide * 24.0, dy: -lift + dealFrac * 18.0)
        let radius: CGFloat = 9.0
        let lipH: CGFloat = 4.5

        let rimHexStr = bundle.tokens.rarity[rarity] ?? bundle.tokens.rarity["common"] ?? "#CBD5E1"
        let rimColor: NSColor
        let rimTopHighlight: NSColor
        let rimBottomShade: NSColor
        let lipFaceColor: NSColor
        if selected {
            rimColor = NSColor(hex: 0xFEF08A)
            rimTopHighlight = NSColor(hex: 0xFEF9C3)
            rimBottomShade = NSColor(hex: 0xD97706)
            lipFaceColor = NSColor(hex: 0x92400E)
        } else if disabled {
            rimColor = NSColor(hex: 0x64748B)
            rimTopHighlight = NSColor(hex: 0x94A3B8)
            rimBottomShade = NSColor(hex: 0x334155)
            lipFaceColor = NSColor(hex: 0x1E293B)
        } else {
            rimColor = color(rimHexStr, fallback: 0xCBD5E1)
            switch rarity {
            case "legendary":
                rimTopHighlight = NSColor(hex: 0x67E8F9)
                rimBottomShade = NSColor(hex: 0xA855F7)
                lipFaceColor = NSColor(hex: 0x4C1D95)
            case "epic":
                rimTopHighlight = NSColor(hex: 0xF0ABFC)
                rimBottomShade = NSColor(hex: 0x7E22CE)
                lipFaceColor = NSColor(hex: 0x4A044E)
            case "rare":
                rimTopHighlight = NSColor(hex: 0xFDBA74)
                rimBottomShade = NSColor(hex: 0xC2410C)
                lipFaceColor = NSColor(hex: 0x7C2D12)
            default:
                rimTopHighlight = NSColor(hex: 0xF1F5F9)
                rimBottomShade = NSColor(hex: 0x64748B)
                lipFaceColor = NSColor(hex: 0x334155)
            }
        }

        ctx.saveGState()
        if dealFrac > 0.001 {
            ctx.setAlpha(max(0.14, 1.0 - dealFrac * 0.86))
        }
        if selected {
            drawRadialGlow(ctx: ctx, center: CGPoint(x: drawRect.midX, y: drawRect.midY), radius: max(drawRect.width, drawRect.height) * 0.74, innerColor: NSColor(hex: 0xFACC15, alpha: 0.48), outerColor: .clear)
        }

        // Deeper 4.5px 3D bottom lip base
        let lipRect = CGRect(x: drawRect.minX, y: drawRect.minY + 1.0, width: drawRect.width, height: drawRect.height + lipH)
        let lipPath = safeRoundedRectPath(rect: lipRect, radius: radius)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 2.5), blur: 4.0, color: NSColor(white: 0, alpha: 0.48).cgColor)
        ctx.addPath(lipPath)
        ctx.setFillColor(lipFaceColor.cgColor)
        ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(lipPath)
        ctx.setStrokeColor(NSColor(hex: 0x050811).cgColor)
        ctx.setLineWidth(1.3)
        ctx.strokePath()

        // Rich metallic rarity outer frame card body
        let outerP = safeRoundedRectPath(rect: drawRect, radius: radius)
        drawVerticalGradient(ctx: ctx, rect: drawRect, topColor: rimTopHighlight, botColor: rimBottomShade, clipPath: outerP)

        // Inset bevel shadow well around portrait cavity
        let wellInset: CGFloat = 2.4
        let wellRect = drawRect.insetBy(dx: wellInset, dy: wellInset)
        let wellP = safeRoundedRectPath(rect: wellRect, radius: max(3, radius - wellInset))
        ctx.addPath(wellP)
        ctx.setFillColor(NSColor(hex: 0x050811).cgColor)
        ctx.fillPath()

        let artInset: CGFloat = 3.4
        let artRect = drawRect.insetBy(dx: artInset, dy: artInset)
        let artRadius = max(3, radius - artInset)
        let rechargeFromBottom = p.bool("rechargeFromBottom") ?? false
        let cardColorCG = cgImage(forArtKey: artKey, fallbackTitle: label)
        if let cg = cardColorCG {
            let drawImg = disabled ? grayCGImage(forArtKey: artKey, source: cg) : cg
            drawFlippedCGImage(drawImg, in: artRect, context: ctx, clipRadius: artRadius, alpha: disabled ? 0.72 : 1.0)
        }

        // Unaffordable rising elixir recharge reveal (V2 bottom-to-top color clip + 2px #FF9BFF hairline)
        if disabled && curtainRatio > 0.005 {
            let artP = safeRoundedRectPath(rect: artRect, radius: artRadius)
            ctx.saveGState()
            ctx.addPath(artP)
            ctx.clip()
            let fillH = artRect.height * CGFloat(curtainRatio)
            let waterlineY = artRect.maxY - fillH
            let fillR = CGRect(x: artRect.minX, y: waterlineY, width: artRect.width, height: fillH)

            if rechargeFromBottom, let cg = cardColorCG {
                ctx.setFillColor(NSColor(hex: 0x1E1033, alpha: 0.30).cgColor)
                ctx.fill(CGRect(x: artRect.minX, y: artRect.minY, width: artRect.width, height: max(0, waterlineY - artRect.minY)))
                ctx.saveGState()
                ctx.clip(to: fillR)
                drawFlippedCGImage(cg, in: artRect, context: ctx, clipRadius: artRadius, alpha: 1.0)
                ctx.setFillColor(NSColor(hex: 0xEC3AE8, alpha: 0.14).cgColor)
                ctx.fill(fillR)
                ctx.restoreGState()
            } else {
                drawVerticalGradient(ctx: ctx, rect: fillR, topColor: NSColor(hex: 0xEC3AE8, alpha: 0.42), botColor: NSColor(hex: 0x7E22CE, alpha: 0.62))
            }

            ctx.setFillColor(NSColor(hex: 0xFF9BFF).cgColor)
            ctx.fill(CGRect(x: artRect.minX, y: waterlineY, width: artRect.width, height: 2.0))
            ctx.restoreGState()
        }

        // Top inset bevel well cast shadow + diagonal glass shine sweep
        let artClip = safeRoundedRectPath(rect: artRect, radius: artRadius)
        ctx.saveGState()
        ctx.addPath(artClip)
        ctx.clip()
        drawVerticalGradient(
            ctx: ctx,
            rect: CGRect(x: artRect.minX, y: artRect.minY, width: artRect.width, height: 6.5),
            topColor: NSColor(white: 0.0, alpha: 0.38),
            botColor: .clear
        )
        if !disabled {
            let sweep1 = CGMutablePath()
            sweep1.move(to: CGPoint(x: artRect.minX - 6, y: artRect.minY + artRect.height * 0.28))
            sweep1.addLine(to: CGPoint(x: artRect.minX + artRect.width * 0.38, y: artRect.minY - 4))
            sweep1.addLine(to: CGPoint(x: artRect.minX + artRect.width * 0.62, y: artRect.minY - 4))
            sweep1.addLine(to: CGPoint(x: artRect.minX - 6, y: artRect.minY + artRect.height * 0.56))
            sweep1.closeSubpath()
            ctx.addPath(sweep1)
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.14).cgColor)
            ctx.fillPath()

            let sweep2 = CGMutablePath()
            sweep2.move(to: CGPoint(x: artRect.minX + artRect.width * 0.66, y: artRect.minY - 4))
            sweep2.addLine(to: CGPoint(x: artRect.minX + artRect.width * 0.74, y: artRect.minY - 4))
            sweep2.addLine(to: CGPoint(x: artRect.minX - 6, y: artRect.minY + artRect.height * 0.70))
            sweep2.addLine(to: CGPoint(x: artRect.minX - 6, y: artRect.minY + artRect.height * 0.62))
            sweep2.closeSubpath()
            ctx.addPath(sweep2)
            ctx.setFillColor(NSColor(white: 1.0, alpha: 0.09).cgColor)
            ctx.fillPath()
        }
        ctx.restoreGState()

        // Ready flash sheen
        if readyFlash > 0.01 {
            ctx.addPath(artClip)
            ctx.setFillColor(NSColor(hex: 0xFEF9C3, alpha: readyFlash * 0.48).cgColor)
            ctx.fillPath()
        }

        // Card name bar cleanly positioned ABOVE bottomCenter droplet when costPlacement == "bottomCenter"
        if !label.isEmpty {
            let barH: CGFloat = 17.0
            let bottomClearance: CGFloat = (drawRect.height < 84.0) ? 17.0 : 20.0
            let barY = (costPlacement == "bottomCenter") ? (drawRect.maxY - barH - bottomClearance) : (drawRect.maxY - barH - 2.0)
            if barY > drawRect.minY + 18 {
                let barR = CGRect(x: artRect.minX, y: barY, width: artRect.width, height: barH)
                ctx.addPath(safeRoundedRectPath(rect: barR, radius: 4))
                ctx.setFillColor(NSColor(hex: 0x090E1A, alpha: 0.80).cgColor)
                ctx.fillPath()
                drawStyledText(label, in: barR.insetBy(dx: 2, dy: 1), fontSize: 9.8, bold: true, color: .white, shadowDy: 0.8, strokeW: 1.2, align: .center, shrinkToFit: true)
            }
        }

        // Crisp outer metallic rarity rim contour + upper specular edge highlight
        ctx.addPath(safeRoundedRectPath(rect: drawRect.insetBy(dx: 0.8, dy: 0.8), radius: max(2, radius - 0.8)))
        ctx.setStrokeColor(rimColor.cgColor)
        ctx.setLineWidth(selected ? 2.2 : 1.6)
        ctx.strokePath()
        ctx.addPath(outerP)
        ctx.setStrokeColor(NSColor(hex: 0x050811, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.1)
        ctx.strokePath()

        // Cost droplet
        if cost > 0 {
            let isBottomCenter = (costPlacement == "bottomCenter")
            let dropSz: CGFloat = isBottomCenter ? (drawRect.height < 84.0 ? 18.0 : 21.0) : 20.0
            let dropRect: CGRect = isBottomCenter
                ? CGRect(x: drawRect.midX - dropSz * 0.5, y: drawRect.maxY - dropSz * 0.88, width: dropSz, height: dropSz)
                : CGRect(x: drawRect.minX - 2.0, y: drawRect.minY - 2.0, width: dropSz, height: dropSz)
            drawTeardrop(
                rect: dropRect,
                value: "\(cost)",
                fillTop: color(bundle.tokens.elixir.fillTop),
                fillMid: color(bundle.tokens.elixir.fillMid),
                fillBot: color(bundle.tokens.elixir.fillBot),
                goldRim: nil,
                pulse: false,
                dimmed: disabled,
                ctx: ctx
            )
        }

        // Active deck badge ("出战")
        if !badge.isEmpty {
            let bR = CGRect(x: drawRect.maxX - 34, y: drawRect.minY + 3, width: 31, height: 15)
            let bP = safeRoundedRectPath(rect: bR, radius: 5)
            ctx.addPath(bP)
            ctx.setFillColor(NSColor(hex: 0x16A34A).cgColor)
            ctx.fillPath()
            ctx.addPath(bP)
            ctx.setStrokeColor(NSColor(hex: 0x052E16).cgColor)
            ctx.setLineWidth(1.0)
            ctx.strokePath()
            drawStyledText(badge, in: bR, fontSize: 9.0, bold: true, color: .white, shadowDy: 0.5, strokeW: 1.0, align: .center, shrinkToFit: true)
        }

        // Hand slot hotkey ("1"..."4")
        if !hotkey.isEmpty {
            let hR = CGRect(x: drawRect.maxX - 18, y: drawRect.minY + 3, width: 15, height: 15)
            let hP = safeRoundedRectPath(rect: hR, radius: 4)
            ctx.addPath(hP)
            ctx.setFillColor(NSColor(hex: 0x0F172A, alpha: 0.86).cgColor)
            ctx.fillPath()
            ctx.addPath(hP)
            ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.35).cgColor)
            ctx.setLineWidth(0.8)
            ctx.strokePath()
            drawStyledText(hotkey, in: hR, fontSize: 9.5, bold: true, color: NSColor(hex: 0xE2E8F0), shadowDy: 0, strokeW: 0, align: .center, shrinkToFit: false)
        }

        ctx.restoreGState()
    }

    // MARK: - Primitive 15: icon (All 17 QuadUI vector icons)

    private func drawIcon(name: String, in rect: CGRect, color: NSColor, ctx: CGContext) {
        let s = min(rect.width, rect.height)
        guard s > 2 else { return }
        let r = CGRect(x: rect.midX - s * 0.5, y: rect.midY - s * 0.5, width: s, height: s).insetBy(dx: s * 0.1, dy: s * 0.1)
        let w = r.width
        let h = r.height
        let x0 = r.minX
        let y0 = r.minY

        ctx.saveGState()
        ctx.setFillColor(color.cgColor)
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        let lw = max(1.4, s * 0.10)
        ctx.setLineWidth(lw)

        switch name {
        case "bolt":
            let p = CGMutablePath()
            p.move(to: CGPoint(x: x0 + w * 0.58, y: y0))
            p.addLine(to: CGPoint(x: x0 + w * 0.18, y: y0 + h * 0.54))
            p.addLine(to: CGPoint(x: x0 + w * 0.48, y: y0 + h * 0.54))
            p.addLine(to: CGPoint(x: x0 + w * 0.38, y: y0 + h))
            p.addLine(to: CGPoint(x: x0 + w * 0.82, y: y0 + h * 0.44))
            p.addLine(to: CGPoint(x: x0 + w * 0.52, y: y0 + h * 0.44))
            p.closeSubpath()
            ctx.addPath(p); ctx.fillPath()

        case "book":
            let p = CGMutablePath()
            p.move(to: CGPoint(x: x0 + w * 0.5, y: y0 + h * 0.22))
            p.addLine(to: CGPoint(x: x0 + w * 0.08, y: y0 + h * 0.14))
            p.addLine(to: CGPoint(x: x0 + w * 0.08, y: y0 + h * 0.84))
            p.addLine(to: CGPoint(x: x0 + w * 0.5, y: y0 + h * 0.90))
            p.addLine(to: CGPoint(x: x0 + w * 0.92, y: y0 + h * 0.84))
            p.addLine(to: CGPoint(x: x0 + w * 0.92, y: y0 + h * 0.14))
            p.closeSubpath()
            ctx.addPath(p); ctx.strokePath()
            ctx.move(to: CGPoint(x: x0 + w * 0.5, y: y0 + h * 0.22))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.5, y: y0 + h * 0.90))
            ctx.strokePath()

        case "cards":
            let r1 = CGRect(x: x0 + w * 0.08, y: y0 + h * 0.22, width: w * 0.54, height: h * 0.72)
            let r2 = CGRect(x: x0 + w * 0.38, y: y0 + h * 0.06, width: w * 0.54, height: h * 0.72)
            ctx.addPath(safeRoundedRectPath(rect: r1, radius: 3)); ctx.strokePath()
            ctx.addPath(safeRoundedRectPath(rect: r2, radius: 3)); ctx.fillPath()

        case "close":
            ctx.move(to: CGPoint(x: x0 + w * 0.18, y: y0 + h * 0.18))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.82, y: y0 + h * 0.82))
            ctx.move(to: CGPoint(x: x0 + w * 0.82, y: y0 + h * 0.18))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.18, y: y0 + h * 0.82))
            ctx.strokePath()

        case "crown_mini":
            let p = CGMutablePath()
            p.move(to: CGPoint(x: x0 + w * 0.10, y: y0 + h * 0.82))
            p.addLine(to: CGPoint(x: x0 + w * 0.06, y: y0 + h * 0.26))
            p.addLine(to: CGPoint(x: x0 + w * 0.34, y: y0 + h * 0.52))
            p.addLine(to: CGPoint(x: x0 + w * 0.50, y: y0 + h * 0.14))
            p.addLine(to: CGPoint(x: x0 + w * 0.66, y: y0 + h * 0.52))
            p.addLine(to: CGPoint(x: x0 + w * 0.94, y: y0 + h * 0.26))
            p.addLine(to: CGPoint(x: x0 + w * 0.90, y: y0 + h * 0.82))
            p.closeSubpath()
            ctx.addPath(p); ctx.fillPath()

        case "door":
            let fR = CGRect(x: x0 + w * 0.18, y: y0 + h * 0.08, width: w * 0.64, height: h * 0.84)
            ctx.addPath(safeRoundedRectPath(rect: fR, radius: 2.5)); ctx.strokePath()
            ctx.fillEllipse(in: CGRect(x: x0 + w * 0.60, y: y0 + h * 0.46, width: w * 0.14, height: h * 0.14))

        case "gear":
            let center = CGPoint(x: r.midX, y: r.midY)
            for i in 0..<8 {
                let a = CGFloat(i) * (.pi / 4.0)
                ctx.move(to: CGPoint(x: center.x + cos(a) * w * 0.28, y: center.y + sin(a) * h * 0.28))
                ctx.addLine(to: CGPoint(x: center.x + cos(a) * w * 0.46, y: center.y + sin(a) * h * 0.46))
            }
            ctx.strokePath()
            ctx.fillEllipse(in: CGRect(x: center.x - w * 0.28, y: center.y - h * 0.28, width: w * 0.56, height: h * 0.56))
            ctx.setFillColor(NSColor(hex: 0x0B1220).cgColor)
            ctx.fillEllipse(in: CGRect(x: center.x - w * 0.12, y: center.y - h * 0.12, width: w * 0.24, height: h * 0.24))

        case "infinity":
            let lR = CGRect(x: x0 + w * 0.04, y: y0 + h * 0.28, width: w * 0.44, height: h * 0.44)
            let rR = CGRect(x: x0 + w * 0.52, y: y0 + h * 0.28, width: w * 0.44, height: h * 0.44)
            ctx.strokeEllipse(in: lR)
            ctx.strokeEllipse(in: rR)

        case "play":
            let p = CGMutablePath()
            p.move(to: CGPoint(x: x0 + w * 0.22, y: y0 + h * 0.12))
            p.addLine(to: CGPoint(x: x0 + w * 0.88, y: y0 + h * 0.50))
            p.addLine(to: CGPoint(x: x0 + w * 0.22, y: y0 + h * 0.88))
            p.closeSubpath()
            ctx.addPath(p); ctx.fillPath()

        case "refresh":
            let arcR = CGRect(x: x0 + w * 0.12, y: y0 + h * 0.12, width: w * 0.76, height: h * 0.76)
            ctx.addArc(center: CGPoint(x: arcR.midX, y: arcR.midY), radius: arcR.width * 0.5, startAngle: 0.4, endAngle: .pi * 1.75, clockwise: false)
            ctx.strokePath()
            let ap = CGMutablePath()
            ap.move(to: CGPoint(x: x0 + w * 0.74, y: y0 + h * 0.08))
            ap.addLine(to: CGPoint(x: x0 + w * 0.92, y: y0 + h * 0.30))
            ap.addLine(to: CGPoint(x: x0 + w * 0.66, y: y0 + h * 0.32))
            ap.closeSubpath()
            ctx.addPath(ap); ctx.fillPath()

        case "replay":
            ctx.addPath(safeRoundedRectPath(rect: r.insetBy(dx: 1, dy: 2), radius: 4))
            ctx.strokePath()
            let tp = CGMutablePath()
            tp.move(to: CGPoint(x: x0 + w * 0.36, y: y0 + h * 0.28))
            tp.addLine(to: CGPoint(x: x0 + w * 0.74, y: y0 + h * 0.50))
            tp.addLine(to: CGPoint(x: x0 + w * 0.36, y: y0 + h * 0.72))
            tp.closeSubpath()
            ctx.addPath(tp); ctx.fillPath()

        case "search":
            ctx.strokeEllipse(in: CGRect(x: x0 + w * 0.08, y: y0 + h * 0.08, width: w * 0.60, height: h * 0.60))
            ctx.move(to: CGPoint(x: x0 + w * 0.60, y: y0 + h * 0.60))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.90, y: y0 + h * 0.90))
            ctx.strokePath()

        case "shield":
            let p = CGMutablePath()
            p.move(to: CGPoint(x: r.midX, y: y0 + h * 0.06))
            p.addLine(to: CGPoint(x: x0 + w * 0.88, y: y0 + h * 0.22))
            p.addLine(to: CGPoint(x: x0 + w * 0.82, y: y0 + h * 0.66))
            p.addLine(to: CGPoint(x: r.midX, y: y0 + h * 0.94))
            p.addLine(to: CGPoint(x: x0 + w * 0.18, y: y0 + h * 0.66))
            p.addLine(to: CGPoint(x: x0 + w * 0.12, y: y0 + h * 0.22))
            p.closeSubpath()
            ctx.addPath(p); ctx.fillPath()

        case "swords":
            ctx.move(to: CGPoint(x: x0 + w * 0.14, y: y0 + h * 0.86))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.86, y: y0 + h * 0.14))
            ctx.move(to: CGPoint(x: x0 + w * 0.86, y: y0 + h * 0.86))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.14, y: y0 + h * 0.14))
            ctx.move(to: CGPoint(x: x0 + w * 0.14, y: y0 + h * 0.66))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.34, y: y0 + h * 0.86))
            ctx.move(to: CGPoint(x: x0 + w * 0.86, y: y0 + h * 0.66))
            ctx.addLine(to: CGPoint(x: x0 + w * 0.66, y: y0 + h * 0.86))
            ctx.strokePath()

        case "trophy":
            let cup = CGMutablePath()
            cup.move(to: CGPoint(x: x0 + w * 0.22, y: y0 + h * 0.12))
            cup.addLine(to: CGPoint(x: x0 + w * 0.78, y: y0 + h * 0.12))
            cup.addLine(to: CGPoint(x: x0 + w * 0.68, y: y0 + h * 0.56))
            cup.addLine(to: CGPoint(x: x0 + w * 0.32, y: y0 + h * 0.56))
            cup.closeSubpath()
            ctx.addPath(cup); ctx.fillPath()
            ctx.fill(CGRect(x: r.midX - w * 0.08, y: y0 + h * 0.54, width: w * 0.16, height: h * 0.22))
            ctx.fill(CGRect(x: x0 + w * 0.26, y: y0 + h * 0.76, width: w * 0.48, height: h * 0.14))

        case "volume_on", "volume_off":
            let spk = CGMutablePath()
            spk.move(to: CGPoint(x: x0 + w * 0.12, y: y0 + h * 0.36))
            spk.addLine(to: CGPoint(x: x0 + w * 0.34, y: y0 + h * 0.36))
            spk.addLine(to: CGPoint(x: x0 + w * 0.58, y: y0 + h * 0.16))
            spk.addLine(to: CGPoint(x: x0 + w * 0.58, y: y0 + h * 0.84))
            spk.addLine(to: CGPoint(x: x0 + w * 0.34, y: y0 + h * 0.64))
            spk.addLine(to: CGPoint(x: x0 + w * 0.12, y: y0 + h * 0.64))
            spk.closeSubpath()
            ctx.addPath(spk); ctx.fillPath()
            if name == "volume_on" {
                ctx.addArc(center: CGPoint(x: x0 + w * 0.58, y: r.midY), radius: w * 0.22, startAngle: -.pi * 0.35, endAngle: .pi * 0.35, clockwise: false)
                ctx.strokePath()
                ctx.addArc(center: CGPoint(x: x0 + w * 0.58, y: r.midY), radius: w * 0.36, startAngle: -.pi * 0.35, endAngle: .pi * 0.35, clockwise: false)
                ctx.strokePath()
            } else {
                ctx.setStrokeColor(NSColor(hex: 0xFB7185).cgColor)
                ctx.move(to: CGPoint(x: x0 + w * 0.68, y: y0 + h * 0.30))
                ctx.addLine(to: CGPoint(x: x0 + w * 0.94, y: y0 + h * 0.70))
                ctx.move(to: CGPoint(x: x0 + w * 0.94, y: y0 + h * 0.30))
                ctx.addLine(to: CGPoint(x: x0 + w * 0.68, y: y0 + h * 0.70))
                ctx.strokePath()
            }

        default:
            ctx.fillEllipse(in: r.insetBy(dx: w * 0.22, dy: h * 0.22))
        }
        ctx.restoreGState()
    }

    // MARK: - Primitive 16: text_input

    private func drawTextInput(op: QuadDrawOp, rect: CGRect, ctx: CGContext) {
        let p = op.props
        let fieldKey = p.str("fieldKey") ?? ""
        let focused = p.bool("focused") ?? false
        let val = p.str("value") ?? ""
        let placeholder = p.str("placeholder") ?? ""
        let radius: CGFloat = 9.0

        ctx.saveGState()
        let path = safeRoundedRectPath(rect: rect, radius: radius)
        ctx.addPath(path)
        ctx.setFillColor(NSColor(hex: 0x0F172A, alpha: 0.94).cgColor)
        ctx.fillPath()

        drawVerticalGradient(
            ctx: ctx,
            rect: CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: min(10, rect.height * 0.32)),
            topColor: NSColor(white: 0, alpha: 0.38),
            botColor: NSColor(white: 0, alpha: 0.0),
            clipPath: path
        )

        ctx.addPath(safeRoundedRectPath(rect: rect.insetBy(dx: 0.9, dy: 0.9), radius: max(2, radius - 0.9)))
        ctx.setStrokeColor((focused ? NSColor(hex: 0x60A5FA) : NSColor(hex: 0x334155)).cgColor)
        ctx.setLineWidth(focused ? 2.0 : 1.4)
        ctx.strokePath()

        let floatingActiveForField = !floatingField.isHidden && activeInputFieldKey == fieldKey
        if !floatingActiveForField {
            let showPlaceholder = val.isEmpty
            let displayStr = showPlaceholder ? placeholder : val
            let txtColor = showPlaceholder ? NSColor(hex: 0x64748B) : NSColor(hex: 0xF8FAFC)
            let align: NSTextAlignment = (fieldKey == "room_code") ? .center : .left
            drawStyledText(displayStr, in: rect.insetBy(dx: 8, dy: 4), fontSize: fieldKey == "room_code" ? 13.5 : 12.0, bold: !showPlaceholder, color: txtColor, shadowDy: 0, strokeW: 0, align: align, shrinkToFit: true)
        }
        ctx.restoreGState()
    }

    // MARK: - Result Overlay Falling Confetti Ribbons

    private func drawResultConfettiBackdrop(ctx: CGContext) {
        let hasVictoryCrown = (uiState.flags["myCrownBurst0"] == true)
            || (uiState.flags["myCrownBurst1"] == true)
            || (uiState.flags["myCrownBurst2"] == true)
        let titleUpper = (uiState.strings["resultTitle"] ?? "").uppercased()
        let isVictory = hasVictoryCrown || titleUpper.contains("胜") || titleUpper.contains("VICTORY")
        guard isVictory else { return }
        ctx.saveGState()
        ctx.clip(to: bounds)
        let w = bounds.width
        let h = bounds.height
        for (idx, seed) in confettiSeeds.enumerated() {
            let cy = CGFloat((animTime * seed.speed + seed.phase).truncatingRemainder(dividingBy: 1.0)) * (h + 44) - 22
            let cx = CGFloat(seed.xRatio) * w + CGFloat(sin(animTime * 2.5 + seed.phase)) * CGFloat(seed.swayAmp)
            let rw = CGFloat(seed.size * 1.45)
            let flutter = CGFloat(cos(animTime * 4.8 + seed.phase * 1.9 + Double(idx) * 0.4))
            let rh = max(1.3, CGFloat(seed.size * 0.62) * abs(flutter))
            let rot = CGFloat(animTime * 2.9 + seed.phase + sin(animTime * 3.4 + seed.phase) * 0.6)

            ctx.saveGState()
            ctx.translateBy(x: cx, y: cy)
            ctx.rotate(by: rot)
            let ribbonPath = CGMutablePath()
            ribbonPath.move(to: CGPoint(x: -rw * 0.55, y: -rh * 0.5))
            ribbonPath.addQuadCurve(to: CGPoint(x: rw * 0.55, y: -rh * 0.4), control: CGPoint(x: 0, y: -rh * 0.95 * (flutter >= 0 ? 1 : -1)))
            ribbonPath.addLine(to: CGPoint(x: rw * 0.45, y: rh * 0.5))
            ribbonPath.addQuadCurve(to: CGPoint(x: -rw * 0.65, y: rh * 0.4), control: CGPoint(x: 0, y: rh * 0.05 * (flutter >= 0 ? 1 : -1)))
            ribbonPath.closeSubpath()
            ctx.addPath(ribbonPath)
            ctx.setFillColor(color(seed.hex, alpha: 0.92).cgColor)
            ctx.fillPath()
            if abs(flutter) < 0.42 {
                ctx.addPath(ribbonPath)
                ctx.setFillColor(NSColor(white: 1.0, alpha: 0.45).cgColor)
                ctx.fillPath()
            }
            ctx.restoreGState()
        }
        ctx.restoreGState()
    }
}
