import AppKit
import Foundation

@MainActor
final class MainWindowController: NSWindowController,
    NSWindowDelegate,
    NetworkClientDelegate,
    QuadUICGViewDelegate,
    ArenaSceneViewDelegate
{
    @MainActor
    private final class SplashProgressState {
        var glbLoaded: Int = 0
        var glbTotal: Int = GameConstants.allModelIds.count
        var assetsReady: Bool = false
        var stage2Shown: Bool = false
        var minDurationDone: Bool = false
        var finishing: Bool = false
    }

    private let config: LaunchConfig
    private let assets: AssetRepository
    private let audio: AudioEngine
    private let network: NetworkClient

    // Core 3D & Overlay Views (layered bottom-to-top in root contentView)
    private let arenaView: ArenaSceneView
    private let hudOverlay: ArenaHUDOverlayView
    private let overtimeBorderView: OvertimeBorderView
    private let quadUiView: QuadUICGView
    private let flyingCrownOverlay: FlyingCrownOverlayView
    private let dragGhost: DragGhostCardView
    private let splashOverlay: SplashOverlayView
    private let toastBanner: FloatingBannerView // Only displayed during splash ceremony or fatal missing-bundle error

    // Persisted & Lobby Settings
    private var deck: [CardId]
    private var infiniteElixirEnabled: Bool
    private var botDifficulty: BotDifficulty
    private var graphicsSettings: GraphicsQualitySettings
    private var trayTheme: BattleTrayTheme
    private var playerRecord: PlayerRecord

    // Match / Mode State
    private var lastRequestedMode: String = "bot" // "bot", "quick", "room"
    private var currentMatchMode: MatchMode = .bot
    private var currentOpponentTitle: String = "AI 指挥官 · 普通"
    private var currentMySide: Side = 0
    private var fightBannerSeq: Int = 0
    private var matchEndSeq: Int = 0
    private var inSplash: Bool = false
    private var splashRunId: Int = 0
    private var activeSplashState: SplashProgressState?
    private var inActiveMatch: Bool = false
    private var inReplayMode: Bool = false
    private var currentReplayState: ReplayStateMessage?
    private var activeReplayId: String?
    private var inWaitingModal: Bool = false
    private var inSandboxPreview: Bool = false
    private var awaitingResumedSync: Bool = false

    private var snapshot: GameStateSnapshot?
    private var showcaseSnapshot: GameStateSnapshot
    private var selectedSlot: Int?
    private var activePreview: DeployPreview?
    private var isDraggingCard: Bool = false
    private var lastCountdownSecond: Int?
    private var lastCountdownPhase: MatchPhase?

    // QuadUI Driven Screen & Transient States
    private var quadBundleErrorMessage: String?
    private var quadActiveTab: String = "battle"
    private var quadModeModalOpen: Bool = false
    private var quadSettingsModalOpen: Bool = false
    private var quadResultModalOpen: Bool = false
    private var quadWaitingCode: String = ""
    private var quadWaitingSub: String = "正在校园对局池中寻找势均力敌的对手"
    private var quadSelectedEncyCard: CardId = GameConstants.allCardIds.first ?? .wildDog
    private var quadRoomCodeInput: String = ""
    private var quadServerInput: String
    private var quadFocusedInputKey: String?
    private var quadCachedReplays: [ReplaySummary] = []

    private var quadToastText: String = ""
    private var quadToastExpiry: TimeInterval = 0
    private var quadCenterTitle: String = ""
    private var quadCenterColor: String = "#FFFFFF"
    private var quadCenterSub: String = ""
    private var quadCenterExpiry: TimeInterval = 0
    private var quadMidfieldCrownCount: Int = 0
    private var quadMidfieldCrownName: String = ""
    private var quadMidfieldCrownExpiry: TimeInterval = 0

    private var quadResultTitle: String = ""
    private var quadResultTitleColor: String = "#FACC15"
    private var quadResultSub: String = ""
    private var quadResultEnemyName: String = ""
    private var quadResultEnemySub: String = ""
    private var quadResultMySub: String = ""
    private var quadResultDeltaText: String = ""
    private var quadResultEnemyCrowns: Int = 0
    private var quadResultMyCrowns: Int = 0
    private var quadOpponentDisconnectedRem: Double?

    private var quadLastElixirFull: Bool = false
    private var quadHandLastIds: [CardId?] = [nil, nil, nil, nil]
    private var quadHandLastAffordable: [Bool] = [false, false, false, false]
    private var quadHandCycleAnim: [Double] = [0, 0, 0, 0]
    private var quadHandFlashAnim: [Double] = [0, 0, 0, 0]
    private var quadHandDealAnim: [Double] = [0, 0, 0, 0]
    private let encyclopediaAll14: [EncyclopediaEntry] = EncyclopediaEntry.buildAll14()

    // Audio Combat Tracking
    private struct TrackedTowerShot {
        let role: TowerRole
        let owner: Side
        var lastProgress: Double
        var targetX: Double
    }
    private var seenAudioVfxIds: Set<String> = []
    private var seenAudioVfxOrder: [String] = []
    private var prevTowerAttackAnim: [String: Double] = [:]
    private var trackedTowerShots: [String: TrackedTowerShot] = [:]
    private var announcedDouble: Bool = false
    private var announcedThirty: Bool = false
    private var announcedEndingSoonRegular: Bool = false
    private var announcedEndingSoonOvertime: Bool = false
    private var announcedOvertime: Bool = false

    // Frame Loop & Key Monitor
    private var frameTimer: Timer?
    private var lastFrameUptime: TimeInterval = ProcessInfo.processInfo.systemUptime
    private var idleThrottleCounter: Int = 0
    private var keyMonitor: Any?

    init(config: LaunchConfig) {
        GameFont.registerFromAssets(publicRoot: config.assetsRoot)
        let assetRepo = AssetRepository(publicRoot: config.assetsRoot)
        let savedMuted = ClientStorage.loadMuted()
        let initialDeck = ClientStorage.loadDeck()
        let initialInfinite = ClientStorage.loadInfiniteElixir()
        let initialDifficulty = ClientStorage.loadBotDifficulty()
        let initialGraphics = ClientStorage.loadGraphicsSettings()
        let initialTrayTheme = ClientStorage.loadTrayTheme()
        let initialRecord = ClientStorage.loadPlayerRecord()
        let sessionId = ClientStorage.loadOrCreateSessionId()
        let resumeToken = ClientStorage.loadResumeToken()

        self.config = config
        self.assets = assetRepo
        self.audio = AudioEngine(assets: assetRepo, muted: savedMuted)
        self.deck = initialDeck
        self.infiniteElixirEnabled = initialInfinite
        self.botDifficulty = initialDifficulty
        self.graphicsSettings = initialGraphics
        self.trayTheme = initialTrayTheme
        self.playerRecord = initialRecord
        self.quadServerInput = config.serverAddress
        self.network = NetworkClient(
            serverAddress: config.serverAddress,
            sessionId: sessionId,
            resumeToken: resumeToken
        )
        self.showcaseSnapshot = GameConstants.makeLobbyShowcaseSnapshot()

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

        self.arenaView = ArenaSceneView(frame: initialRect, assets: assetRepo)
        self.hudOverlay = ArenaHUDOverlayView(frame: initialRect)
        self.overtimeBorderView = OvertimeBorderView(frame: initialRect)

        let loadedBundle: QuadUiBundle
        do {
            loadedBundle = try QuadUiBundleLoader.load(assetsRoot: config.assetsRoot)
        } catch {
            self.quadBundleErrorMessage = "\(error)"
            loadedBundle = Self.makeEmergencyEmptyBundle()
        }
        self.quadUiView = QuadUICGView(bundle: loadedBundle, assets: assetRepo, frame: initialRect)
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
        applyGraphicsSettings(initialGraphics)
        syncQuadUI()
        installKeyboardShortcuts()
        startFrameLoop()

        if let err = quadBundleErrorMessage {
            toastBanner.show(text: "UI 描述包加载异常：\(err)", accentHex: 0xEF4444, autoHideAfter: 6.0)
        } else if assetRepo.publicRoot == nil {
            toastBanner.show(text: "未找到 public/ 资产目录，已自动启用程序化 3D 模型与合成音效回退", accentHex: 0xF59E0B, autoHideAfter: 4.5)
        }

        startSplashSequence(isReplay: false)
        network.connect(to: config.serverAddress)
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
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
        splashRunId += 1
        fightBannerSeq += 1
        matchEndSeq += 1
        inSplash = false
        activeSplashState = nil
        audio.shutdown()
        network.disconnect()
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
        // 2: 2D Projected Entity HP / Cast Rings / Deploy Floats
        pinFill(hudOverlay)
        // 3: Overtime Pulsing Golden Rim
        pinFill(overtimeBorderView)
        // 4: Pure CoreGraphics/CoreText QuadUI Vector Renderer (all 12 UI screens)
        pinFill(quadUiView)
        // 5: Flying Crown Trajectory Overlay
        pinFill(flyingCrownOverlay)
        // 6: Drag Ghost Card
        root.addSubview(dragGhost)
        // 7: Fullscreen 2-Stage Opening Splash Ceremony (above all UI, zero skip)
        pinFill(splashOverlay)
        // 8: Pre-splash / Emergency Fallback Toast Banner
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
        network.delegate = self
        quadUiView.delegate = self
        arenaView.interactionDelegate = self

        arenaView.onTowerDestroyed = { [weak self] towerId, towerOwner, role, screenPt in
            guard let self, (self.inActiveMatch || self.inReplayMode) else { return }
            self.audio.playTowerCollapse(isKing: role == .king)
            let scorerIsMine = (towerOwner != self.currentMySide)
            let startPt = screenPt
                ?? self.arenaView.getTowerScreenPos(towerId: towerId)
                ?? CGPoint(x: self.flyingCrownOverlay.bounds.midX, y: self.flyingCrownOverlay.bounds.midY)
            let endPt = self.quadUiView.rightCrownAnchorInSuperview(isMyCrown: scorerIsMine)
            self.flyingCrownOverlay.launch(from: startPt, to: endPt, isMine: scorerIsMine) {}

            let scorerSide = scorerIsMine ? self.currentMySide : (self.currentMySide == 0 ? 1 : 0)
            let snapCrowns = (self.snapshot.flatMap { scorerSide < $0.crowns.count ? $0.crowns[scorerSide] : nil }) ?? 1
            let earned = (role == .king) ? 3 : max(1, min(3, snapCrowns))
            self.quadMidfieldCrownCount = earned
            self.quadMidfieldCrownName = scorerIsMine ? "我方 · 校园指挥官" : self.currentOpponentTitle
            self.quadMidfieldCrownExpiry = ProcessInfo.processInfo.systemUptime + 2.4
            self.syncQuadUI()
        }

        arenaView.onKingTowerWokeUp = { [weak self] _, _ in
            guard let self, (self.inActiveMatch || self.inReplayMode) else { return }
            self.audio.playKingWake()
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
            if self.inSplash {
                return nil
            }

            if event.keyCode == 53 { // Escape
                if self.quadSettingsModalOpen {
                    self.quadSettingsModalOpen = false
                    self.quadFocusedInputKey = nil
                    self.quadUiView.blurTextInput()
                    self.syncQuadUI()
                    return nil
                }
                if self.quadModeModalOpen {
                    self.quadModeModalOpen = false
                    self.quadFocusedInputKey = nil
                    self.quadUiView.blurTextInput()
                    self.syncQuadUI()
                    return nil
                }
                if self.inReplayMode {
                    self.exitReplayToLobby(sendStop: true)
                    return nil
                }
                if self.inSandboxPreview {
                    self.setSandboxPreview(false)
                    return nil
                }
                if self.selectedSlot != nil || self.isDraggingCard {
                    self.cancelCardInteraction()
                    return nil
                }
                return event
            }

            if event.keyCode == 49 && self.inReplayMode { // Space toggles replay pause
                self.replayTogglePause()
                return nil
            }

            if let chars = event.charactersIgnoringModifiers?.lowercased() {
                if chars == "m" && !event.modifierFlags.contains(.command) {
                    self.toggleMuteAll()
                    return nil
                }
                if self.inActiveMatch && !self.inReplayMode && !self.quadResultModalOpen {
                    switch chars {
                    case "1": self.toggleSlotSelection(0); return nil
                    case "2": self.toggleSlotSelection(1); return nil
                    case "3": self.toggleSlotSelection(2); return nil
                    case "4": self.toggleSlotSelection(3); return nil
                    default: break
                    }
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

        if inSplash {
            return
        }

        // Expire transient QuadUI banners & hand animations cleanly at 60Hz
        var uiNeedsSync = false
        if !quadToastText.isEmpty && now >= quadToastExpiry {
            quadToastText = ""
            uiNeedsSync = true
        }
        if !quadCenterTitle.isEmpty && now >= quadCenterExpiry {
            quadCenterTitle = ""
            quadCenterSub = ""
            uiNeedsSync = true
        }
        if quadMidfieldCrownCount > 0 && now >= quadMidfieldCrownExpiry {
            quadMidfieldCrownCount = 0
            uiNeedsSync = true
        }
        if let disc = quadOpponentDisconnectedRem {
            let nextDisc = disc - dt
            quadOpponentDisconnectedRem = nextDisc > 0 ? nextDisc : nil
            if Int(ceil(disc)) != Int(ceil(max(0, nextDisc))) {
                uiNeedsSync = true
            }
        }

        for idx in 0..<4 {
            if quadHandCycleAnim[idx] > 0 {
                quadHandCycleAnim[idx] = max(0, quadHandCycleAnim[idx] - dt * 4.2)
                uiNeedsSync = true
            }
            if quadHandFlashAnim[idx] > 0 {
                quadHandFlashAnim[idx] = max(0, quadHandFlashAnim[idx] - dt * 3.5)
                uiNeedsSync = true
            }
            if quadHandDealAnim[idx] > 0 {
                quadHandDealAnim[idx] = max(0, quadHandDealAnim[idx] - dt * 2.5)
                uiNeedsSync = true
            }
        }

        if uiNeedsSync {
            quadUiView.updateStateOnly(buildQuadUiState())
        }
        quadUiView.tick(now: now)

        let liveOrReplay = inActiveMatch || inReplayMode
        if !liveOrReplay && !inSandboxPreview {
            idleThrottleCounter += 1
            if idleThrottleCounter % 3 != 0 {
                return
            }
        }

        let activeSnap: GameStateSnapshot? = liveOrReplay ? snapshot : showcaseSnapshot
        let selectedCardId: CardId?
        if inActiveMatch, let slot = selectedSlot, let snap = snapshot, slot >= 0, slot < snap.hand.count {
            selectedCardId = snap.hand[slot]
        } else {
            selectedCardId = nil
        }

        let frameData = arenaView.stepFrame(
            snapshot: activeSnap,
            selectedCard: inActiveMatch ? selectedCardId : nil,
            preview: inActiveMatch ? activePreview : nil,
            dt: dt,
            timeSec: now
        )
        hudOverlay.update(frameData: liveOrReplay ? frameData : ArenaOverlayFrameData())
    }

    // MARK: - NetworkClientDelegate

    func networkClient(_ client: NetworkClient, didChangeConnection connected: Bool, reconnecting: Bool) {
        if connected {
            refreshReplays(showLoading: false)
        } else {
            if inReplayMode {
                exitReplayToLobby(sendStop: false)
                showToast("网络连接断开，已退出战报回放")
            }
            if inWaitingModal {
                inWaitingModal = false
                showToast("网络连接断开，已退出等待")
            }
        }
        syncQuadUI()
    }

    func networkClient(_ client: NetworkClient, didUpdateServerInfo info: ServerInfoResponse?) {
        syncQuadUI()
    }

    func networkClient(_ client: NetworkClient, didEncounterError text: String) {
        showToast(text)
    }

    func networkClient(_ client: NetworkClient, didReceive message: ServerMessage) {
        switch message {
        case .sessionReady(_, let resumed, _):
            if !resumed && inActiveMatch {
                inActiveMatch = false
                showToast("对局已结束，已返回大厅")
                returnToLobby(sendLeave: false)
            } else if !resumed && inWaitingModal {
                inWaitingModal = false
                showToast("连接已刷新，请重新发起匹配")
                syncQuadUI()
            }

        case .opponentStatus(let connected, let graceSeconds):
            if !connected {
                let sec = max(1, graceSeconds ?? 18.0)
                quadOpponentDisconnectedRem = sec
                showCenterBanner(title: "对手网络波动", subtitle: "等待重连（\(Int(sec.rounded()))秒）", colorHex: "#F59E0B", duration: 3.0)
            } else {
                quadOpponentDisconnectedRem = nil
                showToast("对手已重新连接")
                syncQuadUI()
            }

        case .roomCreated(let roomCode):
            quadWaitingCode = roomCode
            syncQuadUI()

        case .matchWaiting(let mode, let roomCode):
            matchEndSeq += 1
            inWaitingModal = true
            quadModeModalOpen = false
            quadResultModalOpen = false
            setSandboxPreview(false)
            quadWaitingCode = roomCode ?? ""
            if mode == .room {
                quadWaitingSub = "将 4 位房间码分享给校园好友加入"
            } else {
                let hint = network.latestServerInfo?.lanUrls?.first
                quadWaitingSub = hint.map { "联机地址：\($0)" } ?? "正在校园对局池中寻找势均力敌的对手"
            }
            syncQuadUI()

        case .matchStarted(let mySide, let mode, _, let resumed):
            if inSplash {
                finishSplashImmediately(stopAudio: true)
            }
            inWaitingModal = false
            quadModeModalOpen = false
            quadSettingsModalOpen = false
            quadResultModalOpen = false
            inReplayMode = false
            currentReplayState = nil
            activeReplayId = nil
            inActiveMatch = true
            currentMatchMode = mode
            currentMySide = mySide
            snapshot = nil
            quadOpponentDisconnectedRem = nil
            quadMidfieldCrownCount = 0
            setSandboxPreview(false)
            cancelCardInteraction()

            arenaView.resetMatchState()
            arenaView.setMySide(mySide)
            fightBannerSeq += 1
            matchEndSeq += 1
            overtimeBorderView.setActive(false)
            flyingCrownOverlay.clearAll()
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            quadHandLastIds = [nil, nil, nil, nil]
            quadHandLastAffordable = [false, false, false, false]
            quadHandCycleAnim = [0, 0, 0, 0]
            quadHandFlashAnim = [0, 0, 0, 0]
            quadLastElixirFull = false

            let opponentTitle: String
            if mode == .bot {
                opponentTitle = "AI 指挥官 · \(botDifficulty.displayName)"
            } else if lastRequestedMode == "room" {
                opponentTitle = "好友对决 · 私人房"
            } else {
                opponentTitle = "对手 · 联机匹配"
            }
            currentOpponentTitle = opponentTitle
            resetCombatAudioState()

            if resumed == true {
                awaitingResumedSync = true
                showToast("已恢复对局连接")
                audio.playBgm(.battle, restart: false)
                syncQuadUI()
            } else {
                awaitingResumedSync = false
                announcedDouble = false
                announcedThirty = false
                announcedEndingSoonRegular = false
                announcedEndingSoonOvertime = false
                announcedOvertime = false
                quadHandDealAnim = [0.24, 0.36, 0.48, 0.60]
                arenaView.triggerMatchStartSwoop()
                audio.playMatchStartHorn()

                let sub = (mode == .bot && infiniteElixirEnabled)
                    ? "一阶 · 摩登都市校园 · 无限圣水 ∞"
                    : "一阶竞技场 · 摩登都市校园"
                showCenterBanner(title: "1 阶竞技场", subtitle: sub, colorHex: "#FFE24D", duration: 0.44)

                let fSeq = fightBannerSeq
                Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 420_000_000)
                    guard let self, self.fightBannerSeq == fSeq, self.inActiveMatch else { return }
                    self.showCenterBanner(title: "VS \(opponentTitle)", subtitle: "1v1 校园竞技", colorHex: "#FFFFFF", duration: 0.46)
                    try? await Task.sleep(nanoseconds: 440_000_000)
                    guard self.fightBannerSeq == fSeq, self.inActiveMatch else { return }
                    self.showCenterBanner(title: "开战!", subtitle: "", colorHex: "#4ADE80", duration: 0.65)
                }
                audio.playBgm(.battle, restart: true)
            }

        case .stateSnapshot(let wireSnapshot):
            guard inActiveMatch || inReplayMode else { return }
            let hydrated = SnapshotCodec.hydrateSnapshot(wireSnapshot, previous: snapshot)
            applyAuthoritativeSnapshot(hydrated)

        case .stateDelta(let delta):
            guard (inActiveMatch || inReplayMode), let prev = snapshot, delta.baseTick == prev.tick else {
                return
            }
            let merged = SnapshotCodec.applyStateDelta(prev: prev, delta: delta)
            applyAuthoritativeSnapshot(merged)

        case .replayState(let state):
            handleReplayState(state)

        case .playRejected(let reason):
            showToast(reason)

        case .matchEnded(let winner, let crowns, let reason):
            inActiveMatch = false
            cancelCardInteraction()
            overtimeBorderView.setActive(false)
            quadOpponentDisconnectedRem = nil
            lastCountdownSecond = nil
            lastCountdownPhase = nil

            let mySide = snapshot?.mySide ?? currentMySide
            let enemySide = (mySide == 0) ? 1 : 0
            let myCrowns = mySide < crowns.count ? crowns[mySide] : 0
            let enemyCrowns = enemySide < crowns.count ? crowns[enemySide] : 0
            let isDraw: Bool
            let didWin: Bool
            switch winner {
            case .draw:
                isDraw = true
                didWin = false
            case .side(let wSide):
                isDraw = false
                didWin = (wSide == mySide)
            }
            let prevTrophies = playerRecord.trophies
            playerRecord.recordMatch(won: didWin, draw: isDraw, myCrowns: myCrowns)
            let trophyDelta = playerRecord.trophies - prevTrophies
            ClientStorage.savePlayerRecord(playerRecord)

            quadSettingsModalOpen = false
            quadModeModalOpen = false
            fightBannerSeq += 1
            matchEndSeq += 1
            let endSeq = matchEndSeq
            let opponentNameSnapshot = currentOpponentTitle
            snapshot = nil

            quadResultTitle = isDraw ? "平局" : (didWin ? "胜利!" : "惜败")
            quadResultTitleColor = isDraw ? "#93C5FD" : (didWin ? "#FFE24D" : "#FB7185")
            quadResultSub = reason.isEmpty ? "对局已结算" : reason
            quadResultEnemyName = opponentNameSnapshot
            quadResultEnemySub = "\(enemyCrowns) 皇冠"
            quadResultMySub = "\(myCrowns) 皇冠"
            quadResultDeltaText = trophyDelta >= 0 ? "+\(trophyDelta)" : "\(trophyDelta)"
            quadResultEnemyCrowns = enemyCrowns
            quadResultMyCrowns = myCrowns

            showCenterBanner(title: "比赛结束!", subtitle: "", colorHex: "#FACC15", duration: 0.72)
            audio.playEnd(win: didWin)

            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 650_000_000)
                guard let self,
                      self.matchEndSeq == endSeq,
                      !self.inActiveMatch,
                      !self.inWaitingModal,
                      !self.inReplayMode else { return }
                self.quadCenterTitle = ""
                self.quadCenterSub = ""
                self.quadResultModalOpen = true
                self.syncQuadUI()

                for idx in 0..<max(0, min(3, myCrowns)) {
                    self.audio.playCrownStamp(index: idx)
                    if idx < 2 {
                        try? await Task.sleep(nanoseconds: 140_000_000)
                    }
                    guard self.matchEndSeq == endSeq, self.quadResultModalOpen else { return }
                }
            }

        case .error(let msg):
            showToast(msg)
        }
    }

    private func applyAuthoritativeSnapshot(_ snap: GameStateSnapshot) {
        snapshot = snap
        currentMySide = snap.mySide
        if awaitingResumedSync {
            awaitingResumedSync = false
            announcedDouble = snap.doubleElixir
            announcedThirty = (snap.phase != .playing || snap.timeRemaining <= 30.0)
            announcedEndingSoonRegular = (snap.phase != .playing || snap.timeRemaining <= 12.0)
            announcedEndingSoonOvertime = (snap.phase == .overtime && snap.timeRemaining <= 12.0)
            announcedOvertime = (snap.phase == .overtime)
            if snap.phase == .overtime || snap.doubleElixir {
                audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
            }
        }
        processCombatAudio(snap: snap)
        updateBattleHUD(snap: snap)
    }

    // MARK: - QuadUICGViewDelegate

    func quadUIView(_ view: QuadUICGView, didTriggerAction action: QuadActionId, param: String?, index: Int?) {
        switch action {
        case .none:
            break

        case .switchTab:
            let nextTab = param ?? "battle"
            quadActiveTab = nextTab
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            if nextTab == "replays" {
                refreshReplays(showLoading: false)
            }
            syncQuadUI()

        case .openModeModal:
            quadModeModalOpen = true
            syncQuadUI()

        case .closeModeModal:
            quadModeModalOpen = false
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            syncQuadUI()

        case .startBot:
            quadModeModalOpen = false
            startBotMatch()

        case .quickMatch:
            quadModeModalOpen = false
            startQuickMatch()

        case .cycleBotDifficulty:
            let next: BotDifficulty
            switch botDifficulty {
            case .easy: next = .normal
            case .normal: next = .hard
            case .hard: next = .easy
            }
            botDifficulty = next
            ClientStorage.saveBotDifficulty(next)
            showToast("人机难度已切换为：\(next.displayName)")
            syncQuadUI()

        case .setBotDifficulty:
            if let p = param, let d = BotDifficulty(rawValue: p) {
                botDifficulty = d
                ClientStorage.saveBotDifficulty(d)
                showToast("人机难度已切换为：\(d.displayName)")
                syncQuadUI()
            }

        case .createRoom:
            quadModeModalOpen = false
            startCreateRoom()

        case .joinRoom:
            let code = quadRoomCodeInput.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            guard code.count == 4 else {
                showToast("请输入 4 位好友房号")
                return
            }
            quadModeModalOpen = false
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            startJoinRoom(code: code)

        case .focusRoomCode:
            quadFocusedInputKey = "room_code"
            syncQuadUI()
            quadUiView.focusTextInput(fieldKey: "room_code")

        case .focusServer:
            quadFocusedInputKey = "server_addr"
            syncQuadUI()
            quadUiView.focusTextInput(fieldKey: "server_addr")

        case .applyServer:
            let addr = quadServerInput.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !addr.isEmpty else {
                showToast("请输入服务器地址，例如 127.0.0.1:3000")
                return
            }
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            ClientStorage.saveServerAddress(addr)
            network.connect(to: addr)
            showToast("正在连接 \(addr)…")
            syncQuadUI()

        case .toggleInfiniteLobby:
            infiniteElixirEnabled.toggle()
            ClientStorage.saveInfiniteElixir(infiniteElixirEnabled)
            showToast(infiniteElixirEnabled ? "人机无限圣水已开启" : "人机无限圣水已关闭")
            syncQuadUI()

        case .toggleDeckCard:
            guard let raw = param, let cid = CardId(rawValue: raw) else { return }
            if let existingIdx = deck.firstIndex(of: cid) {
                guard deck.count > 1 else {
                    showToast("卡组至少保留 1 张卡牌")
                    return
                }
                deck.remove(at: existingIdx)
            } else {
                guard deck.count < 8 else {
                    showToast("卡组已满 8 张，请先点击上方卡位移除一张")
                    return
                }
                deck.append(cid)
            }
            ClientStorage.saveDeck(deck)
            syncQuadUI()

        case .resetDeck:
            deck = GameConstants.defaultDeck
            ClientStorage.saveDeck(deck)
            showToast("已恢复默认 8 张校园卡组")
            syncQuadUI()

        case .selectEncyCard:
            if let raw = param, let cid = CardId(rawValue: raw) {
                quadSelectedEncyCard = cid
                syncQuadUI()
            }

        case .refreshReplays:
            refreshReplays(showLoading: true)

        case .watchReplay:
            guard let rid = param, let summary = quadCachedReplays.first(where: { $0.id == rid }) else {
                showToast("请先刷新战报列表")
                return
            }
            guard ensureConnected() else { return }
            _ = network.send(.startReplay(replayId: summary.id, viewSide: 0))

        case .replaySplash:
            quadSettingsModalOpen = false
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            startSplashSequence(isReplay: true)
            syncQuadUI()

        case .openSettings:
            quadSettingsModalOpen = true
            syncQuadUI()

        case .closeSettings:
            quadSettingsModalOpen = false
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            syncQuadUI()

        case .setGfxPreset:
            if let p = param, let preset = QualityPreset(rawValue: p) {
                let next = GraphicsQualitySettings.forPreset(preset)
                graphicsSettings = next
                applyGraphicsSettings(next)
                showToast("画质已切换：\(next.preset.displayName)")
                syncQuadUI()
            }

        case .setGfxShadow:
            if let p = param, let sq = ShadowQuality(rawValue: p) {
                graphicsSettings.shadowQuality = sq
                graphicsSettings.preset = .custom
                applyGraphicsSettings(graphicsSettings)
                showToast("阴影画质：\(sq.displayName)")
                syncQuadUI()
            }

        case .setGfxScale:
            let scale: Double
            switch param {
            case "low": scale = 1.0
            case "med": scale = 1.5
            default: scale = 2.0
            }
            graphicsSettings.renderScale = scale
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast("渲染分辨率倍率：\(String(format: "%.1fx", scale))")
            syncQuadUI()

        case .toggleGfxMsaa:
            graphicsSettings.antialias.toggle()
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast(graphicsSettings.antialias ? "抗锯齿 MSAA 已开启" : "抗锯齿 MSAA 已关闭")
            syncQuadUI()

        case .toggleGfxParticles:
            graphicsSettings.particleDensity = (graphicsSettings.particleDensity == .full) ? .reduced : .full
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast("粒子特效：\(graphicsSettings.particleDensity.displayName)")
            syncQuadUI()

        case .toggleGfxBlur:
            graphicsSettings.glassBlur.toggle()
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast(graphicsSettings.glassBlur ? "磨砂玻璃已开启" : "磨砂玻璃已关闭")
            syncQuadUI()

        case .setTrayTheme:
            if let p = param, let theme = BattleTrayTheme(rawValue: p) {
                trayTheme = theme
                ClientStorage.saveTrayTheme(theme)
                showToast("底栏托盘已切换：\(theme.displayName)")
                syncQuadUI()
            }

        case .preview3d:
            quadSettingsModalOpen = false
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            setSandboxPreview(!inSandboxPreview)

        case .copyLanUrl:
            let addr = network.latestServerInfo?.lanUrls?.first ?? "ws://\(network.serverAddress)"
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(addr, forType: .string)
            showToast("已复制联机地址：\(addr)")

        case .previewFire:
            arenaView.addOptimisticDeployRing(wx: 9.0, wy: 15.0, radius: 2.8, isMine: true)
            arenaView.triggerDeployFloat(wx: 9.0, wy: 15.0, cardName: "试火冲击波", cost: 4)
            arenaView.triggerShake(intensity: 0.28, duration: 0.24)
            audio.playDeploy(cardId: .empPulse)
            audio.playEmpBlast()

        case .previewReset:
            arenaView.setPreviewOrbit(true)
            showToast("视角已重置")

        case .previewBack:
            setSandboxPreview(false)

        case .cancelWaiting:
            _ = network.send(.cancelMatch)
            inWaitingModal = false
            syncQuadUI()

        case .toggleMute:
            toggleMuteAll()

        case .toggleInfiniteBattle:
            guard inActiveMatch, currentMatchMode == .bot else { return }
            let nextState = !(snapshot?.infiniteElixir ?? infiniteElixirEnabled)
            infiniteElixirEnabled = nextState
            ClientStorage.saveInfiniteElixir(nextState)
            _ = network.send(.setInfiniteElixir(enabled: nextState))
            showToast(nextState ? "人机无限圣水 ∞ 已开启" : "人机无限圣水已关闭")
            syncQuadUI()

        case .leaveMatch:
            if inReplayMode {
                exitReplayToLobby(sendStop: true)
            } else {
                returnToLobby(sendLeave: true)
            }

        case .handSlotDown:
            if let idx = index {
                toggleSlotSelection(idx)
            }

        case .replayTogglePause:
            replayTogglePause()

        case .replaySetSpeed:
            guard inReplayMode, let st = currentReplayState else { return }
            let cur = Int(st.speed)
            let nextSpeed = (cur >= 4) ? 1 : (cur >= 2 ? 4 : 2)
            _ = network.send(.replayControl(paused: nil, speed: nextSpeed, viewSide: nil))

        case .replayFlipSide:
            guard inReplayMode, let st = currentReplayState else { return }
            let nextSide: Side = (st.viewSide == 0) ? 1 : 0
            _ = network.send(.replayControl(paused: nil, speed: nil, viewSide: nextSide))

        case .stopReplay:
            exitReplayToLobby(sendStop: true)

        case .playAgain:
            quadResultModalOpen = false
            handlePlayAgain()

        case .backToLobby:
            quadResultModalOpen = false
            returnToLobby(sendLeave: true)

        case .modalBackdrop:
            if quadSettingsModalOpen {
                quadSettingsModalOpen = false
            } else if quadModeModalOpen {
                quadModeModalOpen = false
            }
            quadFocusedInputKey = nil
            quadUiView.blurTextInput()
            syncQuadUI()
        }
    }

    func quadUIView(_ view: QuadUICGView, didChangeInput fieldKey: String, value: String) {
        if fieldKey == "room_code" {
            quadRoomCodeInput = value
        } else if fieldKey == "server_addr" {
            quadServerInput = value
        }
        quadUiView.updateStateOnly(buildQuadUiState())
    }

    func quadUIView(_ view: QuadUICGView, didSubmitInput fieldKey: String, value: String) {
        if fieldKey == "room_code" {
            quadRoomCodeInput = value
            quadUIView(view, didTriggerAction: .joinRoom, param: nil, index: nil)
        } else if fieldKey == "server_addr" {
            quadServerInput = value
            quadUIView(view, didTriggerAction: .applyServer, param: nil, index: nil)
        }
    }

    func quadUIViewDidEndInputFocus(_ view: QuadUICGView) {
        quadFocusedInputKey = nil
        syncQuadUI()
    }

    func quadUIView(_ view: QuadUICGView, didDragHandSlot slot: Int, windowPoint: NSPoint) {
        guard inActiveMatch, let snap = snapshot, slot >= 0, slot < snap.hand.count else { return }
        isDraggingCard = true
        selectedSlot = slot
        let cardId = snap.hand[slot]
        if let root = window?.contentView {
            let rootPt = root.convert(windowPoint, from: nil)
            dragGhost.show(cardId: cardId, image: assets.cardImage(for: cardId), at: rootPt)
        }
        let arenaPt = arenaView.convert(windowPoint, from: nil)
        let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
        activePreview = DeployPreview(cardId: cardId, worldX: wx, worldY: wy)
        quadUiView.updateStateOnly(buildQuadUiState())
    }

    func quadUIView(_ view: QuadUICGView, didReleaseHandSlot slot: Int, windowPoint: NSPoint, didDrag: Bool) {
        dragGhost.hide()
        let wasDragging = isDraggingCard || didDrag
        isDraggingCard = false

        guard inActiveMatch, let snap = snapshot, slot >= 0, slot < snap.hand.count else {
            activePreview = nil
            return
        }

        if wasDragging {
            let localPt = quadUiView.convert(windowPoint, from: nil)
            if localPt.y >= quadUiView.bounds.height - 156.0 {
                selectedSlot = nil
                activePreview = nil
                quadUiView.updateStateOnly(buildQuadUiState())
                return
            }
            let arenaPt = arenaView.convert(windowPoint, from: nil)
            let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
            attemptPlayCard(slot: slot, wx: wx, wy: wy)
        } else {
            toggleSlotSelection(slot)
        }
    }

    // MARK: - ArenaSceneViewDelegate

    func arenaSceneView(_ view: ArenaSceneView, didHoverWorld wx: Double, wy: Double) {
        guard inActiveMatch, !isDraggingCard,
              let slot = selectedSlot,
              let snap = snapshot,
              slot >= 0, slot < snap.hand.count else {
            if !isDraggingCard {
                activePreview = nil
            }
            return
        }
        activePreview = DeployPreview(cardId: snap.hand[slot], worldX: wx, worldY: wy)
    }

    func arenaSceneViewDidExitHover(_ view: ArenaSceneView) {
        if !isDraggingCard {
            activePreview = nil
        }
    }

    func arenaSceneView(_ view: ArenaSceneView, didClickWorld wx: Double, wy: Double) {
        guard inActiveMatch, let slot = selectedSlot else { return }
        attemptPlayCard(slot: slot, wx: wx, wy: wy)
    }

    func arenaSceneViewDidRightClick(_ view: ArenaSceneView) {
        cancelCardInteraction()
    }

    // MARK: - Gameplay & Card Helpers

    private func startBotMatch() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "bot"
        _ = network.send(.startBot(deck: deck, infiniteElixir: infiniteElixirEnabled, difficulty: botDifficulty))
    }

    private func startQuickMatch() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "quick"
        _ = network.send(.quickMatch(deck: deck))
    }

    private func startCreateRoom() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.createRoom(deck: deck))
    }

    private func startJoinRoom(code: String) {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.joinRoom(roomCode: code, deck: deck))
    }

    private func replayTogglePause() {
        guard inReplayMode, let state = currentReplayState else { return }
        if state.ended {
            let rid = activeReplayId ?? state.replayId
            snapshot = nil
            arenaView.resetMatchState()
            resetCombatAudioState()
            announcedDouble = false
            announcedThirty = false
            announcedEndingSoonRegular = false
            announcedEndingSoonOvertime = false
            announcedOvertime = false
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            _ = network.send(.startReplay(replayId: rid, viewSide: state.viewSide))
            return
        }
        _ = network.send(.replayControl(paused: !state.paused, speed: nil, viewSide: nil))
    }

    private func toggleSlotSelection(_ slot: Int) {
        if selectedSlot == slot {
            selectedSlot = nil
            activePreview = nil
        } else {
            selectedSlot = slot
        }
        quadUiView.updateStateOnly(buildQuadUiState())
    }

    private func cancelCardInteraction() {
        selectedSlot = nil
        activePreview = nil
        isDraggingCard = false
        dragGhost.hide()
        quadUiView.updateStateOnly(buildQuadUiState())
    }

    private func attemptPlayCard(slot: Int, wx: Double, wy: Double) {
        guard let snap = snapshot, slot >= 0, slot < snap.hand.count else { return }
        guard network.isConnected else {
            showToast("网络已断开，等待重连…")
            return
        }
        let cardId = snap.hand[slot]
        let card = CardCatalog.card(for: cardId)
        let isInf = snap.infiniteElixir ?? false
        if !isInf && snap.elixir + 1e-4 < Double(card.cost) {
            showToast("圣水不足（需要 \(card.cost) 圣水）")
            return
        }
        let check = GameConstants.isValidDeployPosition(
            side: snap.mySide,
            x: wx,
            y: wy,
            card: card,
            towers: snap.towers,
            units: snap.units,
            traps: snap.traps
        )
        if !check.ok {
            showToast(check.reason ?? "不可部署在此位置")
            return
        }

        let optimisticRadius = card.spell?.radius ?? card.trap?.triggerRadius ?? card.unit.map { $0.radius + 0.45 } ?? 1.15
        arenaView.addOptimisticDeployRing(wx: wx, wy: wy, radius: optimisticRadius, isMine: true)
        audio.playDeploy(cardId: cardId)
        _ = network.send(.playCard(slotIndex: slot, x: wx, y: wy))
        cancelCardInteraction()
    }

    private func updateBattleHUD(snap: GameStateSnapshot) {
        overtimeBorderView.setActive(snap.phase == .overtime)

        let isInf = snap.infiniteElixir ?? false
        let isFull = !isInf && snap.elixir >= 9.95
        if isFull && !quadLastElixirFull && inActiveMatch {
            audio.playElixirFull()
        }
        quadLastElixirFull = isFull

        if inActiveMatch {
            for idx in 0..<min(4, snap.hand.count) {
                let cid = snap.hand[idx]
                let card = CardCatalog.card(for: cid)
                let affordable = isInf || (snap.elixir + 1e-4 >= Double(card.cost))
                if let prevId = quadHandLastIds[idx], prevId != cid {
                    quadHandCycleAnim[idx] = 1.0
                    audio.playCardCycle()
                } else if quadHandLastIds[idx] == cid && !quadHandLastAffordable[idx] && affordable {
                    quadHandFlashAnim[idx] = 1.0
                    audio.playCardReady()
                }
                quadHandLastIds[idx] = cid
                quadHandLastAffordable[idx] = affordable
            }
        }

        if snap.phase == .overtime && !announcedOvertime {
            announcedOvertime = true
            announcedThirty = true
            announcedEndingSoonRegular = true
            showCenterBanner(title: "加时赛!", subtitle: "骤死赛 · 优先推塔胜", colorHex: "#FACC15", duration: 1.8)
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        } else if snap.doubleElixir && !announcedDouble && snap.phase != .overtime {
            announcedDouble = true
            showCenterBanner(title: "60 秒!", subtitle: "双倍圣水!", colorHex: "#F472B6", duration: 1.6)
            audio.playDoubleElixirGong()
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        } else if snap.phase == .playing && !announcedThirty && snap.timeRemaining <= 30.0 && snap.timeRemaining > 12.0 {
            announcedThirty = true
            showCenterBanner(title: "还剩 30 秒", subtitle: "", colorHex: "#FFE24D", duration: 1.4)
        } else if snap.phase == .playing && !announcedEndingSoonRegular && snap.timeRemaining <= 12.0 && snap.timeRemaining > 10.2 {
            announcedEndingSoonRegular = true
            showCenterBanner(title: "比赛即将结束...", subtitle: "", colorHex: "#FBBF24", duration: 1.3)
        } else if snap.phase == .overtime && !announcedEndingSoonOvertime && snap.timeRemaining <= 12.0 && snap.timeRemaining > 10.2 {
            announcedEndingSoonOvertime = true
            showCenterBanner(title: "比赛即将结束...", subtitle: "", colorHex: "#FBBF24", duration: 1.3)
        }

        if snap.phase == .playing || snap.phase == .overtime {
            if lastCountdownPhase != snap.phase {
                lastCountdownPhase = snap.phase
                lastCountdownSecond = nil
            }
            let secLeft = Int(ceil(snap.timeRemaining))
            if secLeft >= 1 && secLeft <= 10 && lastCountdownSecond != secLeft {
                lastCountdownSecond = secLeft
                let cHex = (snap.phase == .overtime) ? "#FACC15" : (secLeft <= 3 ? "#EF4444" : "#FFE24D")
                showCenterBanner(title: "\(secLeft)", subtitle: "", colorHex: cHex, duration: 0.92)
                audio.playCountdownTick()
            } else if secLeft > 10 {
                lastCountdownSecond = nil
            }
        }

        syncQuadUI()
    }

    private func applyGraphicsSettings(_ settings: GraphicsQualitySettings) {
        ClientStorage.saveGraphicsSettings(settings)
        arenaView.applyGraphicsSettings(settings)
    }

    // MARK: - QuadUI State Synthesis

    private func activeQuadBaseScreen() -> QuadScreenKey? {
        if inReplayMode { return .replayHud }
        if inSandboxPreview { return .sandboxHud }
        if inActiveMatch || quadResultModalOpen { return .battleHud }
        switch quadActiveTab {
        case "deck": return .lobbyDeck
        case "ency": return .lobbyEncy
        case "replays": return .lobbyReplays
        default: return .lobbyBattle
        }
    }

    private func syncQuadUI() {
        let state = buildQuadUiState()
        quadUiView.apply(
            baseScreen: activeQuadBaseScreen(),
            state: state,
            waiting: inWaitingModal,
            modeModal: quadModeModalOpen,
            settingsModal: quadSettingsModalOpen,
            resultOverlay: quadResultModalOpen,
            toast: !quadToastText.isEmpty && !inSplash
        )
    }

    private func buildQuadUiState() -> QuadUiState {
        let inLobby = !inActiveMatch && !inReplayMode && !inSandboxPreview
        let snap = snapshot
        let isBotMatch = (currentMatchMode == .bot)
        let isOvertime = (snap?.phase == .overtime)
        let isDouble = (snap?.doubleElixir ?? false) || isOvertime
        let isInf = snap?.infiniteElixir ?? false
        let elixir = snap?.elixir ?? 5.0
        let elixirFullPulse = !isInf && elixir >= 9.95

        let mySide = snap?.mySide ?? currentMySide
        let enemySide = (mySide == 0) ? 1 : 0
        let myCrownCount = (mySide < (snap?.crowns.count ?? 0)) ? snap!.crowns[mySide] : 0
        let enemyCrownCount = (enemySide < (snap?.crowns.count ?? 0)) ? snap!.crowns[enemySide] : 0

        let flags: [String: Bool] = [
            "inLobby": inLobby,
            "isBotMatch": isBotMatch,
            "doubleElixir": isDouble,
            "elixirFullPulse": elixirFullPulse,
            "opponentDisconnected": (quadOpponentDisconnectedRem ?? 0) > 0,
            "showCenterBanner": !quadCenterTitle.isEmpty,
            "showMidfieldCrownRow": quadMidfieldCrownCount > 0,
            "midCrown0": quadMidfieldCrownCount >= 1,
            "midCrown1": quadMidfieldCrownCount >= 2,
            "midCrown2": quadMidfieldCrownCount >= 3,
            "focusRoomCode": quadFocusedInputKey == "room_code",
            "focusServer": quadFocusedInputKey == "server_addr",
            "hasToast": !quadToastText.isEmpty && !inSplash,
            "hasWaitingCode": !quadWaitingCode.isEmpty,
            "modeModalOpen": quadModeModalOpen,
            "settingsModalOpen": quadSettingsModalOpen,
            "showServerConfig": inLobby,
            "showResultRibbons": quadResultModalOpen,
            "enemyCrown0": quadResultEnemyCrowns >= 1,
            "enemyCrown1": quadResultEnemyCrowns >= 2,
            "enemyCrown2": quadResultEnemyCrowns >= 3,
            "myCrown0": quadResultMyCrowns >= 1,
            "myCrown1": quadResultMyCrowns >= 2,
            "myCrown2": quadResultMyCrowns >= 3,
            "myCrownBurst0": quadResultMyCrowns > quadResultEnemyCrowns && quadResultMyCrowns >= 1,
            "myCrownBurst1": quadResultMyCrowns > quadResultEnemyCrowns && quadResultMyCrowns >= 2,
            "myCrownBurst2": quadResultMyCrowns > quadResultEnemyCrowns && quadResultMyCrowns >= 3
        ]

        let onlinePlayers = network.latestServerInfo?.onlinePlayers ?? 1
        let onlineText: String
        if network.isConnected {
            onlineText = "在线 · \(onlinePlayers)人"
        } else if network.isReconnecting {
            onlineText = "重连(\(network.reconnectAttempt))"
        } else {
            onlineText = "离线"
        }

        let avgCost: Double = deck.isEmpty ? 0 : Double(deck.reduce(0) { $0 + CardCatalog.card(for: $1).cost }) / Double(deck.count)
        let encyCard = CardCatalog.card(for: quadSelectedEncyCard)
        let encyEntry = encyclopediaAll14.first(where: { $0.cardId == quadSelectedEncyCard })
        let encyTypeStr: String
        switch encyCard.kind {
        case .unit: encyTypeStr = "部队"
        case .building: encyTypeStr = "建筑"
        case .trap: encyTypeStr = "陷阱"
        case .spell: encyTypeStr = "法术"
        }

        let remSec = max(0, Int(ceil(snap?.timeRemaining ?? 180.0)))
        let timerText = String(format: "%d:%02d", remSec / 60, remSec % 60)
        let timerLabel = isOvertime ? "加时赛" : (isDouble ? "双倍圣水" : "剩余时间")
        let timerLabelColor = isOvertime ? "#FACC15" : (isDouble ? "#F472B6" : "#CBD5E1")

        let nextCid = snap?.nextCard ?? deck.first ?? .wildDog
        let nextCard = CardCatalog.card(for: nextCid)

        let repTick = Double(currentReplayState?.tick ?? 0)
        let repTotal = Double(max(1, currentReplayState?.totalTicks ?? 1))
        let repCurSec = Int(repTick / 20.0)
        let repTotSec = Int(repTotal / 20.0)

        let lanAddr = network.latestServerInfo?.lanUrls?.first ?? "ws://\(network.serverAddress)"
        let xpProgress = playerRecord.totalCrowns % 6

        let strings: [String: String] = [
            "playerName": "校园指挥官",
            "level": "\(playerRecord.level)",
            "xpText": "\(xpProgress)/6",
            "trophiesText": "\(playerRecord.trophies)",
            "crownsTotalText": "\(playerRecord.totalCrowns)",
            "recordSummary": "\(playerRecord.wins)胜 \(playerRecord.losses)负 \(playerRecord.draws)平",
            "onlineText": onlineText,
            "battleModeSub": "人机 \(botDifficulty.displayName) · 1v1 校园",
            "botDiffLabel": botDifficulty.displayName,
            "diffEasyVariant": botDifficulty == .easy ? "blue" : "steel",
            "diffNormalVariant": botDifficulty == .normal ? "blue" : "steel",
            "diffHardVariant": botDifficulty == .hard ? "blue" : "steel",
            "roomCodeInput": quadRoomCodeInput,
            "serverInput": quadServerInput,
            "lanInfoText": "局域网联机：\(lanAddr) · 在线 \(onlinePlayers) 人",
            "infVariant": infiniteElixirEnabled ? "green" : "steel",
            "infLabel": infiniteElixirEnabled ? "开启" : "关闭",
            "deckAvgElixir": String(format: "%.1f", avgCost),
            "deckAvgElixirText": String(format: "%.1f", avgCost),
            "deckAvgElixirLabel": "均费 \(String(format: "%.1f", avgCost))",
            "allCardsCountText": "\(GameConstants.allCardIds.count) 张",
            "encyCardId": encyCard.id.rawValue,
            "encyCardArt": encyCard.id.rawValue,
            "encyCardName": "\(encyCard.name) · \(encyCard.cost) 费",
            "encyRarityLabel": encyCard.rarity.displayName,
            "encyCardRarity": encyCard.rarity.rawValue,
            "encyTypeLabel": encyTypeStr,
            "encySummary": encyEntry?.summary ?? encyCard.summary,
            "encyCounterTip": encyEntry?.counterTip ?? encyCard.counterTip,
            "gfxUltraVariant": graphicsSettings.preset == .ultra ? "blue" : "steel",
            "gfxHighVariant": graphicsSettings.preset == .high ? "blue" : "steel",
            "gfxMediumVariant": graphicsSettings.preset == .medium ? "blue" : "steel",
            "gfxLowVariant": graphicsSettings.preset == .low ? "blue" : "steel",
            "shHighVariant": graphicsSettings.shadowQuality == .high ? "blue" : "steel",
            "shMedVariant": graphicsSettings.shadowQuality == .medium ? "blue" : "steel",
            "shOffVariant": graphicsSettings.shadowQuality == .off ? "blue" : "steel",
            "scHighVariant": graphicsSettings.renderScale >= 1.85 ? "blue" : "steel",
            "scMedVariant": (graphicsSettings.renderScale >= 1.25 && graphicsSettings.renderScale < 1.85) ? "blue" : "steel",
            "scLowVariant": graphicsSettings.renderScale < 1.25 ? "blue" : "steel",
            "msaaVariant": graphicsSettings.antialias ? "green" : "steel",
            "msaaLabel": graphicsSettings.antialias ? "开启" : "关闭",
            "particlesVariant": graphicsSettings.particleDensity == .full ? "green" : "steel",
            "particlesLabel": graphicsSettings.particleDensity == .full ? "全特效" : "精简",
            "trayTheme": trayTheme.rawValue,
            "trayWoodVariant": trayTheme == .wood ? "gold" : "steel",
            "trayRoyalVariant": trayTheme == .royal ? "gold" : "steel",
            "trayObsidianVariant": trayTheme == .obsidian ? "gold" : "steel",
            "waitingTitle": quadWaitingCode.isEmpty ? "正在匹配校园对手…" : "好友房间等待加入",
            "waitingCode": quadWaitingCode,
            "waitingSub": quadWaitingSub,
            "waitingTip": "提示：可在设置中切换 经典橡木 / 皇家钴蓝 / 曜石金边 对战托盘",
            "enemyName": currentOpponentTitle,
            "muteIcon": audio.isMuted ? "volume_off" : "volume_on",
            "battleInfVariant": isInf ? "green" : "dark_pill",
            "timerLabel": timerLabel,
            "timerLabelColor": timerLabelColor,
            "timerText": timerText,
            "enemyCrowns": "\(enemyCrownCount)",
            "myCrowns": "\(myCrownCount)",
            "disconnectText": "对手断线重连中 (\(max(1, Int(ceil(quadOpponentDisconnectedRem ?? 0))))s)…",
            "nextCardId": nextCid.rawValue,
            "nextCardArt": nextCid.rawValue,
            "nextCardName": nextCard.name,
            "nextCardRarity": nextCard.rarity.rawValue,
            "elixirText": isInf ? "∞" : "\(Int(floor(elixir)))",
            "elixirFullText": isInf ? "无限圣水" : (elixir >= 9.95 ? "圣水已满!" : ""),
            "centerBannerTitle": quadCenterTitle,
            "centerBannerColor": quadCenterColor,
            "centerBannerSub": quadCenterSub,
            "midfieldCrownName": quadMidfieldCrownName,
            "replayPauseLabel": currentReplayState?.paused == true ? "继续" : "暂停",
            "replaySpeedLabel": "\(Int(currentReplayState?.speed ?? 1))x",
            "replaySideLabel": (currentReplayState?.viewSide ?? 0) == 0 ? "蓝方视角" : "红方视角",
            "replayTimeText": String(format: "%d:%02d / %d:%02d", repCurSec / 60, repCurSec % 60, repTotSec / 60, repTotSec % 60),
            "resultTitle": quadResultTitle,
            "resultTitleColor": quadResultTitleColor,
            "resultSub": quadResultSub,
            "resultEnemyName": quadResultEnemyName,
            "resultEnemySub": quadResultEnemySub,
            "resultMySub": quadResultMySub,
            "resultDeltaText": quadResultDeltaText,
            "toastText": quadToastText
        ]

        let numbers: [String: Double] = [
            "xpRatio": Double(xpProgress) / 6.0,
            "elixirRatio": isInf ? 1.0 : min(1.0, max(0.0, elixir / 10.0)),
            "nextCardCost": Double(nextCard.cost),
            "encyCardCost": Double(encyCard.cost),
            "replayRatio": min(1.0, max(0.0, repTick / repTotal))
        ]

        let deckItems: [QuadUiRepeatItem] = deck.map { cid in
            let c = CardCatalog.card(for: cid)
            return QuadUiRepeatItem(
                id: cid.rawValue,
                label: c.name,
                art: cid.rawValue,
                cost: Double(c.cost),
                rarity: c.rarity.rawValue,
                selected: false,
                action: QuadActionId.toggleDeckCard.rawValue,
                param: cid.rawValue
            )
        }

        let allCardItems: [QuadUiRepeatItem] = GameConstants.allCardIds.map { cid in
            let c = CardCatalog.card(for: cid)
            let inDeck = deck.contains(cid)
            let isSelected = (quadActiveTab == "ency") ? (cid == quadSelectedEncyCard) : inDeck
            return QuadUiRepeatItem(
                id: cid.rawValue,
                label: c.name,
                art: cid.rawValue,
                cost: Double(c.cost),
                rarity: c.rarity.rawValue,
                selected: isSelected,
                badge: inDeck ? "出战" : "",
                action: QuadActionId.toggleDeckCard.rawValue,
                param: cid.rawValue
            )
        }

        let handCardIds = snap?.hand ?? Array(deck.prefix(4))
        let handItems: [QuadUiRepeatItem] = handCardIds.enumerated().map { idx, cid in
            let c = CardCatalog.card(for: cid)
            let costDouble = max(1.0, Double(c.cost))
            let affordable = isInf || (elixir + 1e-4 >= costDouble)
            let curtain = affordable ? 0.0 : max(0.02, min(0.98, elixir / costDouble))
            let cyc = idx < 4 ? quadHandCycleAnim[idx] : 0
            let deal = idx < 4 ? quadHandDealAnim[idx] : 0
            let fl = idx < 4 ? quadHandFlashAnim[idx] : 0
            return QuadUiRepeatItem(
                id: cid.rawValue,
                label: c.name,
                art: cid.rawValue,
                cost: costDouble,
                rarity: c.rarity.rawValue,
                selected: selectedSlot == idx,
                disabled: !affordable,
                curtain: curtain,
                hotkey: "\(idx + 1)",
                cycleSlide: cyc,
                dealDelay: deal,
                readyFlash: fl,
                action: QuadActionId.handSlotDown.rawValue,
                param: "\(idx)"
            )
        }

        let replayItems: [QuadUiRepeatItem] = quadCachedReplays.map { rep in
            let c0 = rep.crowns.count > 0 ? rep.crowns[0] : 0
            let c1 = rep.crowns.count > 1 ? rep.crowns[1] : 0
            let outcome: String
            switch rep.winner {
            case .draw: outcome = "平局 \(c0):\(c1)"
            case .side(let w): outcome = (w == 0 ? "蓝方胜 " : "红方胜 ") + "\(c0):\(c1)"
            }
            let durSec = max(1, rep.durationTicks / 20)
            let modeName = (rep.mode == .bot) ? "人机对局" : "联网对战"
            return QuadUiRepeatItem(
                id: rep.id,
                label: "\(modeName) · \(outcome)",
                sub: "\(rep.winReason) · \(durSec / 60)m\(durSec % 60)s · \(rep.actionCount) 次出牌",
                action: QuadActionId.watchReplay.rawValue,
                param: rep.id
            )
        }

        let encySpecPairs = encyEntry?.specs ?? CardCatalog.specLines(for: encyCard)
        let encySpecItems: [QuadUiRepeatItem] = encySpecPairs.enumerated().map { idx, pair in
            QuadUiRepeatItem(id: "spec_\(idx)", label: pair.0, sub: pair.1)
        }

        return QuadUiState(
            flags: flags,
            strings: strings,
            numbers: numbers,
            lists: [
                .deck: deckItems,
                .allCards: allCardItems,
                .hand: handItems,
                .replays: replayItems,
                .encySpecs: encySpecItems
            ]
        )
    }

    // MARK: - Full 2-Stage Opening Splash Ceremony (Zero Skip, Async 14-GLB Warmup)

    private func computeSplashProgressFraction(_ state: SplashProgressState) -> Double {
        if state.assetsReady {
            return 1.0
        }
        let total = max(1, state.glbTotal)
        let loaded = min(total, state.glbLoaded)
        let frac = (Double(loaded) / Double(total)) * 0.85
        return min(0.95, frac)
    }

    private func tryCompleteSplash(runId: Int) {
        guard splashRunId == runId, inSplash, let state = activeSplashState, !state.finishing else { return }
        guard state.minDurationDone && state.assetsReady else { return }
        state.finishing = true
        splashOverlay.updateProgress(fraction: 1.0)
        splashOverlay.fadeOutAndHide { [weak self] in
            guard let self, self.splashRunId == runId else { return }
            self.inSplash = false
            self.activeSplashState = nil
            if !self.inActiveMatch && !self.inReplayMode {
                self.arenaView.resetMatchState()
                _ = self.audio.fadeInBgm(.lobby, duration: 0.9)
            }
            self.syncQuadUI()
        }
    }

    private func startSplashSequence(isReplay: Bool) {
        splashRunId += 1
        let myRun = splashRunId
        inSplash = true
        quadSettingsModalOpen = false
        quadModeModalOpen = false

        let progressState = SplashProgressState()
        activeSplashState = progressState
        let posterImg = assets.loadingSplashImage()
        splashOverlay.beginStage1Logo(posterImage: posterImg)

        let timing = audio.playSplashIntro { [weak self] in
            guard let self, self.splashRunId == myRun, self.inSplash else { return }
            self.splashOverlay.triggerBarkPunch()
        }

        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.arenaView.glbLibrary.preloadAllAsync { [weak self] loaded, total in
                guard let self, self.splashRunId == myRun, self.inSplash,
                      let state = self.activeSplashState else { return }
                state.glbLoaded = loaded
                state.glbTotal = total
                if state.stage2Shown && !isReplay {
                    let f = self.computeSplashProgressFraction(state)
                    self.splashOverlay.updateProgress(fraction: f)
                }
            }
            guard self.splashRunId == myRun, let state = self.activeSplashState else { return }
            self.assets.preloadCardImages()
            self.audio.ensureReady()
            state.assetsReady = true
            if state.stage2Shown && !isReplay {
                self.splashOverlay.updateProgress(fraction: 1.0)
            }
            self.tryCompleteSplash(runId: myRun)
        }

        let blackoutMs = max(900, timing.stage1CutMs - 260)
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(blackoutMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash else { return }
            self.splashOverlay.beginStage1Blackout()
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.stage1CutMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash,
                  let state = self.activeSplashState else { return }
            state.stage2Shown = true
            if isReplay {
                self.splashOverlay.enterStage2Loading(fraction: 0.08)
                let steps = 12
                let stage2Ms = max(800, timing.totalDurationMs - timing.stage1CutMs - 250)
                let stepNs = UInt64(stage2Ms / steps) * 1_000_000
                for step in 1...steps {
                    try? await Task.sleep(nanoseconds: stepNs)
                    guard self.splashRunId == myRun, self.inSplash,
                          let st = self.activeSplashState, !st.finishing else { return }
                    let pct = min(0.98, 0.08 + (Double(step) / Double(steps)) * 0.90)
                    self.splashOverlay.updateProgress(fraction: pct)
                }
            } else {
                let f = self.computeSplashProgressFraction(state)
                self.splashOverlay.enterStage2Loading(fraction: max(0.08, f))
            }
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.totalDurationMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash,
                  let state = self.activeSplashState else { return }
            state.minDurationDone = true
            self.tryCompleteSplash(runId: myRun)
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.totalDurationMs + 4000) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash,
                  let state = self.activeSplashState else { return }
            state.assetsReady = true
            state.minDurationDone = true
            self.tryCompleteSplash(runId: myRun)
        }
    }

    private func finishSplashImmediately(stopAudio: Bool) {
        splashRunId += 1
        inSplash = false
        activeSplashState = nil
        if stopAudio {
            audio.stopSplashIntro()
        }
        splashOverlay.resetAnimationsAndHide()
    }

    // MARK: - 3D Server-Streamed Battle Replay Session

    private func handleReplayState(_ state: ReplayStateMessage) {
        let entering = !inReplayMode
        if entering {
            inReplayMode = true
            inActiveMatch = false
            inWaitingModal = false
            quadModeModalOpen = false
            quadSettingsModalOpen = false
            quadResultModalOpen = false
            snapshot = nil
            setSandboxPreview(false)
            cancelCardInteraction()

            arenaView.resetMatchState()
            arenaView.setMySide(state.viewSide)
            fightBannerSeq += 1
            matchEndSeq += 1
            overtimeBorderView.setActive(false)
            flyingCrownOverlay.clearAll()
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            announcedDouble = false
            announcedThirty = false
            announcedEndingSoonRegular = false
            announcedEndingSoonOvertime = false
            announcedOvertime = false
            resetCombatAudioState()
            currentOpponentTitle = "红方"
            audio.playBgm(.battle, restart: true)
            showToast("3D 战报回放 · 按空格暂停/继续")
        }

        let prevSide = currentReplayState?.viewSide
        let prevEnded = currentReplayState?.ended ?? false
        currentReplayState = state
        activeReplayId = state.replayId
        currentMySide = state.viewSide
        if !entering, let prevSide, prevSide != state.viewSide {
            snapshot = nil
            arenaView.resetMatchState()
            arenaView.setMySide(state.viewSide)
        }
        if state.ended && !prevEnded {
            overtimeBorderView.setActive(false)
            showToast("战报回放已结束")
        }
        syncQuadUI()
    }

    private func exitReplayToLobby(sendStop: Bool) {
        if sendStop && network.isConnected {
            _ = network.send(.stopReplay)
        }
        inReplayMode = false
        currentReplayState = nil
        activeReplayId = nil
        snapshot = nil
        resetCombatAudioState()
        fightBannerSeq += 1
        matchEndSeq += 1
        overtimeBorderView.setActive(false)
        flyingCrownOverlay.clearAll()
        lastCountdownSecond = nil
        lastCountdownPhase = nil

        arenaView.resetMatchState()
        arenaView.setMySide(0)
        audio.playBgm(.lobby, restart: false)
        syncQuadUI()
    }

    private func refreshReplays(showLoading: Bool) {
        if showLoading {
            showToast("正在加载战报列表…")
        }
        network.fetchReplays { [weak self] replays in
            guard let self else { return }
            self.quadCachedReplays = replays ?? []
            self.syncQuadUI()
        }
    }

    // MARK: - Combat Audio Synthesis

    private func processCombatAudio(snap: GameStateSnapshot) {
        for v in snap.vfx {
            guard !seenAudioVfxIds.contains(v.id) else { continue }
            seenAudioVfxIds.insert(v.id)
            seenAudioVfxOrder.append(v.id)
            switch v.kind {
            case .spikePop: audio.playTrapPop()
            case .empBlast: audio.playEmpBlast()
            case .summonBurst: audio.playSummon()
            case .biteSlash: audio.playBite()
            case .crownExplosion: break
            default: break
            }
        }
        while seenAudioVfxOrder.count > 400 {
            let old = seenAudioVfxOrder.removeFirst()
            seenAudioVfxIds.remove(old)
        }

        for t in snap.towers {
            let prev = prevTowerAttackAnim[t.id] ?? 0.0
            if !t.destroyed && t.attackAnim > prev + 0.05 {
                audio.playTowerFire(
                    role: t.role,
                    pan: arenaXToPan(x: t.x, mySide: snap.mySide),
                    isMine: t.owner == snap.mySide
                )
            }
            prevTowerAttackAnim[t.id] = t.attackAnim
        }

        var activeShots = Set<String>()
        for p in snap.projectiles where p.style == .towerShot {
            activeShots.insert(p.id)
            if var tracked = trackedTowerShots[p.id] {
                tracked.lastProgress = p.progress
                tracked.targetX = p.targetX
                trackedTowerShots[p.id] = tracked
            } else {
                var nearestRole: TowerRole = .princessLeft
                var bestDist = Double.infinity
                for t in snap.towers where t.owner == p.owner && !t.destroyed {
                    let d = hypot(t.x - p.x, t.y - p.y)
                    if d < bestDist {
                        bestDist = d
                        nearestRole = t.role
                    }
                }
                trackedTowerShots[p.id] = TrackedTowerShot(
                    role: nearestRole,
                    owner: p.owner,
                    lastProgress: p.progress,
                    targetX: p.targetX
                )
            }
        }
        for (id, shot) in trackedTowerShots where !activeShots.contains(id) {
            trackedTowerShots.removeValue(forKey: id)
            if shot.lastProgress >= 0.4 {
                audio.playTowerHit(
                    role: shot.role,
                    pan: arenaXToPan(x: shot.targetX, mySide: snap.mySide),
                    isMine: shot.owner == snap.mySide
                )
            }
        }
    }

    private func arenaXToPan(x: Double, mySide: Side) -> Float {
        let sign: Double = (mySide == 1) ? -1.0 : 1.0
        let norm = ((x / GameConstants.arenaWidth) * 2.0 - 1.0) * sign
        return Float(max(-0.42, min(0.42, norm * 0.42)))
    }

    private func resetCombatAudioState() {
        seenAudioVfxIds.removeAll()
        seenAudioVfxOrder.removeAll()
        prevTowerAttackAnim.removeAll()
        trackedTowerShots.removeAll()
    }

    // MARK: - Navigation & Shared Transitions

    private func handlePlayAgain() {
        matchEndSeq += 1
        quadResultModalOpen = false
        if lastRequestedMode == "quick" {
            startQuickMatch()
        } else if lastRequestedMode == "room" {
            returnToLobby(sendLeave: true)
        } else {
            startBotMatch()
        }
    }

    private func returnToLobby(sendLeave: Bool) {
        if sendLeave && network.isConnected {
            _ = network.send(.leaveRoom)
        }
        inActiveMatch = false
        inReplayMode = false
        currentReplayState = nil
        activeReplayId = nil
        inWaitingModal = false
        quadModeModalOpen = false
        quadSettingsModalOpen = false
        quadResultModalOpen = false
        quadFocusedInputKey = nil
        quadUiView.blurTextInput()
        awaitingResumedSync = false
        snapshot = nil
        quadOpponentDisconnectedRem = nil
        quadMidfieldCrownCount = 0
        quadCenterTitle = ""
        quadCenterSub = ""
        cancelCardInteraction()
        resetCombatAudioState()

        fightBannerSeq += 1
        matchEndSeq += 1
        overtimeBorderView.setActive(false)
        flyingCrownOverlay.clearAll()
        lastCountdownSecond = nil
        lastCountdownPhase = nil
        setSandboxPreview(false)

        arenaView.resetMatchState()
        arenaView.setMySide(0)
        audio.playBgm(.lobby, restart: false)
        syncQuadUI()
        if network.isConnected {
            refreshReplays(showLoading: false)
        }
    }

    private func setSandboxPreview(_ enabled: Bool) {
        inSandboxPreview = enabled
        arenaView.setPreviewOrbit(enabled)
        syncQuadUI()
    }

    private func toggleMuteAll() {
        let muted = audio.toggleMute()
        showToast(muted ? "音频已静音" : "音频已开启")
    }

    private func ensureDeckValid() -> Bool {
        guard deck.count == 8 else {
            showToast("请先在卡组编组选满 8 张卡牌（当前 \(deck.count)/8）")
            return false
        }
        return true
    }

    private func ensureConnected() -> Bool {
        guard network.isConnected else {
            showToast("尚未连接到服务器 \(network.serverAddress)")
            return false
        }
        return true
    }

    private func showCenterBanner(title: String, subtitle: String, colorHex: String, duration: TimeInterval) {
        quadCenterTitle = title
        quadCenterSub = subtitle
        quadCenterColor = colorHex
        quadCenterExpiry = ProcessInfo.processInfo.systemUptime + duration
        syncQuadUI()
    }

    private func showToast(_ text: String) {
        if inSplash || quadBundleErrorMessage != nil {
            toastBanner.show(text: text, accentHex: 0x60A5FA, autoHideAfter: 2.0)
            return
        }
        quadToastText = text
        quadToastExpiry = ProcessInfo.processInfo.systemUptime + 2.0
        syncQuadUI()
    }
}
