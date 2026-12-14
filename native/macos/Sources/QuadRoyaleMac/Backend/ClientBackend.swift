import Foundation

// MARK: - Backend -> Frontend Delegate Contract (Zero UI Framework Imports)

@MainActor
protocol ClientBackendDelegate: AnyObject {
    func backend(_ backend: ClientBackend, didUpdateUIState state: QuadUiState, baseScreen: QuadScreenKey?, waiting: Bool, modeModal: Bool, settingsModal: Bool, resultOverlay: Bool, toast: Bool, stateOnly: Bool)
    func backend(_ backend: ClientBackend, didBeginSplashRun runId: Int, isReplay: Bool)
    func backend(_ backend: ClientBackend, didTriggerSplashBark runId: Int)
    func backend(_ backend: ClientBackend, didBeginSplashBlackout runId: Int)
    func backend(_ backend: ClientBackend, didEnterSplashStage2 runId: Int, fraction: Double)
    func backend(_ backend: ClientBackend, didUpdateSplashFraction runId: Int, fraction: Double)
    func backend(_ backend: ClientBackend, didFinishSplash runId: Int, fadeOut: Bool, stopAudio: Bool)
    func backend(_ backend: ClientBackend, didResetArenaForSide side: Side)
    func backend(_ backend: ClientBackend, didApplyGraphicsSettings settings: GraphicsQualitySettings)
    func backendDidTriggerMatchStartSwoop(_ backend: ClientBackend)
    func backend(_ backend: ClientBackend, didAddDeployRingAt wx: Double, wy: Double, radius: Double, isMine: Bool)
    func backend(_ backend: ClientBackend, didTriggerDeployFloatAt wx: Double, wy: Double, cardName: String, cost: Int)
    func backend(_ backend: ClientBackend, didTriggerCameraShake intensity: Double, duration: Double)
    func backend(_ backend: ClientBackend, didSetOvertimeActive active: Bool)
    func backendDidClearFlyingCrowns(_ backend: ClientBackend)
    func backend(_ backend: ClientBackend, didSetPreviewOrbit enabled: Bool)
    func backend(_ backend: ClientBackend, didRequestFocusInput fieldKey: String)
    func backendDidBlurInput(_ backend: ClientBackend)
    func backend(_ backend: ClientBackend, didRequestCopyText text: String)
    func backend(_ backend: ClientBackend, didShowFallbackToast text: String, accentHex: UInt32, duration: TimeInterval)
}

// MARK: - Pure Backend Coordinator + Offline Sandbox Simulator

@MainActor
final class ClientBackend: NetworkClientDelegate {
    @MainActor
    private final class SplashProgressState {
        var glbLoaded: Int = 0
        var glbTotal: Int = GameConstants.allModelIds.count
        var assetsReady: Bool = false
        var stage2Shown: Bool = false
        var minDurationDone: Bool = false
        var finishing: Bool = false
    }

    private struct SandboxActor {
        let id: String
        let owner: Side
        let kind: UnitKind
        let name: String
        let layer: LayerType
        var x: Double
        var y: Double
        var hp: Double
        let maxHp: Double
        let radius: Double
        var facing: Double
        var speed: Double
        var phase: Double
        let targetY: Double
    }

    private struct SandboxBolt {
        let id: String
        let owner: Side
        let style: ProjectileStyle
        let startX: Double
        let startY: Double
        let targetX: Double
        let targetY: Double
        var progress: Double
        let speed: Double
        let radius: Double?
    }

    weak var delegate: ClientBackendDelegate?

    let config: LaunchConfig
    let assets: AssetRepository
    let audio: AudioEngine
    private let network: NetworkClient
    private let encyclopediaAll14: [EncyclopediaEntry] = EncyclopediaEntry.buildAll14()

    // Persisted preferences
    private(set) var deck: [CardId]
    private(set) var infiniteElixirEnabled: Bool
    private(set) var botDifficulty: BotDifficulty
    private(set) var graphicsSettings: GraphicsQualitySettings
    private(set) var trayTheme: BattleTrayTheme
    private(set) var playerRecord: PlayerRecord

    // Match & Lifecycle State
    private var lastRequestedMode: String = "bot"
    private(set) var currentMatchMode: MatchMode = .bot
    private(set) var currentOpponentTitle: String = "AI 指挥官 · 普通"
    private(set) var currentMySide: Side = 0
    private var fightBannerSeq: Int = 0
    private var matchEndSeq: Int = 0

    private(set) var inSplash: Bool = false
    private var splashRunId: Int = 0
    private var activeSplashState: SplashProgressState?

    private(set) var inActiveMatch: Bool = false
    private(set) var inReplayMode: Bool = false
    private(set) var inSandboxPreview: Bool = false
    private var inWaitingModal: Bool = false
    private var awaitingResumedSync: Bool = false

    private(set) var snapshot: GameStateSnapshot?
    private var showcaseSnapshot: GameStateSnapshot
    private var sandboxSnapshot: GameStateSnapshot
    private var sandboxActors: [SandboxActor] = []
    private var sandboxBolts: [SandboxBolt] = []
    private var sandboxVfx: [VfxEvent] = []
    private var sandboxTick: Int = 0
    private var sandboxFireSeq: Int = 0

    private var currentReplayState: ReplayStateMessage?
    private var activeReplayId: String?
    private(set) var selectedSlot: Int?

    // UI State Projections
    private var activeTab: String = "battle"
    private var modeModalOpen: Bool = false
    private var settingsModalOpen: Bool = false
    private(set) var resultModalOpen: Bool = false
    private var waitingCode: String = ""
    private var waitingSub: String = "正在校园对局池中寻找势均力敌的对手"
    private var selectedEncyCard: CardId = GameConstants.allCardIds.first ?? .wildDog
    private var roomCodeInput: String = ""
    private var serverInput: String
    private var focusedInputKey: String?
    private var cachedReplays: [ReplaySummary] = []

    private var toastText: String = ""
    private var toastExpiry: TimeInterval = 0
    private var centerTitle: String = ""
    private var centerColor: String = "#FFFFFF"
    private var centerSub: String = ""
    private var centerExpiry: TimeInterval = 0
    private var midfieldCrownCount: Int = 0
    private var midfieldCrownName: String = ""
    private var midfieldCrownExpiry: TimeInterval = 0
    private var opponentDisconnectedRem: Double?

    private var resultTitle: String = ""
    private var resultTitleColor: String = "#FACC15"
    private var resultSub: String = ""
    private var resultEnemyName: String = ""
    private var resultEnemySub: String = ""
    private var resultMySub: String = ""
    private var resultDeltaText: String = ""
    private var resultEnemyCrowns: Int = 0
    private var resultMyCrowns: Int = 0

    private var lastCountdownSecond: Int?
    private var lastCountdownPhase: MatchPhase?
    private var lastElixirFull: Bool = false
    private var handLastIds: [CardId?] = [nil, nil, nil, nil]
    private var handLastAffordable: [Bool] = [false, false, false, false]
    private var handCycleAnim: [Double] = [0, 0, 0, 0]
    private var handFlashAnim: [Double] = [0, 0, 0, 0]
    private var handDealAnim: [Double] = [0, 0, 0, 0]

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

    private var uiBundleLoadError: String?

    init(config: LaunchConfig) {
        let assetRepo = AssetRepository(publicRoot: config.assetsRoot)
        let savedMuted = ClientStorage.loadMuted()
        self.config = config
        self.assets = assetRepo
        self.audio = AudioEngine(assets: assetRepo, muted: savedMuted)
        self.deck = ClientStorage.loadDeck()
        self.infiniteElixirEnabled = ClientStorage.loadInfiniteElixir()
        self.botDifficulty = ClientStorage.loadBotDifficulty()
        self.graphicsSettings = ClientStorage.loadGraphicsSettings()
        self.trayTheme = ClientStorage.loadTrayTheme()
        self.playerRecord = ClientStorage.loadPlayerRecord()
        self.serverInput = config.serverAddress
        self.network = NetworkClient(
            serverAddress: config.serverAddress,
            sessionId: ClientStorage.loadOrCreateSessionId(),
            resumeToken: ClientStorage.loadResumeToken()
        )
        let showcase = GameConstants.makeLobbyShowcaseSnapshot()
        self.showcaseSnapshot = showcase
        self.sandboxSnapshot = showcase
        self.network.delegate = self
    }

    func start() {
        delegate?.backend(self, didApplyGraphicsSettings: graphicsSettings)
        emitUI(stateOnly: false)

        if let err = uiBundleLoadError {
            delegate?.backend(self, didShowFallbackToast: "UI 描述包加载异常：\(err)", accentHex: 0xEF4444, duration: 6.0)
        } else if assets.publicRoot == nil {
            delegate?.backend(self, didShowFallbackToast: "未找到 public/ 资产目录，已自动启用程序化 3D 模型与合成音效回退", accentHex: 0xF59E0B, duration: 4.5)
        }

        startSplashSequence(isReplay: false)
        network.connect(to: config.serverAddress)
    }

    func notifyUIBundleError(_ message: String) {
        uiBundleLoadError = message
    }

    func shutdown() {
        splashRunId += 1
        fightBannerSeq += 1
        matchEndSeq += 1
        inSplash = false
        activeSplashState = nil
        audio.shutdown()
        network.disconnect()
    }

    // MARK: - Scene Snapshot & Tick

    var isLiveOrReplayOrSandbox: Bool {
        inActiveMatch || inReplayMode || inSandboxPreview
    }

    var activeSceneSnapshot: GameStateSnapshot? {
        if inActiveMatch || inReplayMode {
            return snapshot
        }
        if inSandboxPreview {
            return sandboxSnapshot
        }
        return showcaseSnapshot
    }

    var selectedCardId: CardId? {
        guard inActiveMatch, let slot = selectedSlot, let snap = snapshot, slot >= 0, slot < snap.hand.count else {
            return nil
        }
        return snap.hand[slot]
    }

    func handCardId(at slot: Int) -> CardId? {
        guard inActiveMatch, let snap = snapshot, slot >= 0, slot < snap.hand.count else { return nil }
        return snap.hand[slot]
    }

    func stepFrame(dt: Double, now: TimeInterval) {
        if inSplash { return }

        var uiNeedsSync = false
        if !toastText.isEmpty && now >= toastExpiry {
            toastText = ""
            uiNeedsSync = true
        }
        if !centerTitle.isEmpty && now >= centerExpiry {
            centerTitle = ""
            centerSub = ""
            uiNeedsSync = true
        }
        if midfieldCrownCount > 0 && now >= midfieldCrownExpiry {
            midfieldCrownCount = 0
            uiNeedsSync = true
        }
        if let disc = opponentDisconnectedRem {
            let nextDisc = disc - dt
            opponentDisconnectedRem = nextDisc > 0 ? nextDisc : nil
            if Int(ceil(disc)) != Int(ceil(max(0, nextDisc))) {
                uiNeedsSync = true
            }
        }

        for idx in 0..<4 {
            if handCycleAnim[idx] > 0 {
                handCycleAnim[idx] = max(0, handCycleAnim[idx] - dt * 4.2)
                uiNeedsSync = true
            }
            if handFlashAnim[idx] > 0 {
                handFlashAnim[idx] = max(0, handFlashAnim[idx] - dt * 3.5)
                uiNeedsSync = true
            }
            if handDealAnim[idx] > 0 {
                handDealAnim[idx] = max(0, handDealAnim[idx] - dt * 2.5)
                uiNeedsSync = true
            }
        }

        if inSandboxPreview {
            stepSandboxSimulation(dt: dt)
        }

        if uiNeedsSync {
            emitUI(stateOnly: true)
        }
    }

    // MARK: - Offline Local Sandbox Engine (Pure Foundation)

    private func resetSandboxArena() {
        sandboxTick = 0
        sandboxActors = [
            SandboxActor(id: "sb_dog_l", owner: 0, kind: .wildDog, name: "校园野狗", layer: .ground, x: 4.0, y: 18.0, hp: 140, maxHp: 140, radius: 0.36, facing: -Double.pi * 0.5, speed: 1.85, phase: 0.2, targetY: 9.0),
            SandboxActor(id: "sb_jug_l", owner: 0, kind: .peJuggernaut, name: "体院重装生", layer: .ground, x: 4.5, y: 20.5, hp: 960, maxHp: 960, radius: 0.56, facing: -Double.pi * 0.5, speed: 0.95, phase: 0.5, targetY: 11.0),
            SandboxActor(id: "sb_drone_r", owner: 0, kind: .clubDrone, name: "社团无人机", layer: .air, x: 13.8, y: 19.0, hp: 220, maxHp: 220, radius: 0.44, facing: -Double.pi * 0.5, speed: 1.55, phase: 0.8, targetY: 11.5),
            SandboxActor(id: "sb_disco_e", owner: 1, kind: .discoZombie, name: "舞王僵尸", layer: .ground, x: 13.5, y: 12.0, hp: 580, maxHp: 580, radius: 0.50, facing: Double.pi * 0.5, speed: 1.05, phase: 0.1, targetY: 20.0),
            SandboxActor(id: "sb_arch_e", owner: 1, kind: .archerySenior, name: "射箭学姐", layer: .ground, x: 4.2, y: 11.0, hp: 260, maxHp: 260, radius: 0.38, facing: Double.pi * 0.5, speed: 1.15, phase: 0.6, targetY: 18.5)
        ]
        sandboxBolts = []
        sandboxVfx = []
        rebuildSandboxSnapshot()
    }

    private func triggerSandboxFire() {
        sandboxFireSeq += 1
        let seq = sandboxFireSeq
        sandboxActors.append(
            SandboxActor(
                id: "sb_fire_dog_\(seq)",
                owner: 0,
                kind: .rollerCharger,
                name: "轮滑冲锋犬",
                layer: .ground,
                x: 8.8,
                y: 21.5,
                hp: 420,
                maxHp: 420,
                radius: 0.44,
                facing: -Double.pi * 0.5,
                speed: 2.35,
                phase: 0.0,
                targetY: 8.5
            )
        )
        if sandboxActors.count > 12 {
            sandboxActors.removeFirst(sandboxActors.count - 12)
        }
        sandboxBolts.append(
            SandboxBolt(
                id: "sb_bolt_\(seq)a",
                owner: 0,
                style: .empPulse,
                startX: 4.0,
                startY: 23.0,
                targetX: 4.2,
                targetY: 11.5,
                progress: 0.0,
                speed: 1.35,
                radius: 2.8
            )
        )
        sandboxBolts.append(
            SandboxBolt(
                id: "sb_bolt_\(seq)b",
                owner: 1,
                style: .towerShot,
                startX: 14.0,
                startY: 8.0,
                targetX: 13.8,
                targetY: 17.5,
                progress: 0.0,
                speed: 1.65,
                radius: nil
            )
        )
        sandboxVfx.append(
            VfxEvent(
                id: "sb_emp_\(seq)",
                kind: .empBlast,
                x: 9.0,
                y: 15.0,
                radius: 2.8,
                text: nil,
                color: "#38BDF8",
                ttl: 0.55,
                maxTtl: 0.55,
                visibleTo: nil
            )
        )
        rebuildSandboxSnapshot()

        delegate?.backend(self, didAddDeployRingAt: 9.0, wy: 15.0, radius: 2.8, isMine: true)
        delegate?.backend(self, didTriggerDeployFloatAt: 9.0, wy: 15.0, cardName: "试火冲击波", cost: 4)
        delegate?.backend(self, didTriggerCameraShake: 0.28, duration: 0.24)
        audio.playDeploy(cardId: .empPulse)
        audio.playEmpBlast()
    }

    private func stepSandboxSimulation(dt: Double) {
        sandboxTick += 1
        for i in sandboxActors.indices {
            sandboxActors[i].phase += dt * 3.0
            let dir = (sandboxActors[i].owner == 0) ? -1.0 : 1.0
            sandboxActors[i].y += dir * sandboxActors[i].speed * dt
            if sandboxActors[i].owner == 0 && sandboxActors[i].y < 7.5 {
                sandboxActors[i].y = 22.0
            } else if sandboxActors[i].owner == 1 && sandboxActors[i].y > 23.5 {
                sandboxActors[i].y = 8.5
            }
        }

        var remainingBolts: [SandboxBolt] = []
        for var b in sandboxBolts {
            b.progress += b.speed * dt
            if b.progress < 1.0 {
                remainingBolts.append(b)
            } else {
                sandboxVfx.append(
                    VfxEvent(
                        id: "sb_hit_\(b.id)",
                        kind: b.style == .empPulse ? .empBlast : .summonBurst,
                        x: b.targetX,
                        y: b.targetY,
                        radius: b.radius ?? 1.2,
                        text: nil,
                        color: nil,
                        ttl: 0.42,
                        maxTtl: 0.42,
                        visibleTo: nil
                    )
                )
            }
        }
        sandboxBolts = remainingBolts

        sandboxVfx = sandboxVfx.compactMap { v in
            let nextTtl = v.ttl - dt
            guard nextTtl > 0 else { return nil }
            return VfxEvent(id: v.id, kind: v.kind, x: v.x, y: v.y, radius: v.radius, text: v.text, color: v.color, ttl: nextTtl, maxTtl: v.maxTtl, visibleTo: v.visibleTo)
        }

        rebuildSandboxSnapshot()
    }

    private func rebuildSandboxSnapshot() {
        let base = showcaseSnapshot
        let units: [UnitSnapshot] = sandboxActors.map { a in
            UnitSnapshot(
                id: a.id,
                owner: a.owner,
                kind: a.kind,
                name: a.name,
                layer: a.layer,
                x: a.x,
                y: a.y,
                hp: a.hp,
                maxHp: a.maxHp,
                radius: a.radius,
                facing: a.facing,
                charging: a.kind == .rollerCharger,
                chargeProgress: a.kind == .rollerCharger ? 1.0 : 0.0,
                attackAnim: 0,
                bitePhase: a.phase,
                dancePhase: a.kind == .discoZombie ? a.phase : 0,
                slowTimer: 0,
                stunTimer: 0,
                deployTimer: 0,
                maxDeployTime: 0.3,
                summonTimer: 0,
                tags: [],
                detectRadius: nil
            )
        }
        let projectiles: [ProjectileSnapshot] = sandboxBolts.map { b in
            let px = b.startX + (b.targetX - b.startX) * b.progress
            let py = b.startY + (b.targetY - b.startY) * b.progress
            return ProjectileSnapshot(id: b.id, owner: b.owner, style: b.style, x: px, y: py, targetX: b.targetX, targetY: b.targetY, progress: b.progress, radius: b.radius)
        }
        sandboxSnapshot = GameStateSnapshot(
            tick: sandboxTick,
            timeRemaining: 180,
            elapsed: Double(sandboxTick) / 60.0,
            phase: .playing,
            doubleElixir: false,
            infiniteElixir: true,
            mySide: 0,
            elixir: 10.0,
            maxElixir: 10.0,
            hand: base.hand,
            nextCard: base.nextCard,
            crowns: [0, 0],
            winner: nil,
            winReason: nil,
            towers: base.towers,
            units: units,
            traps: [],
            projectiles: projectiles,
            vfx: sandboxVfx
        )
    }

    // MARK: - Keyboard, Pointer & Deployment Actions

    func handleEscapeKey() -> Bool {
        if settingsModalOpen {
            settingsModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            emitUI(stateOnly: false)
            return true
        }
        if modeModalOpen {
            modeModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            emitUI(stateOnly: false)
            return true
        }
        if inReplayMode {
            exitReplayToLobby(sendStop: true)
            return true
        }
        if inSandboxPreview {
            setSandboxPreview(false)
            return true
        }
        if selectedSlot != nil {
            cancelCardInteraction()
            return true
        }
        return false
    }

    func handleSpaceKey() -> Bool {
        guard inReplayMode else { return false }
        replayTogglePause()
        return true
    }

    func handleDigitSlotKey(_ slot: Int) -> Bool {
        guard inActiveMatch && !inReplayMode && !resultModalOpen else { return false }
        toggleSlotSelection(slot)
        return true
    }

    func toggleSlotSelection(_ slot: Int) {
        if selectedSlot == slot {
            selectedSlot = nil
        } else {
            selectedSlot = slot
        }
        emitUI(stateOnly: true)
    }

    func setDraggingSlot(_ slot: Int) {
        selectedSlot = slot
        emitUI(stateOnly: true)
    }

    func cancelCardInteraction() {
        selectedSlot = nil
        emitUI(stateOnly: true)
    }

    func attemptPlayCard(slot: Int, wx: Double, wy: Double) {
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
        delegate?.backend(self, didAddDeployRingAt: wx, wy: wy, radius: optimisticRadius, isMine: true)
        audio.playDeploy(cardId: cardId)
        _ = network.send(.playCard(slotIndex: slot, x: wx, y: wy))
        cancelCardInteraction()
    }

    func handleTowerDestroyed(towerOwner: Side, role: TowerRole) {
        guard inActiveMatch || inReplayMode else { return }
        audio.playTowerCollapse(isKing: role == .king)
        let scorerIsMine = (towerOwner != currentMySide)
        let scorerSide = scorerIsMine ? currentMySide : (currentMySide == 0 ? 1 : 0)
        let snapCrowns = (snapshot.flatMap { scorerSide < $0.crowns.count ? $0.crowns[scorerSide] : nil }) ?? 1
        midfieldCrownCount = (role == .king) ? 3 : max(1, min(3, snapCrowns))
        midfieldCrownName = scorerIsMine ? "我方 · 校园指挥官" : currentOpponentTitle
        midfieldCrownExpiry = ProcessInfo.processInfo.systemUptime + 2.4
        emitUI(stateOnly: false)
    }

    func handleKingTowerWokeUp() {
        guard inActiveMatch || inReplayMode else { return }
        audio.playKingWake()
    }

    // MARK: - Input Sync & QuadActionId Dispatch

    func updateInputText(fieldKey: String, value: String) {
        if fieldKey == "room_code" {
            roomCodeInput = value
        } else if fieldKey == "server_addr" {
            serverInput = value
        }
        emitUI(stateOnly: true)
    }

    func submitInput(fieldKey: String, value: String) {
        if fieldKey == "room_code" {
            roomCodeInput = value
            dispatchAction(.joinRoom, param: nil, index: nil)
        } else if fieldKey == "server_addr" {
            serverInput = value
            dispatchAction(.applyServer, param: nil, index: nil)
        }
    }

    func endInputFocus() {
        focusedInputKey = nil
        emitUI(stateOnly: false)
    }

    func dispatchAction(_ action: QuadActionId, param: String?, index: Int?) {
        switch action {
        case .none:
            break

        case .switchTab:
            let nextTab = param ?? "battle"
            activeTab = nextTab
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            if nextTab == "replays" {
                refreshReplays(showLoading: false)
            }
            emitUI(stateOnly: false)

        case .openModeModal:
            modeModalOpen = true
            emitUI(stateOnly: false)

        case .closeModeModal:
            modeModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            emitUI(stateOnly: false)

        case .startBot:
            modeModalOpen = false
            startBotMatch()

        case .quickMatch:
            modeModalOpen = false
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
            emitUI(stateOnly: false)

        case .setBotDifficulty:
            if let p = param, let d = BotDifficulty(rawValue: p) {
                botDifficulty = d
                ClientStorage.saveBotDifficulty(d)
                showToast("人机难度已切换为：\(d.displayName)")
                emitUI(stateOnly: false)
            }

        case .createRoom:
            modeModalOpen = false
            startCreateRoom()

        case .joinRoom:
            let code = roomCodeInput.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            guard code.count == 4 else {
                showToast("请输入 4 位好友房号")
                return
            }
            modeModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            startJoinRoom(code: code)

        case .focusRoomCode:
            focusedInputKey = "room_code"
            emitUI(stateOnly: false)
            delegate?.backend(self, didRequestFocusInput: "room_code")

        case .focusServer:
            focusedInputKey = "server_addr"
            emitUI(stateOnly: false)
            delegate?.backend(self, didRequestFocusInput: "server_addr")

        case .applyServer:
            let addr = serverInput.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !addr.isEmpty else {
                showToast("请输入服务器地址，例如 127.0.0.1:3000")
                return
            }
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            ClientStorage.saveServerAddress(addr)
            network.connect(to: addr)
            showToast("正在连接 \(addr)…")
            emitUI(stateOnly: false)

        case .toggleInfiniteLobby:
            infiniteElixirEnabled.toggle()
            ClientStorage.saveInfiniteElixir(infiniteElixirEnabled)
            showToast(infiniteElixirEnabled ? "人机无限圣水已开启" : "人机无限圣水已关闭")
            emitUI(stateOnly: false)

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
            emitUI(stateOnly: false)

        case .resetDeck:
            deck = GameConstants.defaultDeck
            ClientStorage.saveDeck(deck)
            showToast("已恢复默认 8 张校园卡组")
            emitUI(stateOnly: false)

        case .selectEncyCard:
            if let raw = param, let cid = CardId(rawValue: raw) {
                selectedEncyCard = cid
                emitUI(stateOnly: false)
            }

        case .refreshReplays:
            refreshReplays(showLoading: true)

        case .watchReplay:
            guard let rid = param, let summary = cachedReplays.first(where: { $0.id == rid }) else {
                showToast("请先刷新战报列表")
                return
            }
            guard ensureConnected() else { return }
            _ = network.send(.startReplay(replayId: summary.id, viewSide: 0))

        case .replaySplash:
            settingsModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            startSplashSequence(isReplay: true)
            emitUI(stateOnly: false)

        case .openSettings:
            settingsModalOpen = true
            emitUI(stateOnly: false)

        case .closeSettings:
            settingsModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            emitUI(stateOnly: false)

        case .setGfxPreset:
            if let p = param, let preset = QualityPreset(rawValue: p) {
                let next = GraphicsQualitySettings.forPreset(preset)
                graphicsSettings = next
                applyGraphicsSettings(next)
                showToast("画质已切换：\(next.preset.displayName)")
                emitUI(stateOnly: false)
            }

        case .setGfxShadow:
            if let p = param, let sq = ShadowQuality(rawValue: p) {
                graphicsSettings.shadowQuality = sq
                graphicsSettings.preset = .custom
                applyGraphicsSettings(graphicsSettings)
                showToast("阴影画质：\(sq.displayName)")
                emitUI(stateOnly: false)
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
            emitUI(stateOnly: false)

        case .toggleGfxMsaa:
            graphicsSettings.antialias.toggle()
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast(graphicsSettings.antialias ? "抗锯齿 MSAA 已开启" : "抗锯齿 MSAA 已关闭")
            emitUI(stateOnly: false)

        case .toggleGfxParticles:
            graphicsSettings.particleDensity = (graphicsSettings.particleDensity == .full) ? .reduced : .full
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast("粒子特效：\(graphicsSettings.particleDensity.displayName)")
            emitUI(stateOnly: false)

        case .toggleGfxBlur:
            graphicsSettings.glassBlur.toggle()
            graphicsSettings.preset = .custom
            applyGraphicsSettings(graphicsSettings)
            showToast(graphicsSettings.glassBlur ? "磨砂玻璃已开启" : "磨砂玻璃已关闭")
            emitUI(stateOnly: false)

        case .setTrayTheme:
            if let p = param, let theme = BattleTrayTheme(rawValue: p) {
                trayTheme = theme
                ClientStorage.saveTrayTheme(theme)
                showToast("底栏托盘已切换：\(theme.displayName)")
                emitUI(stateOnly: false)
            }

        case .preview3d:
            settingsModalOpen = false
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            setSandboxPreview(!inSandboxPreview)

        case .copyLanUrl:
            let addr = network.latestServerInfo?.lanUrls?.first ?? "ws://\(network.serverAddress)"
            delegate?.backend(self, didRequestCopyText: addr)
            showToast("已复制联机地址：\(addr)")

        case .previewFire:
            triggerSandboxFire()

        case .previewReset:
            resetSandboxArena()
            delegate?.backend(self, didSetPreviewOrbit: true)
            showToast("视角已重置")

        case .previewBack:
            setSandboxPreview(false)

        case .cancelWaiting:
            _ = network.send(.cancelMatch)
            inWaitingModal = false
            emitUI(stateOnly: false)

        case .toggleMute:
            toggleMute()

        case .toggleInfiniteBattle:
            guard inActiveMatch, currentMatchMode == .bot else { return }
            let nextState = !(snapshot?.infiniteElixir ?? infiniteElixirEnabled)
            infiniteElixirEnabled = nextState
            ClientStorage.saveInfiniteElixir(nextState)
            _ = network.send(.setInfiniteElixir(enabled: nextState))
            showToast(nextState ? "人机无限圣水 ∞ 已开启" : "人机无限圣水已关闭")
            emitUI(stateOnly: false)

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
            resultModalOpen = false
            handlePlayAgain()

        case .backToLobby:
            resultModalOpen = false
            returnToLobby(sendLeave: true)

        case .modalBackdrop:
            if settingsModalOpen {
                settingsModalOpen = false
            } else if modeModalOpen {
                modeModalOpen = false
            }
            focusedInputKey = nil
            delegate?.backendDidBlurInput(self)
            emitUI(stateOnly: false)
        }
    }

    func toggleMute() {
        let muted = audio.toggleMute()
        showToast(muted ? "音频已静音" : "音频已开启")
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
        emitUI(stateOnly: false)
    }

    func networkClient(_ client: NetworkClient, didUpdateServerInfo info: ServerInfoResponse?) {
        emitUI(stateOnly: false)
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
                emitUI(stateOnly: false)
            }

        case .opponentStatus(let connected, let graceSeconds):
            if !connected {
                let sec = max(1, graceSeconds ?? 18.0)
                opponentDisconnectedRem = sec
                showCenterBanner(title: "对手网络波动", subtitle: "等待重连（\(Int(sec.rounded()))秒）", colorHex: "#F59E0B", duration: 3.0)
            } else {
                opponentDisconnectedRem = nil
                showToast("对手已重新连接")
                emitUI(stateOnly: false)
            }

        case .roomCreated(let roomCode):
            waitingCode = roomCode
            emitUI(stateOnly: false)

        case .matchWaiting(let mode, let roomCode):
            matchEndSeq += 1
            inWaitingModal = true
            modeModalOpen = false
            resultModalOpen = false
            setSandboxPreview(false)
            waitingCode = roomCode ?? ""
            if mode == .room {
                waitingSub = "将 4 位房间码分享给校园好友加入"
            } else {
                let hint = network.latestServerInfo?.lanUrls?.first
                waitingSub = hint.map { "联机地址：\($0)" } ?? "正在校园对局池中寻找势均力敌的对手"
            }
            emitUI(stateOnly: false)

        case .matchStarted(let mySide, let mode, _, let resumed):
            if inSplash {
                finishSplashImmediately(stopAudio: true)
            }
            inWaitingModal = false
            modeModalOpen = false
            settingsModalOpen = false
            resultModalOpen = false
            inReplayMode = false
            currentReplayState = nil
            activeReplayId = nil
            inActiveMatch = true
            currentMatchMode = mode
            currentMySide = mySide
            snapshot = nil
            opponentDisconnectedRem = nil
            midfieldCrownCount = 0
            setSandboxPreview(false)
            cancelCardInteraction()

            delegate?.backend(self, didResetArenaForSide: mySide)
            fightBannerSeq += 1
            matchEndSeq += 1
            delegate?.backend(self, didSetOvertimeActive: false)
            delegate?.backendDidClearFlyingCrowns(self)
            lastCountdownSecond = nil
            lastCountdownPhase = nil
            handLastIds = [nil, nil, nil, nil]
            handLastAffordable = [false, false, false, false]
            handCycleAnim = [0, 0, 0, 0]
            handFlashAnim = [0, 0, 0, 0]
            lastElixirFull = false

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
                emitUI(stateOnly: false)
            } else {
                awaitingResumedSync = false
                announcedDouble = false
                announcedThirty = false
                announcedEndingSoonRegular = false
                announcedEndingSoonOvertime = false
                announcedOvertime = false
                handDealAnim = [0.24, 0.36, 0.48, 0.60]
                delegate?.backendDidTriggerMatchStartSwoop(self)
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
            let updated = SnapshotCodec.applyStateDelta(prev: prev, delta: delta)
            applyAuthoritativeSnapshot(updated)

        case .replayState(let state):
            handleReplayState(state)

        case .playRejected(let reason):
            showToast(reason)

        case .matchEnded(let winner, let crowns, let reason):
            inActiveMatch = false
            cancelCardInteraction()
            delegate?.backend(self, didSetOvertimeActive: false)
            opponentDisconnectedRem = nil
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

            settingsModalOpen = false
            modeModalOpen = false
            fightBannerSeq += 1
            matchEndSeq += 1
            let endSeq = matchEndSeq
            let opponentNameSnapshot = currentOpponentTitle
            snapshot = nil

            resultTitle = isDraw ? "平局" : (didWin ? "胜利!" : "惜败")
            resultTitleColor = isDraw ? "#93C5FD" : (didWin ? "#FFE24D" : "#FB7185")
            resultSub = reason.isEmpty ? "对局已结算" : reason
            resultEnemyName = opponentNameSnapshot
            resultEnemySub = "\(enemyCrowns) 皇冠"
            resultMySub = "\(myCrowns) 皇冠"
            resultDeltaText = trophyDelta >= 0 ? "+\(trophyDelta)" : "\(trophyDelta)"
            resultEnemyCrowns = enemyCrowns
            resultMyCrowns = myCrowns

            showCenterBanner(title: "比赛结束!", subtitle: "", colorHex: "#FACC15", duration: 0.72)
            audio.playEnd(win: didWin)

            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 650_000_000)
                guard let self,
                      self.matchEndSeq == endSeq,
                      !self.inActiveMatch,
                      !self.inWaitingModal,
                      !self.inReplayMode else { return }
                self.centerTitle = ""
                self.centerSub = ""
                self.resultModalOpen = true
                self.emitUI(stateOnly: false)

                for idx in 0..<max(0, min(3, myCrowns)) {
                    self.audio.playCrownStamp(index: idx)
                    if idx < 2 {
                        try? await Task.sleep(nanoseconds: 140_000_000)
                    }
                    guard self.matchEndSeq == endSeq, self.resultModalOpen else { return }
                }
            }

        case .error(let msg):
            showToast(msg)
        }
    }

    // MARK: - Splash Warmup Coordination

    func reportSplashAssetProgress(runId: Int, loaded: Int, total: Int) {
        guard splashRunId == runId, inSplash, let state = activeSplashState else { return }
        state.glbLoaded = loaded
        state.glbTotal = total
        if state.stage2Shown {
            delegate?.backend(self, didUpdateSplashFraction: runId, fraction: computeSplashProgressFraction(state))
        }
    }

    func reportSplashAssetsReady(runId: Int) {
        guard splashRunId == runId, let state = activeSplashState else { return }
        audio.ensureReady()
        state.assetsReady = true
        if state.stage2Shown {
            delegate?.backend(self, didUpdateSplashFraction: runId, fraction: 1.0)
        }
        tryCompleteSplash(runId: runId)
    }

    func confirmSplashFadeCompleted(runId: Int) {
        guard splashRunId == runId else { return }
        inSplash = false
        activeSplashState = nil
        if !inActiveMatch && !inReplayMode {
            delegate?.backend(self, didResetArenaForSide: 0)
            _ = audio.fadeInBgm(.lobby, duration: 0.9)
        }
        emitUI(stateOnly: false)
    }

    private func computeSplashProgressFraction(_ state: SplashProgressState) -> Double {
        if state.assetsReady { return 1.0 }
        let total = max(1, state.glbTotal)
        let loaded = min(total, state.glbLoaded)
        return min(0.95, (Double(loaded) / Double(total)) * 0.85)
    }

    private func tryCompleteSplash(runId: Int) {
        guard splashRunId == runId, inSplash, let state = activeSplashState, !state.finishing else { return }
        guard state.minDurationDone && state.assetsReady else { return }
        state.finishing = true
        delegate?.backend(self, didUpdateSplashFraction: runId, fraction: 1.0)
        delegate?.backend(self, didFinishSplash: runId, fadeOut: true, stopAudio: false)
    }

    private func startSplashSequence(isReplay: Bool) {
        splashRunId += 1
        let myRun = splashRunId
        inSplash = true
        settingsModalOpen = false
        modeModalOpen = false
        activeSplashState = SplashProgressState()

        delegate?.backend(self, didBeginSplashRun: myRun, isReplay: isReplay)

        let timing = audio.playSplashIntro { [weak self] in
            guard let self, self.splashRunId == myRun, self.inSplash else { return }
            self.delegate?.backend(self, didTriggerSplashBark: myRun)
        }

        let blackoutMs = max(900, timing.stage1CutMs - 260)
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(blackoutMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash else { return }
            self.delegate?.backend(self, didBeginSplashBlackout: myRun)
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.stage1CutMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash, let state = self.activeSplashState else { return }
            state.stage2Shown = true
            if isReplay {
                self.delegate?.backend(self, didEnterSplashStage2: myRun, fraction: 0.08)
                let steps = 12
                let stage2Ms = max(800, timing.totalDurationMs - timing.stage1CutMs - 250)
                let stepNs = UInt64(stage2Ms / steps) * 1_000_000
                for step in 1...steps {
                    try? await Task.sleep(nanoseconds: stepNs)
                    guard self.splashRunId == myRun, self.inSplash, let st = self.activeSplashState, !st.finishing else { return }
                    let pct = min(0.98, 0.08 + (Double(step) / Double(steps)) * 0.90)
                    self.delegate?.backend(self, didUpdateSplashFraction: myRun, fraction: pct)
                }
            } else {
                let f = self.computeSplashProgressFraction(state)
                self.delegate?.backend(self, didEnterSplashStage2: myRun, fraction: max(0.08, f))
            }
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.totalDurationMs) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash, let state = self.activeSplashState else { return }
            state.minDurationDone = true
            self.tryCompleteSplash(runId: myRun)
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(timing.totalDurationMs + 4000) * 1_000_000)
            guard let self, self.splashRunId == myRun, self.inSplash, let state = self.activeSplashState else { return }
            state.assetsReady = true
            state.minDurationDone = true
            self.tryCompleteSplash(runId: myRun)
        }
    }

    private func finishSplashImmediately(stopAudio: Bool) {
        let finishedRun = splashRunId
        splashRunId += 1
        inSplash = false
        activeSplashState = nil
        if stopAudio {
            audio.stopSplashIntro()
        }
        delegate?.backend(self, didFinishSplash: finishedRun, fadeOut: false, stopAudio: stopAudio)
    }

    // MARK: - Private Match, Replay & UI Projection Helpers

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

    private func updateBattleHUD(snap: GameStateSnapshot) {
        delegate?.backend(self, didSetOvertimeActive: snap.phase == .overtime)

        let isInf = snap.infiniteElixir ?? false
        let isFull = !isInf && snap.elixir >= 9.95
        if isFull && !lastElixirFull && inActiveMatch {
            audio.playElixirFull()
        }
        lastElixirFull = isFull

        if inActiveMatch {
            for idx in 0..<min(4, snap.hand.count) {
                let cid = snap.hand[idx]
                let card = CardCatalog.card(for: cid)
                let affordable = isInf || (snap.elixir + 1e-4 >= Double(card.cost))
                if let prevId = handLastIds[idx], prevId != cid {
                    handCycleAnim[idx] = 1.0
                    audio.playCardCycle()
                } else if handLastIds[idx] == cid && !handLastAffordable[idx] && affordable {
                    handFlashAnim[idx] = 1.0
                    audio.playCardReady()
                }
                handLastIds[idx] = cid
                handLastAffordable[idx] = affordable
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

        emitUI(stateOnly: false)
    }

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
            delegate?.backend(self, didResetArenaForSide: state.viewSide)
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

    private func handleReplayState(_ state: ReplayStateMessage) {
        let entering = !inReplayMode
        if entering {
            inReplayMode = true
            inActiveMatch = false
            inWaitingModal = false
            modeModalOpen = false
            settingsModalOpen = false
            resultModalOpen = false
            snapshot = nil
            setSandboxPreview(false)
            cancelCardInteraction()

            delegate?.backend(self, didResetArenaForSide: state.viewSide)
            fightBannerSeq += 1
            matchEndSeq += 1
            delegate?.backend(self, didSetOvertimeActive: false)
            delegate?.backendDidClearFlyingCrowns(self)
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
            delegate?.backend(self, didResetArenaForSide: state.viewSide)
        }
        if state.ended && !prevEnded {
            delegate?.backend(self, didSetOvertimeActive: false)
            showToast("战报回放已结束")
        }
        emitUI(stateOnly: false)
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
        delegate?.backend(self, didSetOvertimeActive: false)
        delegate?.backendDidClearFlyingCrowns(self)
        lastCountdownSecond = nil
        lastCountdownPhase = nil

        delegate?.backend(self, didResetArenaForSide: 0)
        audio.playBgm(.lobby, restart: false)
        emitUI(stateOnly: false)
    }

    private func refreshReplays(showLoading: Bool) {
        if showLoading {
            showToast("正在加载战报列表…")
        }
        network.fetchReplays { [weak self] replays in
            guard let self else { return }
            self.cachedReplays = replays ?? []
            self.emitUI(stateOnly: false)
        }
    }

    private func handlePlayAgain() {
        matchEndSeq += 1
        resultModalOpen = false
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
        modeModalOpen = false
        settingsModalOpen = false
        resultModalOpen = false
        focusedInputKey = nil
        delegate?.backendDidBlurInput(self)
        awaitingResumedSync = false
        snapshot = nil
        opponentDisconnectedRem = nil
        midfieldCrownCount = 0
        centerTitle = ""
        centerSub = ""
        cancelCardInteraction()
        resetCombatAudioState()

        fightBannerSeq += 1
        matchEndSeq += 1
        delegate?.backend(self, didSetOvertimeActive: false)
        delegate?.backendDidClearFlyingCrowns(self)
        lastCountdownSecond = nil
        lastCountdownPhase = nil
        setSandboxPreview(false)

        delegate?.backend(self, didResetArenaForSide: 0)
        audio.playBgm(.lobby, restart: false)
        emitUI(stateOnly: false)
        if network.isConnected {
            refreshReplays(showLoading: false)
        }
    }

    private func setSandboxPreview(_ enabled: Bool) {
        inSandboxPreview = enabled
        if enabled {
            resetSandboxArena()
        }
        delegate?.backend(self, didSetPreviewOrbit: enabled)
        emitUI(stateOnly: false)
    }

    private func applyGraphicsSettings(_ settings: GraphicsQualitySettings) {
        ClientStorage.saveGraphicsSettings(settings)
        delegate?.backend(self, didApplyGraphicsSettings: settings)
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
                audio.playTowerFire(role: t.role, pan: arenaXToPan(x: t.x, mySide: snap.mySide), isMine: t.owner == snap.mySide)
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
                trackedTowerShots[p.id] = TrackedTowerShot(role: nearestRole, owner: p.owner, lastProgress: p.progress, targetX: p.targetX)
            }
        }
        for (id, shot) in trackedTowerShots where !activeShots.contains(id) {
            trackedTowerShots.removeValue(forKey: id)
            if shot.lastProgress >= 0.4 {
                audio.playTowerHit(role: shot.role, pan: arenaXToPan(x: shot.targetX, mySide: snap.mySide), isMine: shot.owner == snap.mySide)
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
        centerTitle = title
        centerSub = subtitle
        centerColor = colorHex
        centerExpiry = ProcessInfo.processInfo.systemUptime + duration
        emitUI(stateOnly: false)
    }

    private func showToast(_ text: String) {
        if inSplash || uiBundleLoadError != nil {
            delegate?.backend(self, didShowFallbackToast: text, accentHex: 0x60A5FA, duration: 2.0)
            return
        }
        toastText = text
        toastExpiry = ProcessInfo.processInfo.systemUptime + 2.0
        emitUI(stateOnly: false)
    }

    private func makeProjectionContext() -> UIProjectionContext {
        UIProjectionContext(
            inSplash: inSplash,
            inActiveMatch: inActiveMatch,
            inReplayMode: inReplayMode,
            inSandboxPreview: inSandboxPreview,
            inWaitingModal: inWaitingModal,
            modeModalOpen: modeModalOpen,
            settingsModalOpen: settingsModalOpen,
            resultModalOpen: resultModalOpen,
            currentMatchMode: currentMatchMode,
            currentMySide: currentMySide,
            currentOpponentTitle: currentOpponentTitle,
            activeTab: activeTab,
            focusedInputKey: focusedInputKey,
            roomCodeInput: roomCodeInput,
            serverInput: serverInput,
            waitingCode: waitingCode,
            waitingSub: waitingSub,
            toastText: toastText,
            centerTitle: centerTitle,
            centerColor: centerColor,
            centerSub: centerSub,
            midfieldCrownCount: midfieldCrownCount,
            midfieldCrownName: midfieldCrownName,
            opponentDisconnectedRem: opponentDisconnectedRem,
            resultTitle: resultTitle,
            resultTitleColor: resultTitleColor,
            resultSub: resultSub,
            resultEnemyName: resultEnemyName,
            resultEnemySub: resultEnemySub,
            resultMySub: resultMySub,
            resultDeltaText: resultDeltaText,
            resultEnemyCrowns: resultEnemyCrowns,
            resultMyCrowns: resultMyCrowns,
            deck: deck,
            selectedEncyCard: selectedEncyCard,
            selectedSlot: selectedSlot,
            infiniteElixirEnabled: infiniteElixirEnabled,
            botDifficulty: botDifficulty,
            graphicsSettings: graphicsSettings,
            trayTheme: trayTheme,
            playerRecord: playerRecord,
            isMuted: audio.isMuted,
            isConnected: network.isConnected,
            isReconnecting: network.isReconnecting,
            reconnectAttempt: network.reconnectAttempt,
            serverAddress: network.serverAddress,
            serverInfo: network.latestServerInfo,
            snapshot: snapshot,
            replayState: currentReplayState,
            cachedReplays: cachedReplays,
            handCycleAnim: handCycleAnim,
            handFlashAnim: handFlashAnim,
            handDealAnim: handDealAnim,
            encyclopediaAll14: encyclopediaAll14
        )
    }

    private func emitUI(stateOnly: Bool) {
        let ctx = makeProjectionContext()
        let state = UIStateProjector.project(ctx: ctx)
        let baseScreen = UIStateProjector.activeBaseScreen(ctx: ctx)
        delegate?.backend(
            self,
            didUpdateUIState: state,
            baseScreen: baseScreen,
            waiting: inWaitingModal,
            modeModal: modeModalOpen,
            settingsModal: settingsModalOpen,
            resultOverlay: resultModalOpen,
            toast: !toastText.isEmpty && !inSplash,
            stateOnly: stateOnly
        )
    }
}
