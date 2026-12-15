import AppKit
import Foundation

@MainActor
final class MainWindowController: NSWindowController,
    NSWindowDelegate,
    ClientBackendDelegate,
    QuadUICGViewDelegate,
    ArenaSceneViewDelegate
{
    private let backend: ClientBackend
    private let frontendAssets: FrontendAssetCache

    // Views (layered bottom-to-top in root contentView)
    private let arenaView: ArenaSceneView
    private let hudOverlay: ArenaHUDOverlayView
    private let overtimeBorderView: OvertimeBorderView
    private let quadUiView: QuadUICGView
    private let flyingCrownOverlay: FlyingCrownOverlayView
    private let dragGhost: DragGhostCardView
    private let splashOverlay: SplashOverlayView
    private let toastBanner: FloatingBannerView

    // Pointer Preview / Drag State (pure view-layer projection state)
    private var activePreview: DeployPreview?
    private var isDraggingCard: Bool = false

    // 60Hz Frame Loop & Keyboard Monitor
    private var frameTimer: Timer?
    private var lastFrameUptime: TimeInterval = ProcessInfo.processInfo.systemUptime
    private var idleThrottleCounter: Int = 0
    private var isLobby3DShowcaseActive: Bool = false
    private var keyMonitor: Any?

    init(config: LaunchConfig) {
        GameFont.registerFromAssets(publicRoot: config.assetsRoot)
        let backend = ClientBackend(config: config)
        let assetCache = FrontendAssetCache(repository: backend.assets)
        self.backend = backend
        self.frontendAssets = assetCache

        // Default 9:16 Clash Royale portrait window (500x880), clamped proportionally for smaller displays
        let defaultPortraitW: CGFloat = 500.0
        let defaultPortraitH: CGFloat = 880.0
        let minPortraitW: CGFloat = 420.0
        let minPortraitH: CGFloat = 700.0
        var targetH = defaultPortraitH
        var targetW = defaultPortraitW
        if let visible = NSScreen.main?.visibleFrame {
            let maxAvailH = floor(visible.height - 44.0)
            if maxAvailH < targetH {
                targetH = max(minPortraitH, maxAvailH)
                targetW = max(minPortraitW, round(targetH * (defaultPortraitW / defaultPortraitH)))
            }
            let maxAvailW = floor(visible.width - 24.0)
            if maxAvailW < targetW {
                targetW = max(minPortraitW, maxAvailW)
            }
        }
        let initialRect = NSRect(x: 0, y: 0, width: targetW, height: targetH)

        self.arenaView = ArenaSceneView(frame: initialRect, assets: backend.assets)
        self.hudOverlay = ArenaHUDOverlayView(frame: initialRect)
        self.overtimeBorderView = OvertimeBorderView(frame: initialRect)

        let loadedBundle: QuadUiBundle
        do {
            loadedBundle = try QuadUiBundleLoader.load(assetsRoot: config.assetsRoot)
        } catch {
            backend.notifyUIBundleError("\(error)")
            loadedBundle = Self.makeEmergencyEmptyBundle()
        }

        self.quadUiView = QuadUICGView(bundle: loadedBundle, assets: assetCache, frame: initialRect)
        self.flyingCrownOverlay = FlyingCrownOverlayView(frame: initialRect)
        self.dragGhost = DragGhostCardView(frame: .zero)
        self.splashOverlay = SplashOverlayView(frame: initialRect)
        self.toastBanner = FloatingBannerView(bgHex: 0x111827, borderHex: 0x60A5FA, fontSize: 13.0)

        let window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "野狗战争 · Quad Royale"
        window.contentMinSize = NSSize(width: minPortraitW, height: minPortraitH)
        window.appearance = NSAppearance(named: .darkAqua)
        window.center()

        super.init(window: window)
        window.delegate = self

        setupRootHierarchy(in: window)
        bindDelegates()
        arenaView.setLobbyShowcase(true)
        isLobby3DShowcaseActive = true
        installKeyboardShortcuts()
        startFrameLoop()
        backend.start()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private static func makeEmergencyEmptyBundle() -> QuadUiBundle {
        QuadUiBundle(
            version: QuadUIGen.bundleVersion,
            designWidth: QuadUIGen.designWidth,
            designHeight: QuadUIGen.designHeight,
            tokens: QuadUiTokens(
                diamondBg: QuadDiamondBgTokens(
                    tileLight: QuadUIGen.diamondTileLight,
                    tileDark: QuadUIGen.diamondTileDark,
                    topGlow: QuadUIGen.diamondTopGlow,
                    vignette: QuadUIGen.diamondVignette,
                    tileSize: QuadUIGen.diamondTileSize
                ),
                buttons: [:],
                trays: [:],
                navBar: QuadNavBarTokens(
                    top: QuadUIGen.navTop,
                    bot: QuadUIGen.navBot,
                    rim: QuadUIGen.navRim,
                    seam: QuadUIGen.navSeam,
                    activeTop: QuadUIGen.navActiveTop,
                    activeBot: QuadUIGen.navActiveBot,
                    arrow: QuadUIGen.navArrow,
                    height: QuadUIGen.navHeight,
                    activePop: QuadUIGen.navActivePop,
                    activeRatio: QuadUIGen.navActiveRatio
                ),
                rarity: QuadUIGen.rarityColors,
                elixir: QuadElixirTokens(
                    fillTop: QuadUIGen.elixirFillTop,
                    fillMid: QuadUIGen.elixirFillMid,
                    fillBot: QuadUIGen.elixirFillBot,
                    track: QuadUIGen.elixirTrack,
                    goldRim: QuadUIGen.elixirGoldRim
                )
            ),
            screens: [:]
        )
    }

    func shutdown() {
        frameTimer?.invalidate()
        frameTimer = nil
        if let monitor = keyMonitor {
            NSEvent.removeMonitor(monitor)
            keyMonitor = nil
        }
        backend.shutdown()
    }

    func windowWillClose(_ notification: Notification) {
        shutdown()
    }

    // MARK: - View Hierarchy

    private func setupRootHierarchy(in window: NSWindow) {
        let root = NSView(frame: window.contentView?.bounds ?? .zero)
        root.autoresizingMask = [.width, .height]
        window.contentView = root

        func pinFill(_ subview: NSView) {
            subview.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(subview)
            NSLayoutConstraint.activate([
                subview.topAnchor.constraint(equalTo: root.topAnchor),
                subview.bottomAnchor.constraint(equalTo: root.bottomAnchor),
                subview.leadingAnchor.constraint(equalTo: root.leadingAnchor),
                subview.trailingAnchor.constraint(equalTo: root.trailingAnchor)
            ])
        }

        // 1: 3D Metal/SceneKit Arena
        pinFill(arenaView)
        // 2: Projected 2D Entity HP / Cast Rings / Deploy Floats
        pinFill(hudOverlay)
        // 3: Overtime Golden Pulsing Rim
        pinFill(overtimeBorderView)
        // 4: Pure CoreGraphics/CoreText QuadUI V2 Vector UI (all 12 screens)
        pinFill(quadUiView)
        // 5: Flying Crown Trajectory Overlay
        pinFill(flyingCrownOverlay)
        // 6: Hand Drag Ghost Card
        root.addSubview(dragGhost)
        // 7: Fullscreen 2-Stage Opening Splash Ceremony (above all UI, zero skip)
        pinFill(splashOverlay)
        // 8: Pre-Splash / Emergency Fallback Banner
        toastBanner.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(toastBanner)
        NSLayoutConstraint.activate([
            toastBanner.topAnchor.constraint(equalTo: root.topAnchor, constant: 14),
            toastBanner.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            toastBanner.leadingAnchor.constraint(greaterThanOrEqualTo: root.leadingAnchor, constant: 12),
            toastBanner.trailingAnchor.constraint(lessThanOrEqualTo: root.trailingAnchor, constant: -12)
        ])
    }

    private func bindDelegates() {
        backend.delegate = self
        quadUiView.delegate = self
        arenaView.interactionDelegate = self

        arenaView.onTowerDestroyed = { [weak self] towerId, towerOwner, role, screenPt in
            guard let self, (self.backend.inActiveMatch || self.backend.inReplayMode) else { return }
            self.backend.handleTowerDestroyed(towerOwner: towerOwner, role: role)
            let scorerIsMine = (towerOwner != self.backend.currentMySide)
            let startPt = screenPt
                ?? self.arenaView.getTowerScreenPos(towerId: towerId)
                ?? CGPoint(x: self.flyingCrownOverlay.bounds.midX, y: self.flyingCrownOverlay.bounds.midY)
            let endPt = self.quadUiView.rightCrownAnchorInSuperview(isMyCrown: scorerIsMine)
            self.flyingCrownOverlay.launch(from: startPt, to: endPt, isMine: scorerIsMine) {}
        }

        arenaView.onKingTowerWokeUp = { [weak self] _, _ in
            self?.backend.handleKingTowerWokeUp()
        }
    }

    private func installKeyboardShortcuts() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let win = self.window, win.isKeyWindow else {
                return event
            }
            if win.firstResponder is NSTextView {
                return event
            }
            if self.backend.inSplash {
                return nil
            }
            if event.keyCode == 53 { // Escape
                if self.isDraggingCard {
                    self.cancelFrontendDrag()
                }
                if self.backend.handleEscapeKey() {
                    self.activePreview = nil
                    return nil
                }
                return event
            }
            if event.keyCode == 49 && self.backend.handleSpaceKey() {
                return nil
            }
            if let chars = event.charactersIgnoringModifiers?.lowercased() {
                if chars == "m" && !event.modifierFlags.contains(.command) {
                    self.backend.toggleMute()
                    return nil
                }
                switch chars {
                case "1": if self.backend.handleDigitSlotKey(0) { return nil }
                case "2": if self.backend.handleDigitSlotKey(1) { return nil }
                case "3": if self.backend.handleDigitSlotKey(2) { return nil }
                case "4": if self.backend.handleDigitSlotKey(3) { return nil }
                default: break
                }
            }
            return event
        }
    }

    // MARK: - 60Hz Frame Loop (@MainActor)

    private func startFrameLoop() {
        let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.tickFrame()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.frameTimer = timer
    }

    private func tickFrame() {
        let now = ProcessInfo.processInfo.systemUptime
        let dt = min(0.05, max(0.001, now - lastFrameUptime))
        lastFrameUptime = now

        if backend.inSplash {
            return
        }

        backend.stepFrame(dt: dt, now: now)
        quadUiView.tick(now: now)

        let active3D = backend.isLiveOrReplayOrSandbox
        if !active3D && !isLobby3DShowcaseActive {
            idleThrottleCounter += 1
            if idleThrottleCounter % 3 != 0 {
                return
            }
        }

        let frameData = arenaView.stepFrame(
            snapshot: backend.activeSceneSnapshot,
            selectedCard: backend.selectedCardId,
            preview: backend.inActiveMatch ? activePreview : nil,
            dt: dt,
            timeSec: now
        )
        hudOverlay.update(frameData: active3D ? frameData : ArenaOverlayFrameData())
    }

    // MARK: - ClientBackendDelegate

    func backend(
        _ backend: ClientBackend,
        didUpdateUIState state: QuadUiState,
        baseScreen: QuadScreenKey?,
        waiting: Bool,
        modeModal: Bool,
        settingsModal: Bool,
        resultOverlay: Bool,
        toast: Bool,
        stateOnly: Bool
    ) {
        let showcaseAllowed = (state.flags["lobby3dActive"] ?? true)
        let showcaseActive = !resultOverlay && showcaseAllowed && (waiting || baseScreen == .lobbyBattle)
        isLobby3DShowcaseActive = showcaseActive
        arenaView.setLobbyShowcase(showcaseActive)

        if stateOnly {
            quadUiView.updateStateOnly(state)
        } else {
            quadUiView.apply(
                baseScreen: baseScreen,
                state: state,
                waiting: waiting,
                modeModal: modeModal,
                settingsModal: settingsModal,
                resultOverlay: resultOverlay,
                toast: toast
            )
        }
    }

    func backend(_ backend: ClientBackend, didBeginSplashRun runId: Int, isReplay: Bool) {
        let posterImg = frontendAssets.loadingSplashImage()
        splashOverlay.beginStage1Logo(posterImage: posterImg)

        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.arenaView.glbLibrary.preloadAllAsync { [weak self] loaded, total in
                self?.backend.reportSplashAssetProgress(runId: runId, loaded: loaded, total: total)
            }
            self.frontendAssets.preloadCardImages()
            self.backend.reportSplashAssetsReady(runId: runId)
        }
    }

    func backend(_ backend: ClientBackend, didTriggerSplashBark runId: Int) {
        splashOverlay.triggerBarkPunch()
    }

    func backend(_ backend: ClientBackend, didBeginSplashBlackout runId: Int) {
        splashOverlay.beginStage1Blackout()
    }

    func backend(_ backend: ClientBackend, didEnterSplashStage2 runId: Int, fraction: Double) {
        splashOverlay.enterStage2Loading(fraction: fraction)
    }

    func backend(_ backend: ClientBackend, didUpdateSplashFraction runId: Int, fraction: Double) {
        splashOverlay.updateProgress(fraction: fraction)
    }

    func backend(_ backend: ClientBackend, didFinishSplash runId: Int, fadeOut: Bool, stopAudio: Bool) {
        if fadeOut {
            splashOverlay.fadeOutAndHide { [weak self] in
                self?.backend.confirmSplashFadeCompleted(runId: runId)
            }
        } else {
            splashOverlay.resetAnimationsAndHide()
        }
    }

    func backend(_ backend: ClientBackend, didResetArenaForSide side: Side) {
        cancelFrontendDrag()
        arenaView.resetMatchState()
        arenaView.setMySide(side)
    }

    func backend(_ backend: ClientBackend, didApplyGraphicsSettings settings: GraphicsQualitySettings) {
        arenaView.applyGraphicsSettings(settings)
    }

    func backendDidTriggerMatchStartSwoop(_ backend: ClientBackend) {
        arenaView.triggerMatchStartSwoop()
    }

    func backend(_ backend: ClientBackend, didAddDeployRingAt wx: Double, wy: Double, radius: Double, isMine: Bool) {
        arenaView.addOptimisticDeployRing(wx: wx, wy: wy, radius: radius, isMine: isMine)
    }

    func backend(_ backend: ClientBackend, didTriggerDeployFloatAt wx: Double, wy: Double, cardName: String, cost: Int) {
        arenaView.triggerDeployFloat(wx: wx, wy: wy, cardName: cardName, cost: cost)
    }

    func backend(_ backend: ClientBackend, didTriggerCameraShake intensity: Double, duration: Double) {
        arenaView.triggerShake(intensity: intensity, duration: duration)
    }

    func backend(_ backend: ClientBackend, didSetOvertimeActive active: Bool) {
        overtimeBorderView.setActive(active)
    }

    func backendDidClearFlyingCrowns(_ backend: ClientBackend) {
        flyingCrownOverlay.clearAll()
    }

    func backend(_ backend: ClientBackend, didSetPreviewOrbit enabled: Bool) {
        arenaView.setPreviewOrbit(enabled)
    }

    func backend(_ backend: ClientBackend, didRequestFocusInput fieldKey: String) {
        quadUiView.focusTextInput(fieldKey: fieldKey)
    }

    func backendDidBlurInput(_ backend: ClientBackend) {
        quadUiView.blurTextInput()
    }

    func backend(_ backend: ClientBackend, didRequestCopyText text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    func backend(_ backend: ClientBackend, didShowFallbackToast text: String, accentHex: UInt32, duration: TimeInterval) {
        toastBanner.show(text: text, accentHex: accentHex, autoHideAfter: duration)
    }

    // MARK: - QuadUICGViewDelegate

    func quadUIView(_ view: QuadUICGView, didTriggerAction action: QuadActionId, param: String?, index: Int?) {
        backend.dispatchAction(action, param: param, index: index)
    }

    func quadUIView(_ view: QuadUICGView, didChangeInput fieldKey: String, value: String) {
        backend.updateInputText(fieldKey: fieldKey, value: value)
    }

    func quadUIView(_ view: QuadUICGView, didSubmitInput fieldKey: String, value: String) {
        backend.submitInput(fieldKey: fieldKey, value: value)
    }

    func quadUIViewDidEndInputFocus(_ view: QuadUICGView) {
        backend.endInputFocus()
    }

    func quadUIView(_ view: QuadUICGView, didDragHandSlot slot: Int, windowPoint: NSPoint) {
        guard let cardId = backend.handCardId(at: slot) else { return }
        isDraggingCard = true
        backend.setDraggingSlot(slot)
        if let root = window?.contentView {
            let rootPt = root.convert(windowPoint, from: nil)
            dragGhost.show(cardId: cardId, image: frontendAssets.cardImage(for: cardId), at: rootPt)
        }
        let arenaPt = arenaView.convert(windowPoint, from: nil)
        let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
        activePreview = DeployPreview(cardId: cardId, worldX: wx, worldY: wy)
    }

    func quadUIView(_ view: QuadUICGView, didReleaseHandSlot slot: Int, windowPoint: NSPoint, didDrag: Bool) {
        dragGhost.hide()
        let wasDragging = isDraggingCard || didDrag
        isDraggingCard = false

        guard backend.inActiveMatch, backend.handCardId(at: slot) != nil else {
            activePreview = nil
            return
        }

        if wasDragging {
            let localPt = quadUiView.convert(windowPoint, from: nil)
            if localPt.y >= quadUiView.bounds.height - 158.0 {
                activePreview = nil
                backend.cancelCardInteraction()
                return
            }
            let arenaPt = arenaView.convert(windowPoint, from: nil)
            let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
            activePreview = nil
            backend.attemptPlayCard(slot: slot, wx: wx, wy: wy)
        } else {
            backend.toggleSlotSelection(slot)
        }
    }

    // MARK: - ArenaSceneViewDelegate

    func arenaSceneView(_ view: ArenaSceneView, didHoverWorld wx: Double, wy: Double) {
        guard !isDraggingCard, let cardId = backend.selectedCardId else {
            if !isDraggingCard {
                activePreview = nil
            }
            return
        }
        activePreview = DeployPreview(cardId: cardId, worldX: wx, worldY: wy)
    }

    func arenaSceneViewDidExitHover(_ view: ArenaSceneView) {
        if !isDraggingCard {
            activePreview = nil
        }
    }

    func arenaSceneView(_ view: ArenaSceneView, didClickWorld wx: Double, wy: Double) {
        guard backend.inActiveMatch, let slot = backend.selectedSlot else { return }
        activePreview = nil
        backend.attemptPlayCard(slot: slot, wx: wx, wy: wy)
    }

    func arenaSceneViewDidRightClick(_ view: ArenaSceneView) {
        cancelFrontendDrag()
        backend.cancelCardInteraction()
    }

    private func cancelFrontendDrag() {
        isDraggingCard = false
        activePreview = nil
        dragGhost.hide()
    }
}
