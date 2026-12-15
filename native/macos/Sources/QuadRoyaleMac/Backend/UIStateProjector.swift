import Foundation

// MARK: - Backend-Owned QuadUI Projection Types (Zero UI Framework Imports)

public enum QuadRepeatKey: String, Codable, Sendable {
    case deck
    case allCards
    case hand
    case replays
    case encySpecs
}

public struct QuadUiRepeatItem: Sendable {
    public let id: String
    public let label: String
    public let sub: String?
    public let art: String?
    public let cost: Double?
    public let rarity: String?
    public let selected: Bool?
    public let disabled: Bool?
    public let curtain: Double?
    public let badge: String?
    public let hotkey: String?
    public let cycleSlide: Double?
    public let dealDelay: Double?
    public let readyFlash: Double?
    public let action: String?
    public let param: String?

    public init(
        id: String,
        label: String,
        sub: String? = nil,
        art: String? = nil,
        cost: Double? = nil,
        rarity: String? = nil,
        selected: Bool? = nil,
        disabled: Bool? = nil,
        curtain: Double? = nil,
        badge: String? = nil,
        hotkey: String? = nil,
        cycleSlide: Double? = nil,
        dealDelay: Double? = nil,
        readyFlash: Double? = nil,
        action: String? = nil,
        param: String? = nil
    ) {
        self.id = id
        self.label = label
        self.sub = sub
        self.art = art
        self.cost = cost
        self.rarity = rarity
        self.selected = selected
        self.disabled = disabled
        self.curtain = curtain
        self.badge = badge
        self.hotkey = hotkey
        self.cycleSlide = cycleSlide
        self.dealDelay = dealDelay
        self.readyFlash = readyFlash
        self.action = action
        self.param = param
    }
}

public struct QuadUiState: Sendable {
    public var flags: [String: Bool]
    public var strings: [String: String]
    public var numbers: [String: Double]
    public var lists: [QuadRepeatKey: [QuadUiRepeatItem]]

    public init(
        flags: [String: Bool] = [:],
        strings: [String: String] = [:],
        numbers: [String: Double] = [:],
        lists: [QuadRepeatKey: [QuadUiRepeatItem]] = [:]
    ) {
        self.flags = flags
        self.strings = strings
        self.numbers = numbers
        self.lists = lists
    }
}

struct UIProjectionContext: Sendable {
    let inSplash: Bool
    let inActiveMatch: Bool
    let inReplayMode: Bool
    let inSandboxPreview: Bool
    let inWaitingModal: Bool
    let modeModalOpen: Bool
    let settingsModalOpen: Bool
    let resultModalOpen: Bool
    let currentMatchMode: MatchMode
    let currentMySide: Side
    let currentOpponentTitle: String
    let activeTab: String
    let focusedInputKey: String?
    let roomCodeInput: String
    let serverInput: String
    let waitingCode: String
    let waitingSub: String
    let toastText: String
    let centerTitle: String
    let centerColor: String
    let centerSub: String
    let midfieldCrownCount: Int
    let midfieldCrownName: String
    let opponentDisconnectedRem: Double?
    let resultTitle: String
    let resultTitleColor: String
    let resultSub: String
    let resultEnemyName: String
    let resultEnemySub: String
    let resultMySub: String
    let resultDeltaText: String
    let resultEnemyCrowns: Int
    let resultMyCrowns: Int

    let deck: [CardId]
    let selectedEncyCard: CardId
    let selectedSlot: Int?
    let infiniteElixirEnabled: Bool
    let botDifficulty: BotDifficulty
    let graphicsSettings: GraphicsQualitySettings
    let trayTheme: BattleTrayTheme
    let playerRecord: PlayerRecord
    let isMuted: Bool

    let isConnected: Bool
    let isReconnecting: Bool
    let reconnectAttempt: Int
    let serverAddress: String
    let serverInfo: ServerInfoResponse?

    let snapshot: GameStateSnapshot?
    let replayState: ReplayStateMessage?
    let cachedReplays: [ReplaySummary]
    let handCycleAnim: [Double]
    let handFlashAnim: [Double]
    let handDealAnim: [Double]
    let encyclopediaAll14: [EncyclopediaEntry]
}

enum UIStateProjector {
    static func activeBaseScreen(ctx: UIProjectionContext) -> QuadScreenKey? {
        if ctx.inReplayMode { return .replayHud }
        if ctx.inSandboxPreview { return .sandboxHud }
        if ctx.inActiveMatch || ctx.resultModalOpen { return .battleHud }
        if ctx.inWaitingModal { return nil }
        switch ctx.activeTab {
        case "deck": return .lobbyDeck
        case "ency": return .lobbyEncy
        case "replays": return .lobbyReplays
        default: return .lobbyBattle
        }
    }

    static func project(ctx: UIProjectionContext) -> QuadUiState {
        let inLobby = !ctx.inActiveMatch && !ctx.inReplayMode && !ctx.inSandboxPreview
        let snap = ctx.snapshot
        let isBotMatch = (ctx.currentMatchMode == .bot)
        let isOvertime = (snap?.phase == .overtime)
        let isDouble = (snap?.doubleElixir ?? false) || isOvertime
        let isInf = snap?.infiniteElixir ?? false
        let elixir = snap?.elixir ?? 5.0
        let elixirFullPulse = !isInf && elixir >= 9.95

        let mySide = snap?.mySide ?? ctx.currentMySide
        let enemySide = (mySide == 0) ? 1 : 0
        let myCrownCount = (mySide < (snap?.crowns.count ?? 0)) ? snap!.crowns[mySide] : 0
        let enemyCrownCount = (enemySide < (snap?.crowns.count ?? 0)) ? snap!.crowns[enemySide] : 0

        let flags: [String: Bool] = [
            "inLobby": inLobby,
            "lobby3dActive": true,
            "isBotMatch": isBotMatch,
            "doubleElixir": isDouble,
            "elixirFullPulse": elixirFullPulse,
            "opponentDisconnected": (ctx.opponentDisconnectedRem ?? 0) > 0,
            "showCenterBanner": !ctx.centerTitle.isEmpty,
            "showMidfieldCrownRow": ctx.midfieldCrownCount > 0,
            "midCrown0": ctx.midfieldCrownCount >= 1,
            "midCrown1": ctx.midfieldCrownCount >= 2,
            "midCrown2": ctx.midfieldCrownCount >= 3,
            "focusRoomCode": ctx.focusedInputKey == "room_code",
            "focusServer": ctx.focusedInputKey == "server_addr",
            "hasToast": !ctx.toastText.isEmpty && !ctx.inSplash,
            "hasWaitingCode": !ctx.waitingCode.isEmpty,
            "hasReplays": !ctx.cachedReplays.isEmpty,
            "modeModalOpen": ctx.modeModalOpen,
            "settingsModalOpen": ctx.settingsModalOpen,
            "showServerConfig": inLobby,
            "showResultRibbons": ctx.resultModalOpen,
            "enemyCrown0": ctx.resultEnemyCrowns >= 1,
            "enemyCrown1": ctx.resultEnemyCrowns >= 2,
            "enemyCrown2": ctx.resultEnemyCrowns >= 3,
            "myCrown0": ctx.resultMyCrowns >= 1,
            "myCrown1": ctx.resultMyCrowns >= 2,
            "myCrown2": ctx.resultMyCrowns >= 3,
            "myCrownBurst0": ctx.resultMyCrowns > ctx.resultEnemyCrowns && ctx.resultMyCrowns >= 1,
            "myCrownBurst1": ctx.resultMyCrowns > ctx.resultEnemyCrowns && ctx.resultMyCrowns >= 2,
            "myCrownBurst2": ctx.resultMyCrowns > ctx.resultEnemyCrowns && ctx.resultMyCrowns >= 3
        ]

        let onlinePlayers = ctx.serverInfo?.onlinePlayers ?? 1
        let onlineText: String
        if ctx.isConnected {
            onlineText = "在线 · \(onlinePlayers)人"
        } else if ctx.isReconnecting {
            onlineText = "重连(\(ctx.reconnectAttempt))"
        } else {
            onlineText = "离线"
        }

        let avgCost: Double = ctx.deck.isEmpty
            ? 0
            : Double(ctx.deck.reduce(0) { $0 + CardCatalog.card(for: $1).cost }) / Double(ctx.deck.count)
        let encyCard = CardCatalog.card(for: ctx.selectedEncyCard)
        let encyEntry = ctx.encyclopediaAll14.first(where: { $0.cardId == ctx.selectedEncyCard })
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

        let nextCid = snap?.nextCard ?? ctx.deck.first ?? .wildDog
        let nextCard = CardCatalog.card(for: nextCid)

        let repTick = Double(ctx.replayState?.tick ?? 0)
        let repTotal = Double(max(1, ctx.replayState?.totalTicks ?? 1))
        let repCurSec = Int(repTick / 20.0)
        let repTotSec = Int(repTotal / 20.0)

        let lanAddr = ctx.serverInfo?.lanUrls?.first ?? "ws://\(ctx.serverAddress)"
        let xpProgress = ctx.playerRecord.totalCrowns % 6

        // V2 Royal Quests / Crown Chest Bindings
        let totalMatches = ctx.playerRecord.wins + ctx.playerRecord.losses + ctx.playerRecord.draws
        let winRateRatio = totalMatches > 0
            ? min(1.0, max(0.0, Double(ctx.playerRecord.wins) / Double(totalMatches)))
            : 0.0
        let crownChestCycle = ctx.playerRecord.totalCrowns % 10
        let crownChestRatio = Double(crownChestCycle) / 10.0
        let crownChestText = "\(crownChestCycle) / 10 皇冠"

        let strings: [String: String] = [
            "playerName": "校园指挥官",
            "level": "\(ctx.playerRecord.level)",
            "xpText": "\(xpProgress)/6",
            "trophiesText": "\(ctx.playerRecord.trophies)",
            "crownsTotalText": "\(ctx.playerRecord.totalCrowns)",
            "crownChestText": crownChestText,
            "recordSummary": "\(ctx.playerRecord.wins)胜 \(ctx.playerRecord.losses)负 \(ctx.playerRecord.draws)平",
            "onlineText": onlineText,
            "battleModeSub": "人机 \(ctx.botDifficulty.displayName) · 1v1 校园",
            "botDiffLabel": ctx.botDifficulty.displayName,
            "diffEasyVariant": ctx.botDifficulty == .easy ? "blue" : "steel",
            "diffNormalVariant": ctx.botDifficulty == .normal ? "blue" : "steel",
            "diffHardVariant": ctx.botDifficulty == .hard ? "blue" : "steel",
            "roomCodeInput": ctx.roomCodeInput,
            "serverInput": ctx.serverInput,
            "lanInfoText": "局域网联机：\(lanAddr) · 在线 \(onlinePlayers) 人",
            "infVariant": ctx.infiniteElixirEnabled ? "green" : "steel",
            "infLabel": ctx.infiniteElixirEnabled ? "开启" : "关闭",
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
            "gfxUltraVariant": ctx.graphicsSettings.preset == .ultra ? "blue" : "steel",
            "gfxHighVariant": ctx.graphicsSettings.preset == .high ? "blue" : "steel",
            "gfxMediumVariant": ctx.graphicsSettings.preset == .medium ? "blue" : "steel",
            "gfxLowVariant": ctx.graphicsSettings.preset == .low ? "blue" : "steel",
            "shHighVariant": ctx.graphicsSettings.shadowQuality == .high ? "blue" : "steel",
            "shMedVariant": ctx.graphicsSettings.shadowQuality == .medium ? "blue" : "steel",
            "shOffVariant": ctx.graphicsSettings.shadowQuality == .off ? "blue" : "steel",
            "scHighVariant": ctx.graphicsSettings.renderScale >= 1.85 ? "blue" : "steel",
            "scMedVariant": (ctx.graphicsSettings.renderScale >= 1.25 && ctx.graphicsSettings.renderScale < 1.85) ? "blue" : "steel",
            "scLowVariant": ctx.graphicsSettings.renderScale < 1.25 ? "blue" : "steel",
            "msaaVariant": ctx.graphicsSettings.antialias ? "green" : "steel",
            "msaaLabel": ctx.graphicsSettings.antialias ? "开启" : "关闭",
            "particlesVariant": ctx.graphicsSettings.particleDensity == .full ? "green" : "steel",
            "particlesLabel": ctx.graphicsSettings.particleDensity == .full ? "全特效" : "精简",
            "trayTheme": ctx.trayTheme.rawValue,
            "trayWoodVariant": ctx.trayTheme == .wood ? "gold" : "steel",
            "trayRoyalVariant": ctx.trayTheme == .royal ? "gold" : "steel",
            "trayObsidianVariant": ctx.trayTheme == .obsidian ? "gold" : "steel",
            "waitingTitle": ctx.waitingCode.isEmpty ? "正在匹配校园对手…" : "好友房间等待加入",
            "waitingCode": ctx.waitingCode,
            "waitingSub": ctx.waitingSub,
            "waitingTip": "提示：可在设置中切换 经典橡木 / 皇家钴蓝 / 曜石金边 对战托盘",
            "enemyName": ctx.currentOpponentTitle,
            "muteIcon": ctx.isMuted ? "volume_off" : "volume_on",
            "battleInfVariant": isInf ? "green" : "dark_pill",
            "timerLabel": timerLabel,
            "timerLabelColor": timerLabelColor,
            "timerText": timerText,
            "enemyCrowns": "\(enemyCrownCount)",
            "myCrowns": "\(myCrownCount)",
            "disconnectText": "对手断线重连中 (\(max(1, Int(ceil(ctx.opponentDisconnectedRem ?? 0))))s)…",
            "nextCardId": nextCid.rawValue,
            "nextCardArt": nextCid.rawValue,
            "nextCardName": nextCard.name,
            "nextCardRarity": nextCard.rarity.rawValue,
            "elixirText": isInf ? "∞" : "\(Int(floor(elixir)))",
            "elixirFullText": isInf ? "无限圣水" : (elixir >= 9.95 ? "圣水已满!" : ""),
            "centerBannerTitle": ctx.centerTitle,
            "centerBannerColor": ctx.centerColor,
            "centerBannerSub": ctx.centerSub,
            "midfieldCrownName": ctx.midfieldCrownName,
            "replayPauseLabel": ctx.replayState?.paused == true ? "继续" : "暂停",
            "replaySpeedLabel": "\(Int(ctx.replayState?.speed ?? 1))x",
            "replaySideLabel": (ctx.replayState?.viewSide ?? 0) == 0 ? "蓝方视角" : "红方视角",
            "replayTimeText": String(format: "%d:%02d / %d:%02d", repCurSec / 60, repCurSec % 60, repTotSec / 60, repTotSec % 60),
            "resultTitle": ctx.resultTitle,
            "resultTitleColor": ctx.resultTitleColor,
            "resultSub": ctx.resultSub,
            "resultEnemyName": ctx.resultEnemyName,
            "resultEnemySub": ctx.resultEnemySub,
            "resultMySub": ctx.resultMySub,
            "resultDeltaText": ctx.resultDeltaText,
            "toastText": ctx.toastText
        ]

        let numbers: [String: Double] = [
            "xpRatio": Double(xpProgress) / 6.0,
            "winRateRatio": winRateRatio,
            "crownChestRatio": crownChestRatio,
            "elixirRatio": isInf ? 1.0 : min(1.0, max(0.0, elixir / 10.0)),
            "nextCardCost": Double(nextCard.cost),
            "encyCardCost": Double(encyCard.cost),
            "replayRatio": min(1.0, max(0.0, repTick / repTotal))
        ]

        let deckItems: [QuadUiRepeatItem] = ctx.deck.map { cid in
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
            let inDeck = ctx.deck.contains(cid)
            let isSelected = (ctx.activeTab == "ency") ? (cid == ctx.selectedEncyCard) : inDeck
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

        let handCardIds = snap?.hand ?? Array(ctx.deck.prefix(4))
        let handItems: [QuadUiRepeatItem] = handCardIds.enumerated().map { idx, cid in
            let c = CardCatalog.card(for: cid)
            let costDouble = max(1.0, Double(c.cost))
            let affordable = isInf || (elixir + 1e-4 >= costDouble)
            let curtain = affordable ? 0.0 : max(0.02, min(0.98, elixir / costDouble))
            let cyc = idx < ctx.handCycleAnim.count ? ctx.handCycleAnim[idx] : 0
            let deal = idx < ctx.handDealAnim.count ? ctx.handDealAnim[idx] : 0
            let fl = idx < ctx.handFlashAnim.count ? ctx.handFlashAnim[idx] : 0
            return QuadUiRepeatItem(
                id: cid.rawValue,
                label: c.name,
                art: cid.rawValue,
                cost: costDouble,
                rarity: c.rarity.rawValue,
                selected: ctx.selectedSlot == idx,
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

        let replayItems: [QuadUiRepeatItem] = ctx.cachedReplays.map { rep in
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
}
