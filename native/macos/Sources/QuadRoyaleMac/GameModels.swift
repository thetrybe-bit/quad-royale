import Foundation
import SceneKit

// MARK: - Core Enums (1:1 with shared/types.ts)

typealias Side = Int // 0 or 1

enum CardId: String, CaseIterable, Codable, Hashable {
    case wildDog = "wild_dog"
    case discoZombie = "disco_zombie"
    case hiddenSpikes = "hidden_spikes"
    case rollerCharger = "roller_charger"
    case clubDrone = "club_drone"
    case peJuggernaut = "pe_juggernaut"
    case archerySenior = "archery_senior"
    case empPulse = "emp_pulse"
    case campusTesla = "campus_tesla"
    case buyiKennel = "buyi_kennel"
}

enum UnitKind: String, CaseIterable, Codable, Hashable {
    case wildDog = "wild_dog"
    case discoZombie = "disco_zombie"
    case hiddenSpikes = "hidden_spikes"
    case rollerCharger = "roller_charger"
    case clubDrone = "club_drone"
    case peJuggernaut = "pe_juggernaut"
    case archerySenior = "archery_senior"
    case empPulse = "emp_pulse"
    case campusTesla = "campus_tesla"
    case buyiKennel = "buyi_kennel"
    case weakWildDog = "weak_wild_dog"
    case buyiWildDog = "buyi_wild_dog"
}

enum CardKind: String, Codable {
    case unit
    case building
    case trap
    case spell
}

enum CardRarity: String, Codable {
    case common
    case rare
    case epic
    case legendary

    var accentHex: UInt32 {
        switch self {
        case .common: return 0x94A3B8
        case .rare: return 0x38BDF8
        case .epic: return 0xC084FC
        case .legendary: return 0xFBBF24
        }
    }

    var displayName: String {
        switch self {
        case .common: return "普通"
        case .rare: return "稀有"
        case .epic: return "史诗"
        case .legendary: return "传奇"
        }
    }
}

enum LayerType: String, Codable {
    case ground
    case air
    case building
}

enum TargetMode: String, Codable {
    case ground
    case both
    case buildings

    var label: String {
        switch self {
        case .buildings: return "仅建筑 / 防御塔"
        case .both: return "地面与空中"
        case .ground: return "仅地面单位"
        }
    }
}

enum CardTag: String, Codable {
    case ground
    case air
    case building
    case stealthTrap = "stealth_trap"
    case charger
    case detector
    case mech
    case emp
    case summoner
    case spell
}

enum TowerRole: String, Codable {
    case king
    case princessLeft = "princess_left"
    case princessRight = "princess_right"
}

enum ProjectileStyle: String, Codable {
    case arrow
    case soccer
    case towerShot = "tower_shot"
    case empBolt = "emp_bolt"
    case empPulse = "emp_pulse"
}

enum VfxKind: String, Codable {
    case callout
    case spikePop = "spike_pop"
    case empBlast = "emp_blast"
    case biteSlash = "bite_slash"
    case summonBurst = "summon_burst"
    case crownExplosion = "crown_explosion"
    case revealPing = "reveal_ping"
    case deployRing = "deploy_ring"
}

enum MatchPhase: String, Codable {
    case playing
    case overtime
    case ended
}

enum MatchWinner: Equatable, Codable {
    case side(Int)
    case draw

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let intValue = try? container.decode(Int.self) {
            self = .side(intValue)
            return
        }
        if let strValue = try? container.decode(String.self), strValue == "draw" {
            self = .draw
            return
        }
        throw DecodingError.dataCorruptedError(
            in: container,
            debugDescription: "MatchWinner must be 0, 1, or \"draw\""
        )
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .side(let side):
            try container.encode(side)
        case .draw:
            try container.encode("draw")
        }
    }
}

// MARK: - Snapshot Models (1:1 with shared/types.ts)

struct TowerSnapshot: Codable {
    let id: String
    let owner: Side
    let role: TowerRole
    let name: String
    let x: Double
    let y: Double
    let hp: Double
    let maxHp: Double
    let radius: Double
    let range: Double
    let awake: Bool
    let destroyed: Bool
    let attackAnim: Double
    let targetX: Double?
    let targetY: Double?
}

struct UnitSnapshot: Codable {
    let id: String
    let owner: Side
    let kind: UnitKind
    let name: String
    let layer: LayerType
    let x: Double
    let y: Double
    let hp: Double
    let maxHp: Double
    let radius: Double
    let facing: Double
    let charging: Bool
    let chargeProgress: Double
    let attackAnim: Double
    let bitePhase: Double
    let dancePhase: Double
    let slowTimer: Double
    let stunTimer: Double
    let deployTimer: Double
    let maxDeployTime: Double
    let summonTimer: Double
    let tags: [String]
    let detectRadius: Double?
}

struct TrapSnapshot: Codable {
    let id: String
    let owner: Side
    let cardId: String
    let x: Double
    let y: Double
    let revealed: Bool
    let charges: Int
    let maxCharges: Int
    let armTimer: Double
    let lifeTimer: Double
    let maxLife: Double
    let triggerRadius: Double
    let damageRadius: Double
    let triggeredFlash: Double
}

struct ProjectileSnapshot: Codable {
    let id: String
    let owner: Side
    let style: ProjectileStyle
    let x: Double
    let y: Double
    let targetX: Double
    let targetY: Double
    let progress: Double
    let radius: Double?
}

struct VfxEvent: Codable {
    let id: String
    let kind: VfxKind
    let x: Double
    let y: Double
    let radius: Double?
    let text: String?
    let color: String?
    let ttl: Double
    let maxTtl: Double
    let visibleTo: Side?
}

struct GameStateSnapshot: Codable {
    let tick: Int
    let timeRemaining: Double
    let elapsed: Double
    let phase: MatchPhase
    let doubleElixir: Bool
    let infiniteElixir: Bool?
    let mySide: Side
    let elixir: Double
    let maxElixir: Double
    let hand: [CardId]
    let nextCard: CardId
    let crowns: [Int]
    let winner: MatchWinner?
    let winReason: String?
    let towers: [TowerSnapshot]
    let units: [UnitSnapshot]
    let traps: [TrapSnapshot]
    let projectiles: [ProjectileSnapshot]
    let vfx: [VfxEvent]
}

// MARK: - Protocol Messages (All 9 ClientMessage & All 9 ServerMessage)

enum ClientMessage: Encodable {
    case hello(sessionId: String, resumeToken: String?)
    case startBot(deck: [CardId]?, infiniteElixir: Bool?)
    case setInfiniteElixir(enabled: Bool)
    case quickMatch(deck: [CardId]?)
    case createRoom(deck: [CardId]?)
    case joinRoom(roomCode: String, deck: [CardId]?)
    case cancelMatch
    case playCard(slotIndex: Int, x: Double, y: Double)
    case leaveRoom

    private enum CodingKeys: String, CodingKey {
        case type
        case sessionId
        case resumeToken
        case deck
        case infiniteElixir
        case enabled
        case roomCode
        case slotIndex
        case x
        case y
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .hello(let sessionId, let resumeToken):
            try container.encode("HELLO", forKey: .type)
            try container.encode(sessionId, forKey: .sessionId)
            try container.encodeIfPresent(resumeToken, forKey: .resumeToken)
        case .startBot(let deck, let infiniteElixir):
            try container.encode("START_BOT", forKey: .type)
            try container.encodeIfPresent(deck, forKey: .deck)
            try container.encodeIfPresent(infiniteElixir, forKey: .infiniteElixir)
        case .setInfiniteElixir(let enabled):
            try container.encode("SET_INFINITE_ELIXIR", forKey: .type)
            try container.encode(enabled, forKey: .enabled)
        case .quickMatch(let deck):
            try container.encode("QUICK_MATCH", forKey: .type)
            try container.encodeIfPresent(deck, forKey: .deck)
        case .createRoom(let deck):
            try container.encode("CREATE_ROOM", forKey: .type)
            try container.encodeIfPresent(deck, forKey: .deck)
        case .joinRoom(let roomCode, let deck):
            try container.encode("JOIN_ROOM", forKey: .type)
            try container.encode(roomCode, forKey: .roomCode)
            try container.encodeIfPresent(deck, forKey: .deck)
        case .cancelMatch:
            try container.encode("CANCEL_MATCH", forKey: .type)
        case .playCard(let slotIndex, let x, let y):
            try container.encode("PLAY_CARD", forKey: .type)
            try container.encode(slotIndex, forKey: .slotIndex)
            try container.encode(x, forKey: .x)
            try container.encode(y, forKey: .y)
        case .leaveRoom:
            try container.encode("LEAVE_ROOM", forKey: .type)
        }
    }
}

enum WaitingMode: String, Codable {
    case quick
    case room
}

enum MatchMode: String, Codable {
    case bot
    case pvp
}

enum ServerMessage: Decodable {
    case sessionReady(sessionId: String, resumed: Bool, resumeToken: String?)
    case opponentStatus(connected: Bool, graceSeconds: Double?)
    case roomCreated(roomCode: String)
    case matchWaiting(mode: WaitingMode, roomCode: String?)
    case matchStarted(mySide: Side, mode: MatchMode, roomCode: String?, resumed: Bool?)
    case stateSnapshot(snapshot: GameStateSnapshot)
    case playRejected(reason: String)
    case matchEnded(winner: MatchWinner, crowns: [Int], reason: String)
    case error(message: String)

    private enum CodingKeys: String, CodingKey {
        case type
        case sessionId
        case resumed
        case resumeToken
        case connected
        case graceSeconds
        case roomCode
        case mode
        case mySide
        case snapshot
        case reason
        case winner
        case crowns
        case message
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "SESSION_READY":
            let sessionId = try container.decode(String.self, forKey: .sessionId)
            let resumed = try container.decode(Bool.self, forKey: .resumed)
            let resumeToken = try container.decodeIfPresent(String.self, forKey: .resumeToken)
            self = .sessionReady(sessionId: sessionId, resumed: resumed, resumeToken: resumeToken)
        case "OPPONENT_STATUS":
            let connected = try container.decode(Bool.self, forKey: .connected)
            let graceSeconds = try container.decodeIfPresent(Double.self, forKey: .graceSeconds)
            self = .opponentStatus(connected: connected, graceSeconds: graceSeconds)
        case "ROOM_CREATED":
            let roomCode = try container.decode(String.self, forKey: .roomCode)
            self = .roomCreated(roomCode: roomCode)
        case "MATCH_WAITING":
            let mode = try container.decode(WaitingMode.self, forKey: .mode)
            let roomCode = try container.decodeIfPresent(String.self, forKey: .roomCode)
            self = .matchWaiting(mode: mode, roomCode: roomCode)
        case "MATCH_STARTED":
            let mySide = try container.decode(Side.self, forKey: .mySide)
            let mode = try container.decode(MatchMode.self, forKey: .mode)
            let roomCode = try container.decodeIfPresent(String.self, forKey: .roomCode)
            let resumed = try container.decodeIfPresent(Bool.self, forKey: .resumed)
            self = .matchStarted(mySide: mySide, mode: mode, roomCode: roomCode, resumed: resumed)
        case "STATE_SNAPSHOT":
            let snapshot = try container.decode(GameStateSnapshot.self, forKey: .snapshot)
            self = .stateSnapshot(snapshot: snapshot)
        case "PLAY_REJECTED":
            let reason = try container.decode(String.self, forKey: .reason)
            self = .playRejected(reason: reason)
        case "MATCH_ENDED":
            let winner = try container.decode(MatchWinner.self, forKey: .winner)
            let crowns = try container.decode([Int].self, forKey: .crowns)
            let reason = try container.decode(String.self, forKey: .reason)
            self = .matchEnded(winner: winner, crowns: crowns, reason: reason)
        case "ERROR":
            let message = try container.decode(String.self, forKey: .message)
            self = .error(message: message)
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "Unknown ServerMessage type: \(type)"
            )
        }
    }
}

// MARK: - Server /api/info Response

struct ServerInfoResponse: Decodable {
    let port: Int
    let arenaName: String?
    let lanUrls: [String]?
    let activeRooms: Int?
    let onlinePlayers: Int?
}

// MARK: - Static Card / Unit / Trap / Spell Stats (1:1 with shared/cards.ts)

struct UnitStatsDef {
    let kind: UnitKind
    let name: String
    let layer: LayerType
    let hp: Double
    let damage: Double
    let attackInterval: Double
    let range: Double
    let moveSpeed: Double
    let targets: TargetMode
    let radius: Double
    let deployTime: Double
    let tags: [CardTag]
    let projectileSpeed: Double?
    let projectileStyle: ProjectileStyle?
    let chargeTime: Double?
    let chargeSpeedMultiplier: Double?
    let chargeDamageMultiplier: Double?
    let detectRadius: Double?
    let lifetime: Double?
    let summonInterval: Double?
    let summonCount: Int?
    let summonUnitKind: UnitKind?
    let chargeOnEnemyHalf: Bool?
}

struct TrapStatsDef {
    let armTime: Double
    let lifetime: Double
    let charges: Int
    let rearmCooldown: Double
    let triggerRadius: Double
    let damageRadius: Double
    let damage: Double
    let slowFactor: Double
    let slowDuration: Double
    let counterChargerMultiplier: Double
    let counterSlowFactor: Double
    let counterSlowDuration: Double
    let tags: [CardTag]
}

struct SpellStatsDef {
    let radius: Double
    let damage: Double
    let towerDamage: Double
    let travelTime: Double
    let stunDuration: Double
    let empMechMultiplier: Double
    let empStunDuration: Double
    let destroysHiddenTraps: Bool
    let tags: [CardTag]
}

struct CardDef {
    let id: CardId
    let name: String
    let cost: Int
    let kind: CardKind
    let rarity: CardRarity
    let miniTag: String
    let summary: String
    let counterTip: String
    let accentHex: UInt32
    let tags: [CardTag]
    let unit: UnitStatsDef?
    let trap: TrapStatsDef?
    let spell: SpellStatsDef?

    var miniStatText: String {
        if let u = unit {
            if u.damage <= 0, let interval = u.summonInterval {
                return "生命 \(Int(u.hp)) · 每\(interval)s出狗"
            }
            return "生命 \(Int(u.hp)) · 攻 \(Int(u.damage))"
        }
        if let t = trap {
            return "触发 \(t.charges)次 · 伤 \(Int(t.damage))"
        }
        if let s = spell {
            return "伤害 \(Int(s.damage)) · 塔 \(Int(s.towerDamage))"
        }
        return ""
    }
}

struct BridgeSpec {
    let id: String
    let xMin: Double
    let xMax: Double
    let centerX: Double
}

struct TowerTemplate {
    let role: TowerRole
    let name: String
    let x: Double
    let y: Double
    let maxHp: Double
    let radius: Double
    let range: Double
    let damage: Double
    let attackInterval: Double
}

enum GameConstants {
    static let arenaName = "1阶竞技场 · 摩登都市校园"
    static let kingTowerName = "国王塔"
    static let princessTowerName = "公主塔"

    static let arenaWidth: Double = 18.0
    static let arenaHeight: Double = 32.0
    static let riverMinY: Double = 15.0
    static let riverMaxY: Double = 17.0

    static let bridges: [BridgeSpec] = [
        BridgeSpec(id: "left", xMin: 2.5, xMax: 5.5, centerX: 4.0),
        BridgeSpec(id: "right", xMin: 12.5, xMax: 15.5, centerX: 14.0)
    ]

    static let maxElixir: Double = 10.0
    static let startElixir: Double = 5.0
    static let towerVisualScale: Double = 0.85

    static let allCardIds: [CardId] = [
        .wildDog,
        .discoZombie,
        .hiddenSpikes,
        .rollerCharger,
        .clubDrone,
        .peJuggernaut,
        .archerySenior,
        .empPulse,
        .campusTesla,
        .buyiKennel
    ]

    static let defaultDeck: [CardId] = [
        .wildDog,
        .hiddenSpikes,
        .rollerCharger,
        .clubDrone,
        .archerySenior,
        .empPulse,
        .peJuggernaut,
        .discoZombie
    ]

    static let allModelIds: [String] = [
        "tower_king",
        "tower_princess",
        "campus_tesla",
        "disco_zombie",
        "pe_juggernaut",
        "archery_senior",
        "roller_charger",
        "wild_dog",
        "weak_wild_dog",
        "club_drone",
        "hidden_spikes",
        "emp_pulse",
        "buyi_kennel",
        "buyi_wild_dog"
    ]

    static let towerTemplatesSide0: [TowerTemplate] = [
        TowerTemplate(
            role: .king,
            name: kingTowerName,
            x: 9.0,
            y: 28.4,
            maxHp: 3400,
            radius: 1.55,
            range: 7.2,
            damage: 98,
            attackInterval: 1.0
        ),
        TowerTemplate(
            role: .princessLeft,
            name: princessTowerName,
            x: 4.0,
            y: 25.0,
            maxHp: 1850,
            radius: 1.2,
            range: 7.5,
            damage: 78,
            attackInterval: 0.85
        ),
        TowerTemplate(
            role: .princessRight,
            name: princessTowerName,
            x: 14.0,
            y: 25.0,
            maxHp: 1850,
            radius: 1.2,
            range: 7.5,
            damage: 78,
            attackInterval: 0.85
        )
    ]

    static func towerTemplates(for side: Side) -> [TowerTemplate] {
        if side == 0 {
            return towerTemplatesSide0
        }
        return towerTemplatesSide0.map { t in
            let flippedRole: TowerRole
            switch t.role {
            case .princessLeft: flippedRole = .princessRight
            case .princessRight: flippedRole = .princessLeft
            case .king: flippedRole = .king
            }
            return TowerTemplate(
                role: flippedRole,
                name: t.name,
                x: arenaWidth - t.x,
                y: arenaHeight - t.y,
                maxHp: t.maxHp,
                radius: t.radius,
                range: t.range,
                damage: t.damage,
                attackInterval: t.attackInterval
            )
        }
    }

    static func validateDeck(_ rawIds: [String]) -> [CardId] {
        var unique: [CardId] = []
        for str in rawIds {
            if let id = CardId(rawValue: str), !unique.contains(id) {
                unique.append(id)
            }
        }
        return unique.count == 8 ? unique : defaultDeck
    }

    static func isValidDeployPosition(
        side: Side,
        x: Double,
        y: Double,
        card: CardDef,
        towers: [TowerSnapshot],
        units: [UnitSnapshot] = [],
        traps: [TrapSnapshot] = []
    ) -> (ok: Bool, reason: String?) {
        if !x.isFinite || !y.isFinite {
            return (false, "无效落点坐标")
        }
        let margin = 0.7
        if x < margin || x > arenaWidth - margin || y < 1.0 || y > arenaHeight - 1.0 {
            return (false, "超出竞技场边界")
        }
        if card.kind == .spell {
            return (true, nil)
        }
        if y >= riverMinY - 0.15 && y <= riverMaxY + 0.15 {
            return (false, "不能直接部署在河道上")
        }

        let enemySide: Side = side == 0 ? 1 : 0
        let enemyTowers = towers.filter { $0.owner == enemySide }
        let leftDestroyed = enemyTowers.contains { $0.destroyed && $0.x < arenaWidth / 2.0 && $0.role != .king }
        let rightDestroyed = enemyTowers.contains { $0.destroyed && $0.x > arenaWidth / 2.0 && $0.role != .king }

        var inValidZone = false
        if side == 0 {
            if y >= riverMaxY + 0.2 {
                inValidZone = true
            } else if y >= 9.0 && y <= riverMinY - 0.2 {
                if (leftDestroyed && x <= arenaWidth / 2.0) || (rightDestroyed && x >= arenaWidth / 2.0) {
                    inValidZone = true
                }
            }
        } else {
            if y <= riverMinY - 0.2 {
                inValidZone = true
            } else if y >= riverMaxY + 0.2 && y <= 23.0 {
                if (leftDestroyed && x <= arenaWidth / 2.0) || (rightDestroyed && x >= arenaWidth / 2.0) {
                    inValidZone = true
                }
            }
        }

        if !inValidZone {
            return (false, "只能部署在己方半场（推掉副塔后可压境）")
        }

        // Static placements (buildings & traps) must not overlap intact towers or stack on each other
        if card.kind == .building || card.kind == .trap {
            let itemRadius = (card.kind == .building) ? (card.unit?.radius ?? 0.85) : 0.65
            for t in towers where !t.destroyed {
                if hypot(x - t.x, y - t.y) < t.radius + itemRadius * 0.85 {
                    return (false, "不能与防御塔重叠部署")
                }
            }

            if card.kind == .building {
                let buildingRadius = card.unit?.radius ?? 0.85
                for u in units where u.layer == .building && u.hp > 0 {
                    if hypot(x - u.x, y - u.y) < u.radius + buildingRadius - 0.05 {
                        return (false, "不能与其他建筑重叠部署")
                    }
                }
            }

            // Only check friendly traps so unrevealed enemy traps can never be probed
            if card.kind == .trap {
                for tr in traps where tr.owner == side && tr.charges > 0 {
                    if hypot(x - tr.x, y - tr.y) < 1.2 {
                        return (false, "不能在己方陷阱上重复叠加部署")
                    }
                }
            }
        }

        return (true, nil)
    }

    /// Exact terrain surface elevation (matching CampusSceneBuilder geometry):
    /// - Twin arched cedar bridges: 0.21 at ends -> 0.38 at crown (smoothly ramped on approach)
    /// - Limestone cobblestone walkways: 0.048
    /// - River water surface (off-bridge): -0.17
    /// - Checkerboard campus meadow turf: 0.042
    static func getTerrainHeight(wx: Double, wy: Double) -> Double {
        let sx = wx - 9.0
        let sz = wy - 16.0

        // Arched wooden bridges (xMin..xMax, deck Z span [-1.27, 1.27], approach ramp to 1.55)
        for bridge in bridges {
            if wx >= bridge.xMin - 0.05 && wx <= bridge.xMax + 0.05 {
                let absZ = abs(sz)
                if absZ <= 1.27 {
                    let t = sz / 2.54
                    let archLift = max(0.0, (1.0 - 4.0 * t * t) * 0.17)
                    return 0.21 + archLift
                } else if absZ <= 1.58 {
                    let frac = (absZ - 1.27) / (1.58 - 1.27)
                    return 0.21 * (1.0 - frac) + 0.048 * frac
                }
            }
        }

        // Open river water surface (for air unit shadow/ring projection)
        if abs(sz) < 0.98 {
            return -0.17
        }

        // Cobblestone lane strips & courtyard plazas
        let onVerticalLane = (abs(sx + 5.0) <= 1.06 || abs(sx - 5.0) <= 1.06)
            && ((sz >= -10.0 && sz <= -1.1) || (sz >= 1.1 && sz <= 10.0))
        let onHorizontalPlaza = abs(sx) <= 5.6
            && (abs(sz + 9.0) <= 1.05 || abs(sz - 9.0) <= 1.05)
        if onVerticalLane || onHorizontalPlaza {
            return 0.048
        }

        return 0.042
    }

    static func worldToScene(wx: Double, wy: Double, elevation: Double = 0.0) -> SCNVector3 {
        SCNVector3(CGFloat(wx - 9.0), CGFloat(elevation), CGFloat(wy - 16.0))
    }

    static func makeLobbyShowcaseSnapshot() -> GameStateSnapshot {
        var towers: [TowerSnapshot] = []
        for side in 0...1 {
            for tpl in towerTemplates(for: side) {
                towers.append(
                    TowerSnapshot(
                        id: "showcase_\(side)_\(tpl.role.rawValue)",
                        owner: side,
                        role: tpl.role,
                        name: tpl.name,
                        x: tpl.x,
                        y: tpl.y,
                        hp: tpl.maxHp,
                        maxHp: tpl.maxHp,
                        radius: tpl.radius,
                        range: tpl.range,
                        awake: tpl.role != .king,
                        destroyed: false,
                        attackAnim: 0,
                        targetX: nil,
                        targetY: nil
                    )
                )
            }
        }
        return GameStateSnapshot(
            tick: 0,
            timeRemaining: 180,
            elapsed: 0,
            phase: .playing,
            doubleElixir: false,
            infiniteElixir: false,
            mySide: 0,
            elixir: startElixir,
            maxElixir: maxElixir,
            hand: Array(defaultDeck.prefix(4)),
            nextCard: defaultDeck[4],
            crowns: [0, 0],
            winner: nil,
            winReason: nil,
            towers: towers,
            units: [],
            traps: [],
            projectiles: [],
            vfx: []
        )
    }
}

// MARK: - Complete Card & Summon Catalog (1:1 with shared/cards.ts)

enum CardCatalog {
    static let weakWildDogStats = UnitStatsDef(
        kind: .weakWildDog,
        name: "削弱野狗",
        layer: .ground,
        hp: 115,
        damage: 34,
        attackInterval: 0.6,
        range: 0.85,
        moveSpeed: 2.4,
        targets: .ground,
        radius: 0.34,
        deployTime: 0.25,
        tags: [.ground],
        projectileSpeed: nil,
        projectileStyle: nil,
        chargeTime: nil,
        chargeSpeedMultiplier: nil,
        chargeDamageMultiplier: nil,
        detectRadius: nil,
        lifetime: nil,
        summonInterval: nil,
        summonCount: nil,
        summonUnitKind: nil,
        chargeOnEnemyHalf: nil
    )

    static let buyiWildDogStats = UnitStatsDef(
        kind: .buyiWildDog,
        name: "布依野狗",
        layer: .ground,
        hp: 200,
        damage: 52,
        attackInterval: 0.6,
        range: 0.9,
        moveSpeed: 2.15,
        targets: .buildings,
        radius: 0.42,
        deployTime: 0.25,
        tags: [.ground, .charger],
        projectileSpeed: nil,
        projectileStyle: nil,
        chargeTime: nil,
        chargeSpeedMultiplier: 1.6,
        chargeDamageMultiplier: 1.5,
        detectRadius: nil,
        lifetime: nil,
        summonInterval: nil,
        summonCount: nil,
        summonUnitKind: nil,
        chargeOnEnemyHalf: true
    )

    static let defs: [CardId: CardDef] = [
        .wildDog: CardDef(
            id: .wildDog,
            name: "野狗",
            cost: 2,
            kind: .unit,
            rarity: .common,
            miniTag: "乱咬",
            summary: "2费高速地面单位，低血量但攻速极快，见人就乱咬一通。",
            counterTip: "适合低费切后排、补刀与拉扯；惧怕高伤范围伤害和电击塔。",
            accentHex: 0xF59E0B,
            tags: [.ground],
            unit: UnitStatsDef(
                kind: .wildDog,
                name: "野狗",
                layer: .ground,
                hp: 260,
                damage: 58,
                attackInterval: 0.55,
                range: 0.9,
                moveSpeed: 2.5,
                targets: .ground,
                radius: 0.42,
                deployTime: 0.7,
                tags: [.ground],
                projectileSpeed: nil,
                projectileStyle: nil,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: nil,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .discoZombie: CardDef(
            id: .discoZombie,
            name: "舞王僵尸",
            cost: 6,
            kind: .unit,
            rarity: .legendary,
            miniTag: "召3狗",
            summary: "6费召唤核心：双手举起足球跳舞，落地即召唤3只削弱版野狗并周期续召！",
            counterTip: "召唤海压制力极强，可丢电磁脉冲弹清场+打断，或用远程定点收割。",
            accentHex: 0x10B981,
            tags: [.ground, .summoner],
            unit: UnitStatsDef(
                kind: .discoZombie,
                name: "舞王僵尸",
                layer: .ground,
                hp: 920,
                damage: 105,
                attackInterval: 1.2,
                range: 3.8,
                moveSpeed: 1.25,
                targets: .both,
                radius: 0.62,
                deployTime: 1.0,
                tags: [.ground, .summoner],
                projectileSpeed: 9.5,
                projectileStyle: .soccer,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: nil,
                summonInterval: 8.5,
                summonCount: 3,
                summonUnitKind: .weakWildDog,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .hiddenSpikes: CardDef(
            id: .hiddenSpikes,
            name: "隐形地刺",
            cost: 2,
            kind: .trap,
            rarity: .rare,
            miniTag: "真隐形",
            summary: "2费真隐形陷阱：对手完全看不见！踩中后弹出尖刺造成范围伤害与减速。",
            counterTip: "【特殊克制】双倍暴击并打断正在冲锋的单位！怕社团侦察机反隐与电磁盲扫。",
            accentHex: 0x06B6D4,
            tags: [.stealthTrap],
            unit: nil,
            trap: TrapStatsDef(
                armTime: 0.6,
                lifetime: 28,
                charges: 2,
                rearmCooldown: 0.9,
                triggerRadius: 1.6,
                damageRadius: 1.9,
                damage: 150,
                slowFactor: 0.55,
                slowDuration: 2.0,
                counterChargerMultiplier: 2.0,
                counterSlowFactor: 0.4,
                counterSlowDuration: 2.5,
                tags: [.stealthTrap]
            ),
            spell: nil
        ),
        .rollerCharger: CardDef(
            id: .rollerCharger,
            name: "轮滑冲锋手",
            cost: 3,
            kind: .unit,
            rarity: .epic,
            miniTag: "冲锋",
            summary: "3费校园突击手：连续滑行2秒后进入冲锋状态，撞击造成双倍伤害！",
            counterTip: "高速破塔利器，但冲锋遇到【隐形地刺】会被直接断冲并吃2倍伤害。",
            accentHex: 0xEC4899,
            tags: [.ground, .charger],
            unit: UnitStatsDef(
                kind: .rollerCharger,
                name: "轮滑冲锋手",
                layer: .ground,
                hp: 620,
                damage: 115,
                attackInterval: 1.1,
                range: 1.0,
                moveSpeed: 1.9,
                targets: .ground,
                radius: 0.5,
                deployTime: 0.9,
                tags: [.ground, .charger],
                projectileSpeed: nil,
                projectileStyle: nil,
                chargeTime: 2.0,
                chargeSpeedMultiplier: 1.74,
                chargeDamageMultiplier: 2.0,
                detectRadius: nil,
                lifetime: nil,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .clubDrone: CardDef(
            id: .clubDrone,
            name: "社团侦察机",
            cost: 3,
            kind: .unit,
            rarity: .rare,
            miniTag: "反隐",
            summary: "3费空中反隐单位：飞越河道无视地刺，雷达自动照出并摧毁敌方隐形地刺！",
            counterTip: "【特殊克制】专治隐形地刺；本身属于机械单位，惧怕电磁脉冲与对空射手。",
            accentHex: 0x38BDF8,
            tags: [.air, .detector, .mech],
            unit: UnitStatsDef(
                kind: .clubDrone,
                name: "社团侦察机",
                layer: .air,
                hp: 430,
                damage: 62,
                attackInterval: 1.0,
                range: 3.6,
                moveSpeed: 2.0,
                targets: .both,
                radius: 0.48,
                deployTime: 0.9,
                tags: [.air, .detector, .mech],
                projectileSpeed: 12.0,
                projectileStyle: .arrow,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: 4.5,
                lifetime: nil,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .peJuggernaut: CardDef(
            id: .peJuggernaut,
            name: "体院重装生",
            cost: 5,
            kind: .unit,
            rarity: .epic,
            miniTag: "拆塔",
            summary: "5费高血肉盾：只盯着防御塔与建筑推进，为后排射手和舞王僵尸扛伤害。",
            counterTip: "经典推进前排；怕野狗/舞王犬海围咬与电击岗亭拉扯。",
            accentHex: 0xF97316,
            tags: [.ground],
            unit: UnitStatsDef(
                kind: .peJuggernaut,
                name: "体院重装生",
                layer: .ground,
                hp: 1950,
                damage: 145,
                attackInterval: 1.4,
                range: 1.1,
                moveSpeed: 1.15,
                targets: .buildings,
                radius: 0.68,
                deployTime: 1.0,
                tags: [.ground],
                projectileSpeed: nil,
                projectileStyle: nil,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: nil,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .archerySenior: CardDef(
            id: .archerySenior,
            name: "弓道社学姐",
            cost: 3,
            kind: .unit,
            rarity: .common,
            miniTag: "防空",
            summary: "3费远程主力：超远射程且陆空兼顾，点杀无人机和清野狗的核心输出。",
            counterTip: "躲在肉盾后面输出极高；自身偏脆，怕近身野狗和冲锋贴脸。",
            accentHex: 0xA855F7,
            tags: [.ground],
            unit: UnitStatsDef(
                kind: .archerySenior,
                name: "弓道社学姐",
                layer: .ground,
                hp: 360,
                damage: 88,
                attackInterval: 0.95,
                range: 5.2,
                moveSpeed: 1.65,
                targets: .both,
                radius: 0.45,
                deployTime: 0.9,
                tags: [.ground],
                projectileSpeed: 13.5,
                projectileStyle: .arrow,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: nil,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .empPulse: CardDef(
            id: .empPulse,
            name: "电磁脉冲弹",
            cost: 4,
            kind: .spell,
            rarity: .epic,
            miniTag: "盲排雷",
            summary: "4费全图法术：范围轰炸+眩晕，【特殊克制】对机械/建筑1.6倍伤害并长晕！",
            counterTip: "即使看不见敌方隐形地刺，也可预判丢在桥头直接“盲扫排雷”！",
            accentHex: 0x6366F1,
            tags: [.spell, .emp],
            unit: nil,
            trap: nil,
            spell: SpellStatsDef(
                radius: 3.2,
                damage: 210,
                towerDamage: 85,
                travelTime: 0.55,
                stunDuration: 0.4,
                empMechMultiplier: 1.6,
                empStunDuration: 1.2,
                destroysHiddenTraps: true,
                tags: [.spell, .emp]
            )
        ),
        .campusTesla: CardDef(
            id: .campusTesla,
            name: "校园电击岗亭",
            cost: 4,
            kind: .building,
            rarity: .rare,
            miniTag: "电击塔",
            summary: "4费电磁防御建筑：吸引体院重装生走位，对机械单位造成1.35倍电击伤害。",
            counterTip: "中场拉扯核心，32秒寿命会随时间掉血；怕敌方电磁脉冲弹针对。",
            accentHex: 0x14B8A6,
            tags: [.building, .emp, .mech],
            unit: UnitStatsDef(
                kind: .campusTesla,
                name: "校园电击岗亭",
                layer: .building,
                hp: 960,
                damage: 92,
                attackInterval: 0.95,
                range: 5.6,
                moveSpeed: 0,
                targets: .both,
                radius: 0.85,
                deployTime: 1.0,
                tags: [.building, .emp, .mech],
                projectileSpeed: 18,
                projectileStyle: .empBolt,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: 32,
                summonInterval: nil,
                summonCount: nil,
                summonUnitKind: nil,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        ),
        .buyiKennel: CardDef(
            id: .buyiKennel,
            name: "布依狗窝",
            cost: 3,
            kind: .building,
            rarity: .rare,
            miniTag: "召冲锋狗",
            summary: "3费民俗召唤建筑：落地即出并周期派出只拆建筑的【布依野狗】，过河进入敌方半场触发冲刺！",
            counterTip: "既能中场拉扯拆塔单位，又能持续磨血；惧怕电磁脉冲弹（1.6倍伤）与桥头隐形地刺（2倍破冲锋）。",
            accentHex: 0x2563EB,
            tags: [.building, .summoner],
            unit: UnitStatsDef(
                kind: .buyiKennel,
                name: "布依狗窝",
                layer: .building,
                hp: 640,
                damage: 0,
                attackInterval: 1.0,
                range: 0,
                moveSpeed: 0,
                targets: .buildings,
                radius: 0.85,
                deployTime: 1.0,
                tags: [.building, .summoner],
                projectileSpeed: nil,
                projectileStyle: nil,
                chargeTime: nil,
                chargeSpeedMultiplier: nil,
                chargeDamageMultiplier: nil,
                detectRadius: nil,
                lifetime: 28,
                summonInterval: 5.8,
                summonCount: 1,
                summonUnitKind: .buyiWildDog,
                chargeOnEnemyHalf: nil
            ),
            trap: nil,
            spell: nil
        )
    ]

    static func card(for id: CardId) -> CardDef {
        defs[id]!
    }

    static func specLines(for card: CardDef) -> [(String, String)] {
        var rows: [(String, String)] = []
        if let u = card.unit {
            rows.append(("生命值", "\(Int(u.hp))"))
            if u.damage > 0 {
                let dps = Int((u.damage / u.attackInterval).rounded())
                rows.append(("单次伤害 / DPS", "\(Int(u.damage)) / \(dps)"))
                rows.append(("攻击间隔", "\(u.attackInterval)s"))
                rows.append(("射程", "\(u.range)"))
                rows.append(("攻击目标", u.targets.label))
            }
            if u.moveSpeed > 0 {
                rows.append(("移速", "\(u.moveSpeed)"))
            }
            if let life = u.lifetime {
                rows.append(("存在时长", "\(Int(life))s"))
            }
            if let mult = u.chargeDamageMultiplier {
                rows.append(("冲锋伤害", "\(Int((u.damage * mult).rounded()))"))
            }
            if let det = u.detectRadius {
                rows.append(("反隐半径", "\(det)"))
            }
            if let count = u.summonCount, let interval = u.summonInterval {
                if u.summonUnitKind == .buyiWildDog {
                    let b = buyiWildDogStats
                    rows.append(("召唤布依野狗", "每\(interval)s出\(count)只 (HP \(Int(b.hp))/攻 \(Int(b.damage))/过半场\(b.chargeSpeedMultiplier ?? 1.6)×)"))
                } else {
                    let w = weakWildDogStats
                    rows.append(("伴随召唤", "\(count)只削弱野狗 (HP \(Int(w.hp))/攻 \(Int(w.damage))/每\(interval)s)"))
                }
            }
        } else if let t = card.trap {
            rows.append(("触发次数", "\(t.charges) 次"))
            rows.append(("存在时长", "\(Int(t.lifetime))s"))
            rows.append(("基础伤害", "\(Int(t.damage))"))
            rows.append(("破冲锋伤害", "\(Int((t.damage * t.counterChargerMultiplier).rounded()))"))
            rows.append(("触发半径", "\(t.triggerRadius)"))
            rows.append(("减速效果", "\(Int(((1.0 - t.slowFactor) * 100.0).rounded()))%"))
        } else if let s = card.spell {
            rows.append(("范围伤害", "\(Int(s.damage))"))
            rows.append(("对防御塔伤害", "\(Int(s.towerDamage))"))
            rows.append(("对机械 / 建筑", "\(Int((s.damage * s.empMechMultiplier).rounded()))"))
            rows.append(("作用半径", "\(s.radius)"))
            rows.append(("眩晕时长", "\(s.stunDuration)s / 机械 \(s.empStunDuration)s"))
        }
        return rows
    }
}

// MARK: - 14-Entity Encyclopedia Catalog

struct EncyclopediaEntry {
    let id: String
    let title: String
    let subtitle: String
    let accentHex: UInt32
    let cardId: CardId?
    let spriteName: String?
    let specs: [(String, String)]
    let summary: String
    let counterTip: String?

    static func buildAll14() -> [EncyclopediaEntry] {
        var list: [EncyclopediaEntry] = []

        // 1..10: All 10 playable cards
        for id in GameConstants.allCardIds {
            let c = CardCatalog.card(for: id)
            list.append(
                EncyclopediaEntry(
                    id: id.rawValue,
                    title: "\(c.name) · \(c.cost) 圣水",
                    subtitle: "\(c.rarity.displayName) · \(c.miniTag)",
                    accentHex: c.accentHex,
                    cardId: id,
                    spriteName: nil,
                    specs: CardCatalog.specLines(for: c),
                    summary: c.summary,
                    counterTip: c.counterTip
                )
            )
        }

        // 11: Weak Wild Dog
        let w = CardCatalog.weakWildDogStats
        list.append(
            EncyclopediaEntry(
                id: "weak_wild_dog",
                title: "削弱野狗",
                subtitle: "舞王僵尸召唤物",
                accentHex: 0x34D399,
                cardId: nil,
                spriteName: "weak_wild_dog",
                specs: [
                    ("生命值", "\(Int(w.hp))"),
                    ("攻击伤害", "\(Int(w.damage))"),
                    ("攻击间隔", "\(w.attackInterval)s"),
                    ("移速", "\(w.moveSpeed)")
                ],
                summary: "由【舞王僵尸】落地立即召唤 3 只，存活期间每 8.5 秒再召唤 3 只。",
                counterTip: nil
            )
        )

        // 12: Buyi Wild Dog
        let b = CardCatalog.buyiWildDogStats
        let chargeDmg = Int((b.damage * (b.chargeDamageMultiplier ?? 1.5)).rounded())
        list.append(
            EncyclopediaEntry(
                id: "buyi_wild_dog",
                title: "布依野狗",
                subtitle: "布依狗窝召唤物",
                accentHex: 0x3B82F6,
                cardId: nil,
                spriteName: "buyi_wild_dog",
                specs: [
                    ("生命值", "\(Int(b.hp))"),
                    ("攻击伤害", "\(Int(b.damage)) (冲锋 \(chargeDmg))"),
                    ("攻击间隔", "\(b.attackInterval)s"),
                    ("移速 / 过河冲刺", "\(b.moveSpeed) / \(b.chargeSpeedMultiplier ?? 1.6)×")
                ],
                summary: "由【布依狗窝】每隔 5.8 秒派出 1 只；只攻击建筑与防御塔，越过河道进入敌方半场立即高速冲刺。",
                counterTip: "怕桥头隐形地刺（2倍暴击断冲锋）与防御建筑拉扯。"
            )
        )

        // 13: Princess Tower
        let princess = GameConstants.towerTemplatesSide0.first { $0.role == .princessLeft }!
        list.append(
            EncyclopediaEntry(
                id: "tower_princess",
                title: "\(princess.name)（左右副塔）",
                subtitle: "防线哨塔",
                accentHex: 0x60A5FA,
                cardId: nil,
                spriteName: "tower_princess_blue",
                specs: [
                    ("防御塔血量", "\(Int(princess.maxHp))"),
                    ("单次伤害", "\(Int(princess.damage))"),
                    ("攻击间隔", "\(princess.attackInterval)s"),
                    ("射程", "\(princess.range)")
                ],
                summary: "兵种必先摧毁该分路【公主塔】后，才会推进攻击【国王塔】；推掉后可解锁敌方半场压境部署区。",
                counterTip: nil
            )
        )

        // 14: King Tower
        let king = GameConstants.towerTemplatesSide0.first { $0.role == .king }!
        list.append(
            EncyclopediaEntry(
                id: "tower_king",
                title: "\(king.name)（主塔）",
                subtitle: "核心堡垒",
                accentHex: 0xFACC15,
                cardId: nil,
                spriteName: "tower_king_blue",
                specs: [
                    ("防御塔血量", "\(Int(king.maxHp))"),
                    ("单次伤害", "\(Int(king.damage))"),
                    ("攻击间隔", "\(king.attackInterval)s"),
                    ("射程", "\(king.range)")
                ],
                summary: "开局处于休眠状态，受到伤害或任一己方【公主塔】被推掉后立即苏醒反击；推平直接 3 冠完胜。",
                counterTip: nil
            )
        )

        return list
    }
}
