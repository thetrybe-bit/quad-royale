import AppKit
import Foundation

@MainActor
final class MainWindowController: NSWindowController,
    NSWindowDelegate,
    NetworkClientDelegate,
    LobbyOverlayDelegate,
    BattleHUDDelegate,
    ReplayControlBarDelegate,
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

    // Views (layered bottom-to-top in root contentView)
    private let arenaView: ArenaSceneView
    private let hudOverlay: ArenaHUDOverlayView
    private let overtimeBorderView: OvertimeBorderView
    private let battleTopBar: BattleTopBarView
    private let battleBottomBar: BattleBottomBarView
    private let rightCrownBadges: RightEdgeCrownBadgesView
    private let replayControlBar: ReplayControlBarView
    private let flyingCrownOverlay: FlyingCrownOverlayView
    private let towerCrownBanner: TowerCrownBannerView
    private let royalCenterCallout: RoyalCenterCalloutView
    private let finalCountdownView: FinalCountdownView
    private let disconnectWifiView: DisconnectWifiView
    private let vsBannerView: MatchStartVSBannerView
    private let sandboxBar: SandboxPreviewBarView
    private let eventBanner: FloatingBannerView
    private let lobbyOverlay: LobbyOverlayView
    private let graphicsModal: GraphicsSettingsModalView
    private let waitingModal: WaitingModalView
    private let resultModal: ResultModalView
    private let dragGhost: DragGhostCardView
    private let splashOverlay: SplashOverlayView
    private let toastBanner: FloatingBannerView

    // Game & Interaction State
    private var deck: [CardId]
    private var infiniteElixirEnabled: Bool
    private var botDifficulty: BotDifficulty
    private var graphicsSettings: GraphicsQualitySettings
    private var trayTheme: BattleTrayTheme
    private var playerRecord: PlayerRecord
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
        self.network = NetworkClient(
            serverAddress: config.serverAddress,
            sessionId: sessionId,
            resumeToken: resumeToken
        )
        self.showcaseSnapshot = GameConstants.makeLobbyShowcaseSnapshot()

        // Default 9:16 Clash Royale portrait window (500x880), clamped proportionally for smaller MacBook displays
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
        self.battleTopBar = BattleTopBarView(frame: .zero)
        self.battleBottomBar = BattleBottomBarView(assets: assetRepo)
        self.rightCrownBadges = RightEdgeCrownBadgesView(frame: initialRect)
        self.replayControlBar = ReplayControlBarView(frame: .zero)
        self.flyingCrownOverlay = FlyingCrownOverlayView(frame: initialRect)
        self.towerCrownBanner = TowerCrownBannerView(frame: initialRect)
        self.royalCenterCallout = RoyalCenterCalloutView(frame: initialRect)
        self.finalCountdownView = FinalCountdownView(frame: initialRect)
        self.disconnectWifiView = DisconnectWifiView(frame: initialRect)
        self.vsBannerView = MatchStartVSBannerView(frame: initialRect)
        self.sandboxBar = SandboxPreviewBarView(frame: .zero)
        self.eventBanner = FloatingBannerView(bgHex: 0x0F172A, borderHex: 0x38BDF8, fontSize: 14.0)
        self.lobbyOverlay = LobbyOverlayView(
            assets: assetRepo,
            initialServer: config.serverAddress,
            initialDeck: initialDeck,
            initialInfinite: initialInfinite,
            initialDifficulty: initialDifficulty,
            initialMuted: savedMuted,
            initialGraphics: initialGraphics,
            initialPlayerRecord: initialRecord
        )
        self.graphicsModal = GraphicsSettingsModalView(
            initialSettings: initialGraphics,
            initialServer: config.serverAddress,
            initialInfinite: initialInfinite,
            initialTrayTheme: initialTrayTheme
        )
        self.waitingModal = WaitingModalView(frame: .zero)
        self.resultModal = ResultModalView(frame: .zero)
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
        battleBottomBar.applyTrayTheme(initialTrayTheme)
        installKeyboardShortcuts()
        startFrameLoop()

        if config.assetsRoot == nil {
            showToast("未找到 public/ 资产目录，已启用程序化 3D 模型与合成音效回退")
        }

        // Start fullscreen 2-stage splash ceremony immediately while warming up 14 GLBs asynchronously
        startSplashSequence(isReplay: false)
        network.connect(to: config.serverAddress)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func shutdown() {
        splashRunId += 1
        fightBannerSeq += 1
        matchEndSeq += 1
        inSplash = false
        activeSplashState = nil
        frameTimer?.invalidate()
        frameTimer = nil
        if let monitor = keyMonitor {
            NSEvent.removeMonitor(monitor)
            keyMonitor = nil
        }
        network.disconnect()
        audio.shutdown()
    }

    func windowWillClose(_ notification: Notification) {
        shutdown()
    }

    // MARK: - View Hierarchy & Layering (Toast strictly topmost above all modals)

    private func setupRootHierarchy(in window: NSWindow) {
        let root = NSView(frame: window.contentRect(forFrameRect: window.frame))
        root.wantsLayer = true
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

        // 1 & 2: 3D Metal Scene + Projected 2D HUD Overlay
        pinFill(arenaView)
        pinFill(hudOverlay)

        // 3: Overtime Golden Pulsing Border
        pinFill(overtimeBorderView)

        // 4, 5, 6: Battle Top, Battle Bottom, and 3D Replay Control Bars
        battleTopBar.translatesAutoresizingMaskIntoConstraints = false
        battleTopBar.isHidden = true
        root.addSubview(battleTopBar)

        battleBottomBar.translatesAutoresizingMaskIntoConstraints = false
        battleBottomBar.isHidden = true
        root.addSubview(battleBottomBar)

        replayControlBar.translatesAutoresizingMaskIntoConstraints = false
        replayControlBar.isHidden = true
        root.addSubview(replayControlBar)

        NSLayoutConstraint.activate([
            battleTopBar.topAnchor.constraint(equalTo: root.topAnchor),
            battleTopBar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            battleTopBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            battleTopBar.heightAnchor.constraint(equalToConstant: 102),

            battleBottomBar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            battleBottomBar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            battleBottomBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            battleBottomBar.heightAnchor.constraint(equalToConstant: 162),

            replayControlBar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            replayControlBar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            replayControlBar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            replayControlBar.heightAnchor.constraint(equalToConstant: 98)
        ])

        // 7, 8, 9: Right River Crowns, Flying Crowns, Mid-Arena 3-Crown Strip, VS Banner (below Center Callouts), Borderless Center Callouts, 10..1 Countdown, Wi-Fi
        pinFill(rightCrownBadges)
        pinFill(flyingCrownOverlay)
        pinFill(towerCrownBanner)
        pinFill(vsBannerView)
        pinFill(royalCenterCallout)
        pinFill(finalCountdownView)
        pinFill(disconnectWifiView)

        // 10: Sandbox 3D Orbit Preview Bar
        sandboxBar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(sandboxBar)
        NSLayoutConstraint.activate([
            sandboxBar.topAnchor.constraint(equalTo: root.topAnchor, constant: 10),
            sandboxBar.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            sandboxBar.leadingAnchor.constraint(greaterThanOrEqualTo: root.leadingAnchor, constant: 10),
            sandboxBar.trailingAnchor.constraint(lessThanOrEqualTo: root.trailingAnchor, constant: -10)
        ])

        // 11: Event Banner
        eventBanner.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(eventBanner)

        NSLayoutConstraint.activate([
            eventBanner.topAnchor.constraint(equalTo: root.topAnchor, constant: 60),
            eventBanner.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            eventBanner.leadingAnchor.constraint(greaterThanOrEqualTo: root.leadingAnchor, constant: 12),
            eventBanner.trailingAnchor.constraint(lessThanOrEqualTo: root.trailingAnchor, constant: -12)
        ])

        // 12, 13, 14, 15: Lobby, Graphics Modal, Waiting Modal, Result Modal
        pinFill(lobbyOverlay)
        pinFill(graphicsModal)
        pinFill(waitingModal)
        pinFill(resultModal)

        // 16: Drag Ghost Card
        root.addSubview(dragGhost)

        // 17: Fullscreen 2-Stage Opening Splash Overlay (above all lobby/HUD/modals; zero skip)
        pinFill(splashOverlay)

        // 18: Topmost Toast (always above Splash, Lobby, Waiting, Result & Battle HUD)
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
        lobbyOverlay.delegate = self
        battleTopBar.delegate = self
        battleBottomBar.delegate = self
        replayControlBar.delegate = self
        arenaView.interactionDelegate = self
        arenaView.onTowerDestroyed = { [weak self] towerId, towerOwner, role, screenPt in
            guard let self, (self.inActiveMatch || self.inReplayMode) else { return }
            self.audio.playTowerCollapse(isKing: role == .king)
            let scorerIsMine = (towerOwner != self.currentMySide)
            let startPt = screenPt
                ?? self.arenaView.getTowerScreenPos(towerId: towerId)
                ?? CGPoint(x: self.flyingCrownOverlay.bounds.midX, y: self.flyingCrownOverlay.bounds.midY)
            let endPt = self.rightCrownBadges.crownAnchorInView(self.flyingCrownOverlay, isMine: scorerIsMine)
            self.flyingCrownOverlay.launch(from: startPt, to: endPt, isMine: scorerIsMine) { [weak self] in
                self?.rightCrownBadges.popCrownScore(isMine: scorerIsMine)
            }
            // Mid-arena 3-Crown Progress Strip in the scorer's half (cr_gameplay_3crown.mp4 00:56 & 01:12)
            let scorerSide = scorerIsMine ? self.currentMySide : (self.currentMySide == 0 ? 1 : 0)
            let snapCrowns = (self.snapshot.flatMap { scorerSide < $0.crowns.count ? $0.crowns[scorerSide] : nil }) ?? 1
            let earned = (role == .king) ? 3 : max(1, min(3, snapCrowns))
            let scorerName = scorerIsMine ? "我方 · 校园指挥官" : self.currentOpponentTitle
            self.towerCrownBanner.show(scorerName: scorerName, earnedCount: earned, isMine: scorerIsMine)
        }
        arenaView.onKingTowerWokeUp = { [weak self] _, _ in
            guard let self, (self.inActiveMatch || self.inReplayMode) else { return }
            self.audio.playKingWake()
        }

        battleBottomBar.onCardCycled = { [weak self] in
            guard let self, self.inActiveMatch else { return }
            self.audio.playCardCycle()
        }
        battleBottomBar.onCardBecameReady = { [weak self] in
            guard let self, self.inActiveMatch else { return }
            self.audio.playCardReady()
        }
        battleBottomBar.onElixirBecameFull = { [weak self] in
            guard let self, self.inActiveMatch else { return }
            self.audio.playElixirFull()
        }

        graphicsModal.onSettingsChanged = { [weak self] nextSettings in
            guard let self else { return }
            self.graphicsSettings = nextSettings
            self.applyGraphicsSettings(nextSettings)
            self.showToast("画质已切换：\(nextSettings.preset.displayName)")
        }
        graphicsModal.onTrayThemeChanged = { [weak self] nextTheme in
            guard let self else { return }
            self.trayTheme = nextTheme
            self.battleBottomBar.applyTrayTheme(nextTheme)
            self.showToast("底栏托盘已切换：\(nextTheme.displayName)")
        }
        graphicsModal.onReconnectServer = { [weak self] addr in
            self?.lobbyDidRequestReconnect(serverAddress: addr)
        }
        graphicsModal.onToggleInfiniteElixir = { [weak self] in
            guard let self else { return }
            if self.inActiveMatch && self.currentMatchMode == .bot {
                self.battleHudDidToggleInfiniteElixir()
            } else {
                self.lobbyDidToggleInfiniteElixir()
            }
        }
        graphicsModal.onEnterSandboxPreview = { [weak self] in
            self?.lobbyDidToggleSandboxPreview()
        }

        waitingModal.onCancel = { [weak self] in
            guard let self else { return }
            _ = self.network.send(.cancelMatch)
            self.inWaitingModal = false
            self.waitingModal.isHidden = true
            self.lobbyOverlay.isHidden = false
        }
        waitingModal.onCopyCode = { [weak self] code in
            self?.showToast("已复制好友房号：\(code)")
        }

        resultModal.onPlayAgain = { [weak self] in
            self?.handlePlayAgain()
        }
        resultModal.onReturnLobby = { [weak self] in
            self?.returnToLobby(sendLeave: true)
        }
        resultModal.onCrownStamp = { [weak self] idx in
            self?.audio.playCrownStamp(index: idx)
        }

        sandboxBar.onResetCamera = { [weak self] in
            self?.arenaView.setPreviewOrbit(true)
        }
        sandboxBar.onExit = { [weak self] in
            self?.setSandboxPreview(false)
        }
    }

    private func installKeyboardShortcuts() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, let win = self.window, win.isKeyWindow else {
                return event
            }
            // Do not hijack typing inside server address or room code fields
            if win.firstResponder is NSTextView {
                return event
            }
            // Splash ceremony cannot be skipped via keyboard
            if self.inSplash {
                return nil
            }

            if event.keyCode == 53 { // Escape
                if !self.graphicsModal.isHidden {
                    self.graphicsModal.dismiss()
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
                self.replayBarDidTogglePause()
                return nil
            }

            if let chars = event.charactersIgnoringModifiers?.lowercased() {
                if chars == "m" && !event.modifierFlags.contains(.command) {
                    self.toggleMuteAll()
                    return nil
                }
                if self.inActiveMatch && !self.inReplayMode && self.resultModal.isHidden {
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

        // Pause 3D showcase rendering while fullscreen splash covers the window
        if inSplash {
            return
        }

        let liveOrReplay = inActiveMatch || inReplayMode

        // Throttle background rendering gently while lobby overlay covers screen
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
        lobbyOverlay.setConnectionState(connected: connected, reconnecting: reconnecting)

        if connected {
            disconnectWifiView.hide()
            refreshReplays(showLoading: false)
        } else {
            if inActiveMatch {
                disconnectWifiView.show(attempt: client.reconnectAttempt)
            }
            if inReplayMode {
                exitReplayToLobby(sendStop: false)
                showToast("网络连接断开，已退出战报回放")
            }
            if inWaitingModal {
                inWaitingModal = false
                waitingModal.isHidden = true
                lobbyOverlay.isHidden = false
                showToast("网络连接断开，已退出等待")
            }
        }
    }

    func networkClient(_ client: NetworkClient, didUpdateServerInfo info: ServerInfoResponse?) {
        lobbyOverlay.updateServerInfo(info)
        graphicsModal.updateServerInfo(info)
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
                waitingModal.isHidden = true
                lobbyOverlay.isHidden = false
                showToast("连接已刷新，请重新发起匹配")
            }

        case .opponentStatus(let connected, let graceSeconds):
            if !connected {
                let sec = Int((graceSeconds ?? 18.0).rounded())
                royalCenterCallout.showHeadline(
                    title: "对手网络波动",
                    subtitle: "等待重连（\(sec)秒）",
                    colorHex: 0xF59E0B,
                    duration: 3.2
                )
            } else {
                showToast("对手已重新连接")
            }

        case .roomCreated(let roomCode):
            waitingModal.updateRoomCode(roomCode)

        case .matchWaiting(let mode, let roomCode):
            matchEndSeq += 1
            inWaitingModal = true
            setSandboxPreview(false)
            lobbyOverlay.isHidden = true
            resultModal.hideAndReset()
            vsBannerView.hideImmediately()
            royalCenterCallout.hideImmediately()
            let hint = network.latestServerInfo?.lanUrls?.first ?? network.serverAddress
            waitingModal.show(mode: mode, roomCode: roomCode, serverHint: hint)

        case .matchStarted(let mySide, let mode, _, let resumed):
            if inSplash {
                finishSplashImmediately(stopAudio: true)
            }
            inWaitingModal = false
            inReplayMode = false
            currentReplayState = nil
            activeReplayId = nil
            replayControlBar.isHidden = true
            inActiveMatch = true
            currentMatchMode = mode
            currentMySide = mySide
            // Always clear previous authoritative snapshot so stale deltas can never apply across matches or reconnects
            snapshot = nil
            setSandboxPreview(false)
            cancelCardInteraction()

            arenaView.resetMatchState()
            arenaView.setMySide(mySide)

            lobbyOverlay.isHidden = true
            graphicsModal.dismiss()
            waitingModal.isHidden = true
            resultModal.hideAndReset()
            vsBannerView.hideImmediately()
            royalCenterCallout.hideImmediately()
            towerCrownBanner.hideImmediately()
            fightBannerSeq += 1
            matchEndSeq += 1
            disconnectWifiView.hide()
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
            flyingCrownOverlay.clearAll()
            battleBottomBar.resetState()
            battleBottomBar.applyTrayTheme(trayTheme)
            rightCrownBadges.resetCounts()
            rightCrownBadges.isHidden = false
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            battleTopBar.isHidden = false
            battleBottomBar.isHidden = false
            battleTopBar.setMatchMode(mode)

            let opponentTitle: String
            if mode == .bot {
                opponentTitle = "AI 指挥官 · \(botDifficulty.displayName)"
            } else if lastRequestedMode == "room" {
                opponentTitle = "好友对决 · 私人房"
            } else {
                opponentTitle = "对手 · 联机匹配"
            }
            currentOpponentTitle = opponentTitle
            battleTopBar.setOpponentName(
                opponentTitle,
                subtitle: (mode == .bot && infiniteElixirEnabled) ? "无限圣水 ∞" : "摩登都市校园"
            )

            resetCombatAudioState()

            if resumed == true {
                awaitingResumedSync = true
                showToast("已恢复对局连接")
                audio.playBgm(.battle, restart: false)
            } else {
                awaitingResumedSync = false
                announcedDouble = false
                announcedThirty = false
                announcedEndingSoonRegular = false
                announcedEndingSoonOvertime = false
                announcedOvertime = false
                battleBottomBar.armInitialDealIn()
                arenaView.triggerMatchStartSwoop()
                audio.playMatchStartHorn()
                let vsSubtitle = (mode == .bot && infiniteElixirEnabled)
                    ? "一阶 · 摩登都市校园 · 无限圣水 ∞"
                    : "一阶竞技场 · 摩登都市校园"
                vsBannerView.show(
                    opponentTitle: opponentTitle,
                    playerTrophies: playerRecord.trophies,
                    subtitle: vsSubtitle
                )
                // Stage 3: Pop borderless "开战!" (FIGHT!) right as Stage 2 VS ribbons fade (~0.84s, cr_live_match1.mp4 00:15)
                let fSeq = fightBannerSeq
                Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 840_000_000)
                    guard let self, self.fightBannerSeq == fSeq, self.inActiveMatch else { return }
                    self.royalCenterCallout.showFight()
                }
                audio.playBgm(.battle, restart: true)
            }

        case .stateSnapshot(let wireSnapshot):
            guard inActiveMatch || inReplayMode else { return }
            let hydrated = SnapshotCodec.hydrateSnapshot(wireSnapshot, previous: snapshot)
            applyAuthoritativeSnapshot(hydrated)

        case .stateDelta(let delta):
            guard (inActiveMatch || inReplayMode), let prev = snapshot, delta.baseTick == prev.tick else {
                return // Out-of-sync baseTick or inactive match: wait safely for next server keyframe
            }
            let updated = SnapshotCodec.applyStateDelta(prev: prev, delta: delta)
            applyAuthoritativeSnapshot(updated)

        case .replayState(let state):
            handleReplayState(state)

        case .playRejected(let reason):
            showToast(reason)

        case .matchEnded(let winner, let crowns, let reason):
            inActiveMatch = false
            cancelCardInteraction()
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
            disconnectWifiView.hide()
            lastCountdownSecond = nil
            lastCountdownPhase = nil

            let mySide = snapshot?.mySide ?? currentMySide
            let myCrowns = mySide < crowns.count ? crowns[mySide] : 0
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
            lobbyOverlay.updatePlayerRecord(playerRecord)

            vsBannerView.hideImmediately()
            towerCrownBanner.hideImmediately()
            graphicsModal.dismiss()
            rightCrownBadges.isHidden = true
            battleTopBar.isHidden = true
            battleBottomBar.isHidden = true
            fightBannerSeq += 1
            matchEndSeq += 1
            let endSeq = matchEndSeq
            let opponentNameSnapshot = currentOpponentTitle
            snapshot = nil

            // Authentic 0.65s "比赛结束!" (MATCH OVER!) transition before opening dual-ribbon ResultModalView (cr_live_match1.mp4 03:01)
            royalCenterCallout.showMatchOver()
            if didWin {
                audio.playEnd(win: true)
            } else {
                audio.playEnd(win: false)
            }
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 650_000_000)
                guard let self,
                      self.matchEndSeq == endSeq,
                      !self.inActiveMatch,
                      !self.inWaitingModal,
                      !self.inReplayMode,
                      self.lobbyOverlay.isHidden else { return }
                self.royalCenterCallout.hideImmediately()
                self.resultModal.show(
                    winner: winner,
                    mySide: mySide,
                    crowns: crowns,
                    reason: reason,
                    trophyDelta: trophyDelta,
                    opponentName: opponentNameSnapshot
                )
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

    // MARK: - LobbyOverlayDelegate

    func lobbyDidRequestReconnect(serverAddress: String) {
        network.connect(to: serverAddress)
        showToast("正在连接 \(serverAddress)…")
    }

    func lobbyDidRequestStartBot() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "bot"
        _ = network.send(.startBot(deck: deck, infiniteElixir: infiniteElixirEnabled, difficulty: botDifficulty))
    }

    func lobbyDidRequestQuickMatch() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "quick"
        _ = network.send(.quickMatch(deck: deck))
    }

    func lobbyDidRequestCreateRoom() {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.createRoom(deck: deck))
    }

    func lobbyDidRequestJoinRoom(code: String) {
        guard ensureDeckValid(), ensureConnected() else { return }
        lastRequestedMode = "room"
        _ = network.send(.joinRoom(roomCode: code, deck: deck))
    }

    func lobbyDidToggleInfiniteElixir() {
        infiniteElixirEnabled.toggle()
        ClientStorage.saveInfiniteElixir(infiniteElixirEnabled)
        lobbyOverlay.setInfiniteElixir(infiniteElixirEnabled)
        graphicsModal.setInfiniteElixir(infiniteElixirEnabled)
        showToast(infiniteElixirEnabled ? "人机无限圣水已开启" : "人机无限圣水已关闭")
    }

    func lobbyDidSelectBotDifficulty(_ difficulty: BotDifficulty) {
        botDifficulty = difficulty
        ClientStorage.saveBotDifficulty(difficulty)
        lobbyOverlay.setBotDifficulty(difficulty)
        showToast("人机难度已切换为：\(difficulty.displayName)")
    }

    func lobbyDidToggleMute() {
        toggleMuteAll()
    }

    func lobbyDidToggleSandboxPreview() {
        if inActiveMatch || inReplayMode {
            showToast("请先退出当前对局后再进入 3D 沙盒预览")
            return
        }
        setSandboxPreview(!inSandboxPreview)
    }

    func lobbyDidChangeDeck(_ newDeck: [CardId]) {
        self.deck = newDeck
    }

    func lobbyDidRequestRefreshReplays() {
        refreshReplays(showLoading: true)
    }

    func lobbyDidRequestWatchReplay(_ summary: ReplaySummary) {
        guard ensureConnected() else { return }
        activeReplayId = summary.id
        _ = network.send(.startReplay(replayId: summary.id, viewSide: 0))
    }

    func lobbyDidRequestReplayIntro() {
        guard !inSplash, !inActiveMatch, !inReplayMode else { return }
        startSplashSequence(isReplay: true)
    }

    func lobbyDidRequestOpenGraphicsSettings() {
        graphicsModal.present(
            with: graphicsSettings,
            serverAddress: network.serverAddress,
            infiniteElixir: infiniteElixirEnabled,
            trayTheme: trayTheme
        )
    }

    func lobbyDidEmitToast(_ message: String) {
        showToast(message)
    }

    // MARK: - ReplayControlBarDelegate

    func replayBarDidTogglePause() {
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
            rightCrownBadges.resetCounts()
            royalCenterCallout.hideImmediately()
            towerCrownBanner.hideImmediately()
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            _ = network.send(.startReplay(replayId: rid, viewSide: state.viewSide))
            return
        }
        _ = network.send(.replayControl(paused: !state.paused, speed: nil, viewSide: nil))
    }

    func replayBarDidSelectSpeed(_ speed: Int) {
        guard inReplayMode else { return }
        _ = network.send(.replayControl(paused: nil, speed: speed, viewSide: nil))
    }

    func replayBarDidFlipViewSide() {
        guard inReplayMode, let state = currentReplayState else { return }
        let nextSide: Side = (state.viewSide == 0) ? 1 : 0
        _ = network.send(.replayControl(paused: nil, speed: nil, viewSide: nextSide))
    }

    func replayBarDidRequestExit() {
        exitReplayToLobby(sendStop: true)
    }

    // MARK: - BattleHUDDelegate

    func battleHudDidToggleMute() {
        toggleMuteAll()
    }

    func battleHudDidOpenSettings() {
        graphicsModal.present(
            with: graphicsSettings,
            serverAddress: network.serverAddress,
            infiniteElixir: infiniteElixirEnabled,
            trayTheme: trayTheme
        )
    }

    func battleHudDidToggleInfiniteElixir() {
        guard inActiveMatch, currentMatchMode == .bot else { return }
        let nextState = !(snapshot?.infiniteElixir ?? infiniteElixirEnabled)
        infiniteElixirEnabled = nextState
        ClientStorage.saveInfiniteElixir(nextState)
        lobbyOverlay.setInfiniteElixir(nextState)
        graphicsModal.setInfiniteElixir(nextState)
        battleTopBar.setOpponentName(currentOpponentTitle, subtitle: nextState ? "无限圣水 ∞" : "摩登都市校园")
        _ = network.send(.setInfiniteElixir(enabled: nextState))
    }

    func battleHudDidRequestLeave() {
        if inReplayMode {
            exitReplayToLobby(sendStop: true)
        } else {
            returnToLobby(sendLeave: true)
        }
    }

    func battleHudDidSelectSlot(_ slotIndex: Int?) {
        selectedSlot = slotIndex
        if slotIndex == nil {
            activePreview = nil
        }
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        }
    }

    func battleHudDidDragSlot(_ slotIndex: Int, windowPoint: NSPoint) {
        guard inActiveMatch, let snap = snapshot, slotIndex >= 0, slotIndex < snap.hand.count else { return }
        isDraggingCard = true
        selectedSlot = slotIndex
        let cardId = snap.hand[slotIndex]
        if let root = window?.contentView {
            let rootPt = root.convert(windowPoint, from: nil)
            dragGhost.show(cardId: cardId, image: assets.cardImage(for: cardId), at: rootPt)
        }
        let arenaPt = arenaView.convert(windowPoint, from: nil)
        let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
        activePreview = DeployPreview(cardId: cardId, worldX: wx, worldY: wy)
        battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
    }

    func battleHudDidReleaseDrag(_ slotIndex: Int, windowPoint: NSPoint, didMoveAsDrag: Bool) {
        dragGhost.hide()
        let wasDragging = isDraggingCard || didMoveAsDrag
        isDraggingCard = false

        guard inActiveMatch, let snap = snapshot, slotIndex >= 0, slotIndex < snap.hand.count else {
            activePreview = nil
            return
        }

        if wasDragging {
            let dockRect = battleBottomBar.dockRectInWindow()
            if dockRect.contains(windowPoint) {
                // Dropped back inside card dock -> cancel
                selectedSlot = nil
                activePreview = nil
                battleBottomBar.update(snapshot: snap, selectedSlot: nil)
                return
            }
            let arenaPt = arenaView.convert(windowPoint, from: nil)
            let (wx, wy) = arenaView.screenToWorld(viewPoint: arenaPt)
            attemptPlayCard(slot: slotIndex, wx: wx, wy: wy)
        } else {
            // Short click -> toggle card selection for click-to-deploy
            toggleSlotSelection(slotIndex)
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

    // MARK: - Actions & Helpers

    private func toggleSlotSelection(_ slot: Int) {
        if selectedSlot == slot {
            selectedSlot = nil
            activePreview = nil
        } else {
            selectedSlot = slot
        }
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        }
    }

    private func cancelCardInteraction() {
        selectedSlot = nil
        activePreview = nil
        isDraggingCard = false
        dragGhost.hide()
        if let snap = snapshot {
            battleBottomBar.update(snapshot: snap, selectedSlot: nil)
        }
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

        // <16ms immediate client-side optimistic deploy ring before server round-trip
        let optimisticRadius = card.spell?.radius ?? card.trap?.triggerRadius ?? card.unit.map { $0.radius + 0.45 } ?? 1.15
        arenaView.addOptimisticDeployRing(wx: wx, wy: wy, radius: optimisticRadius, isMine: true)
        audio.playDeploy(cardId: cardId)
        _ = network.send(.playCard(slotIndex: slot, x: wx, y: wy))
        cancelCardInteraction()
    }

    private func updateBattleHUD(snap: GameStateSnapshot) {
        battleTopBar.update(snapshot: snap)
        let mySide = snap.mySide
        let myC = mySide < snap.crowns.count ? snap.crowns[mySide] : 0
        let enemyIdx = mySide == 0 ? 1 : 0
        let enemyC = enemyIdx < snap.crowns.count ? snap.crowns[enemyIdx] : 0
        rightCrownBadges.update(myCrowns: myC, enemyCrowns: enemyC)

        if inActiveMatch {
            battleBottomBar.update(snapshot: snap, selectedSlot: selectedSlot)
        }
        overtimeBorderView.setActive(snap.phase == .overtime)

        if snap.phase == .overtime && !announcedOvertime {
            announcedOvertime = true
            announcedThirty = true
            announcedEndingSoonRegular = true
            royalCenterCallout.showSuddenDeath()
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        } else if snap.doubleElixir && !announcedDouble && snap.phase != .overtime {
            announcedDouble = true
            royalCenterCallout.showSixtySecondsSequence()
            audio.playDoubleElixirGong()
            audio.playBgm(.overtime, restart: false, keepCurrentIfMissing: true)
        } else if snap.phase == .playing && !announcedThirty && snap.timeRemaining <= 30.0 && snap.timeRemaining > 12.0 {
            announcedThirty = true
            royalCenterCallout.showThirtySeconds()
        } else if snap.phase == .playing && !announcedEndingSoonRegular && snap.timeRemaining <= 12.0 && snap.timeRemaining > 10.2 {
            announcedEndingSoonRegular = true
            royalCenterCallout.showMatchEndingSoon()
        } else if snap.phase == .overtime && !announcedEndingSoonOvertime && snap.timeRemaining <= 12.0 && snap.timeRemaining > 10.2 {
            announcedEndingSoonOvertime = true
            royalCenterCallout.showMatchEndingSoon()
        }

        if snap.phase == .playing || snap.phase == .overtime {
            if lastCountdownPhase != snap.phase {
                lastCountdownPhase = snap.phase
                lastCountdownSecond = nil
            }
            let secLeft = Int(ceil(snap.timeRemaining))
            if secLeft >= 1 && secLeft <= 10 && lastCountdownSecond != secLeft {
                lastCountdownSecond = secLeft
                finalCountdownView.trigger(number: secLeft, isOvertime: snap.phase == .overtime)
                audio.playCountdownTick()
            } else if secLeft > 10 {
                lastCountdownSecond = nil
            }
        }
    }

    private func applyGraphicsSettings(_ settings: GraphicsQualitySettings) {
        arenaView.applyGraphicsSettings(settings)
        lobbyOverlay.applyGlassBlur(settings.glassBlur)
        graphicsModal.applyGlassBlur(settings.glassBlur)
        battleTopBar.applyGlassBlur(settings.glassBlur)
        battleBottomBar.applyGlassBlur(settings.glassBlur)
        replayControlBar.applyGlassBlur(settings.glassBlur)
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
                // Rebuild lobby 3D showcase towers with newly preloaded GLBs
                self.arenaView.resetMatchState()
                _ = self.audio.fadeInBgm(.lobby, duration: 0.9)
            }
        }
    }

    private func startSplashSequence(isReplay: Bool) {
        splashRunId += 1
        let myRun = splashRunId
        inSplash = true
        graphicsModal.dismiss()

        let progressState = SplashProgressState()
        activeSplashState = progressState
        let posterImg = assets.loadingSplashImage()
        splashOverlay.beginStage1Logo(posterImage: posterImg)

        let timing = audio.playSplashIntro { [weak self] in
            guard let self, self.splashRunId == myRun, self.inSplash else { return }
            self.splashOverlay.triggerBarkPunch()
        }

        // Background async warmup of all 14 GLB models + PNG cards + audio readiness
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

        // Stage 1 blackout -> Stage 2 key-art loading screen (~2.5s)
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
                // Smooth visual sweep during replay ceremony while honoring real readiness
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

        // Minimum Stage 2 ceremony duration (~4.9s total)
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.totalDurationMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash,
                  let state = self.activeSplashState else { return }
            state.minDurationDone = true
            self.tryCompleteSplash(runId: myRun)
        }

        // Safety deadline so slow/offline disk cannot trap splash indefinitely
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
            snapshot = nil
            setSandboxPreview(false)
            cancelCardInteraction()

            arenaView.resetMatchState()
            arenaView.setMySide(state.viewSide)

            lobbyOverlay.isHidden = true
            graphicsModal.dismiss()
            waitingModal.isHidden = true
            resultModal.hideAndReset()
            vsBannerView.hideImmediately()
            royalCenterCallout.hideImmediately()
            towerCrownBanner.hideImmediately()
            fightBannerSeq += 1
            matchEndSeq += 1
            battleBottomBar.resetState()
            battleBottomBar.isHidden = true
            rightCrownBadges.resetCounts()
            rightCrownBadges.isHidden = false
            disconnectWifiView.hide()
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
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
            battleTopBar.setReplayMode(true)
            battleTopBar.isHidden = false
            replayControlBar.isHidden = false
            audio.playBgm(.battle, restart: true)
            royalCenterCallout.showHeadline(title: "3D 战报回放", subtitle: "摩登都市校园", colorHex: 0xE879F9, duration: 1.6)
        }

        let prevSide = currentReplayState?.viewSide
        let prevEnded = currentReplayState?.ended ?? false
        currentReplayState = state
        activeReplayId = state.replayId
        currentMySide = state.viewSide
        if !entering, let prevSide, prevSide != state.viewSide {
            // Rebuild all 3D rigs & clear old-perspective stealth traps for the immediately following keyframe
            snapshot = nil
            arenaView.resetMatchState()
            arenaView.setMySide(state.viewSide)
        }
        replayControlBar.update(state: state)

        if state.ended && !prevEnded {
            overtimeBorderView.setActive(false)
            finalCountdownView.reset()
            royalCenterCallout.showHeadline(title: "战报回放已结束", colorHex: 0x4ADE80, duration: 2.0)
        }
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

        battleTopBar.isHidden = true
        battleBottomBar.isHidden = true
        battleBottomBar.resetState()
        rightCrownBadges.isHidden = true
        replayControlBar.isHidden = true
        vsBannerView.hideImmediately()
        royalCenterCallout.hideImmediately()
        towerCrownBanner.hideImmediately()
        fightBannerSeq += 1
        matchEndSeq += 1
        eventBanner.hide()
        disconnectWifiView.hide()
        overtimeBorderView.setActive(false)
        finalCountdownView.reset()
        flyingCrownOverlay.clearAll()
        lastCountdownSecond = nil
        lastCountdownPhase = nil

        lobbyOverlay.isHidden = false
        arenaView.resetMatchState()
        arenaView.setMySide(0)
        audio.playBgm(.lobby, restart: false)
    }

    private func refreshReplays(showLoading: Bool) {
        if showLoading {
            lobbyOverlay.updateReplays(nil, loading: true)
        }
        network.fetchReplays { [weak self] replays in
            self?.lobbyOverlay.updateReplays(replays, loading: false)
        }
    }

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
            case .crownExplosion: break // Handled exclusively by tiered onTowerDestroyed -> playTowerCollapse(isKing:)
            default: break
            }
        }
        while seenAudioVfxOrder.count > 400 {
            let old = seenAudioVfxOrder.removeFirst()
            seenAudioVfxIds.remove(old)
        }

        // Tower firing SFX detection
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

        // Tower shot impact SFX detection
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
        let sign = (mySide == 0) ? 1.0 : -1.0
        let norm = ((x / GameConstants.arenaWidth) * 2.0 - 1.0) * sign
        return Float(max(-0.42, min(0.42, norm * 0.42)))
    }

    private func resetCombatAudioState() {
        seenAudioVfxIds.removeAll()
        seenAudioVfxOrder.removeAll()
        prevTowerAttackAnim.removeAll()
        trackedTowerShots.removeAll()
    }

    private func handlePlayAgain() {
        matchEndSeq += 1
        resultModal.hideAndReset()
        if lastRequestedMode == "quick" {
            lobbyDidRequestQuickMatch()
        } else if lastRequestedMode == "room" {
            returnToLobby(sendLeave: true)
        } else {
            lobbyDidRequestStartBot()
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
        awaitingResumedSync = false
        snapshot = nil
        cancelCardInteraction()
        resetCombatAudioState()

        battleTopBar.isHidden = true
        battleBottomBar.isHidden = true
        battleBottomBar.resetState()
        rightCrownBadges.isHidden = true
        replayControlBar.isHidden = true
        graphicsModal.dismiss()
        waitingModal.isHidden = true
        resultModal.hideAndReset()
        vsBannerView.hideImmediately()
        royalCenterCallout.hideImmediately()
        towerCrownBanner.hideImmediately()
        fightBannerSeq += 1
        matchEndSeq += 1
        eventBanner.hide()
        disconnectWifiView.hide()
        overtimeBorderView.setActive(false)
        finalCountdownView.reset()
        flyingCrownOverlay.clearAll()
        lastCountdownSecond = nil
        lastCountdownPhase = nil
        setSandboxPreview(false)

        lobbyOverlay.isHidden = false
        arenaView.resetMatchState()
        arenaView.setMySide(0)
        audio.playBgm(.lobby, restart: false)
        if network.isConnected {
            refreshReplays(showLoading: false)
        }
    }

    private func setSandboxPreview(_ enabled: Bool) {
        inSandboxPreview = enabled
        arenaView.setPreviewOrbit(enabled)
        sandboxBar.isHidden = !enabled
        if !inActiveMatch && !inWaitingModal {
            lobbyOverlay.isHidden = enabled
        }
    }

    private func toggleMuteAll() {
        let muted = audio.toggleMute()
        lobbyOverlay.setMuted(muted)
        battleTopBar.setMuted(muted)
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

    private func showToast(_ text: String) {
        toastBanner.show(text: text, accentHex: 0x60A5FA, autoHideAfter: 2.0)
    }
}
