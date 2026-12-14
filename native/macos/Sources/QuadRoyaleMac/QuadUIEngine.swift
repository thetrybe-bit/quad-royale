import Foundation
import CoreGraphics

// MARK: - Bundle JSON Schema (1:1 parity with shared/ui/schema.ts & quad_ui_bundle.json)

public enum QuadNodeKind: String, Codable, Sendable {
    case vbox
    case hbox
    case zbox
    case grid
    case panel
    case bevelBtn = "bevel_btn"
    case text
    case image
    case diamondBg = "diamond_bg"
    case levelStar = "level_star"
    case elixirDrop = "elixir_drop"
    case crown
    case swallowRibbon = "swallow_ribbon"
    case velvetCushion = "velvet_cushion"
    case progressBar = "progress_bar"
    case arenaPedestal = "arena_pedestal"
    case navBar = "nav_bar"
    case cardTile = "card_tile"
    case icon
    case textInput = "text_input"
}

public enum QuadSizeUnit: String, Codable, Sendable {
    case px
    case pct
    case flex
    case fill
}

public enum QuadAlign: String, Codable, Sendable {
    case start
    case center
    case end
    case stretch
}

public enum QuadJustify: String, Codable, Sendable {
    case start
    case center
    case end
    case between
}

public enum QuadRepeatKey: String, Codable, Sendable {
    case deck
    case allCards
    case hand
    case replays
    case encySpecs
}

public struct QuadNavTabDef: Codable, Sendable, Equatable {
    public let id: String
    public let label: String
    public let icon: String
    public let param: String?
}

public struct QuadNodeProps: Codable, Sendable {
    // panel
    public let topHex: String?
    public let botHex: String?
    public let strokeHex: String?
    public let strokeW: Double?
    public let radius: Double?
    public let lipHex: String?
    public let lipH: Double?
    public let gloss: Double?
    public let innerShadow: Bool?
    public let variant: String?
    public let themeBind: String?
    public let accentBarHex: String?

    // bevel_btn
    public let label: String?
    public let subLabel: String?
    public let icon: String?
    public let iconColor: String?
    public let iconSize: Double?

    // text
    public let text: String?
    public let fontSize: Double?
    public let bold: Bool?
    public let colorHex: String?
    public let shadowDy: Double?
    public let textAlign: String?
    public let shrinkToFit: Bool?

    // image
    public let artKey: String?
    public let alpha: Double?

    // level_star / elixir_drop
    public let value: String?
    public let valueBind: String?
    public let showMax: String?
    public let pulseBind: String?
    public let goldGlowBind: String?

    // crown
    public let earnedBind: String?
    public let teamBand: String?
    public let starburstBind: String?

    // swallow_ribbon / velvet_cushion
    public let team: String?
    public let medalText: String?

    // progress_bar
    public let ratioBind: String?
    public let fillTopHex: String?
    public let fillBotHex: String?
    public let trackHex: String?
    public let ticks: Int?
    public let shimmerBind: String?
    public let goldBorderBind: String?
    public let centerTextBind: String?

    // arena_pedestal
    public let haloHex: String?
    public let ribbonText: String?
    public let titleText: String?
    public let subText: String?

    // nav_bar
    public let tabs: [QuadNavTabDef]?
    public let activeTabBind: String?

    // card_tile
    public let cardIdBind: String?
    public let costBind: String?
    public let rarityBind: String?
    public let costPlacement: String?
    public let selectedBind: String?
    public let disabledBind: String?
    public let curtainBind: String?
    public let badgeBind: String?
    public let hotkeyBind: String?
    public let cycleSlideBind: String?
    public let dealDelayBind: String?
    public let readyFlashBind: String?
    public let liftPx: Double?

    // text_input
    public let fieldKey: String?
    public let placeholder: String?
    public let maxLen: Int?
    public let focusedBind: String?
}

public final class QuadNode: Codable, Sendable {
    public let id: String?
    public let kind: QuadNodeKind

    public let wType: QuadSizeUnit?
    public let wVal: Double?
    public let hType: QuadSizeUnit?
    public let hVal: Double?
    public let minW: Double?
    public let maxW: Double?
    public let minH: Double?
    public let maxH: Double?

    public let pad: [Double]?
    public let gap: Double?
    public let rowGap: Double?
    public let cols: Int?
    public let align: QuadAlign?
    public let justify: QuadJustify?

    public let pos: String?
    public let left: Double?
    public let top: Double?
    public let right: Double?
    public let bottom: Double?
    public let dyBind: String?
    public let dxBind: String?

    public let scrollKey: String?
    public let clip: Bool?
    public let visibleWhen: String?
    public let `repeat`: QuadRepeatKey?

    /// Decoded as raw String because repeat-template nodes may contain "$itemAction".
    public let action: String?
    public let param: String?
    public let index: Int?
    public let blocksPointer: Bool?

    public let props: QuadNodeProps?
    public let children: [QuadNode]?
}

// MARK: - Bundle Tokens

public struct QuadDiamondBgTokens: Codable, Sendable {
    public let tileLight: String
    public let tileDark: String
    public let topGlow: String
    public let vignette: String
    public let tileSize: Double
}

public struct QuadBundleButtonToken: Codable, Sendable {
    public let top: String
    public let bot: String
    public let lip: String
    public let stroke: String
    public let gloss: Double
    public let text: String
}

public struct QuadBundleTrayToken: Codable, Sendable {
    public let top: String
    public let bot: String
    public let bevel: String
    public let slotWell: String
    public let nextBg: String
    public let stroke: String
    public let grainAlpha: Double
}

public struct QuadNavBarTokens: Codable, Sendable {
    public let top: String
    public let bot: String
    public let rim: String
    public let seam: String
    public let activeTop: String
    public let activeBot: String
    public let arrow: String
    public let height: Double
    public let activePop: Double
    public let activeRatio: Double
}

public struct QuadElixirTokens: Codable, Sendable {
    public let fillTop: String
    public let fillMid: String
    public let fillBot: String
    public let track: String
    public let goldRim: String
}

public struct QuadUiTokens: Codable, Sendable {
    public let diamondBg: QuadDiamondBgTokens
    public let buttons: [String: QuadBundleButtonToken]
    public let trays: [String: QuadBundleTrayToken]
    public let navBar: QuadNavBarTokens
    public let rarity: [String: String]
    public let elixir: QuadElixirTokens
}

public struct QuadUiBundle: Codable, Sendable {
    public let version: Int
    public let designWidth: Double
    public let designHeight: Double
    public let tokens: QuadUiTokens
    public let screens: [String: QuadNode]

    public func screenRoot(for key: QuadScreenKey) -> QuadNode? {
        screens[key.rawValue]
    }
}

// MARK: - Bundle Loader

public enum QuadUiBundleError: Error, CustomStringConvertible {
    case fileNotFound(String)
    case versionMismatch(expected: Int, actual: Int)
    case decodeFailed(String)

    public var description: String {
        switch self {
        case .fileNotFound(let msg): return "QuadUI bundle not found: \(msg)"
        case .versionMismatch(let exp, let act): return "QuadUI bundle version mismatch (expected \(exp), got \(act))"
        case .decodeFailed(let msg): return "QuadUI bundle decode failed: \(msg)"
        }
    }
}

public enum QuadUiBundleLoader {
    public static func load(assetsRoot: URL?) throws -> QuadUiBundle {
        var candidates: [URL] = []
        if let assetsRoot {
            candidates.append(assetsRoot.appendingPathComponent(QuadUIGen.bundleRelativePath))
        }
        if let resourcePublic = Bundle.main.resourceURL?.appendingPathComponent("public") {
            let url = resourcePublic.appendingPathComponent(QuadUIGen.bundleRelativePath)
            if !candidates.contains(url) {
                candidates.append(url)
            }
        }
        let cwdFallback = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("public")
            .appendingPathComponent(QuadUIGen.bundleRelativePath)
        if !candidates.contains(cwdFallback) {
            candidates.append(cwdFallback)
        }

        guard let found = candidates.first(where: { FileManager.default.fileExists(atPath: $0.path) }) else {
            let paths = candidates.map(\.path).joined(separator: ", ")
            throw QuadUiBundleError.fileNotFound(paths)
        }

        let data: Data
        do {
            data = try Data(contentsOf: found)
        } catch {
            throw QuadUiBundleError.decodeFailed(error.localizedDescription)
        }

        let bundle: QuadUiBundle
        do {
            bundle = try JSONDecoder().decode(QuadUiBundle.self, from: data)
        } catch {
            throw QuadUiBundleError.decodeFailed(error.localizedDescription)
        }

        guard bundle.version == QuadUIGen.bundleVersion else {
            throw QuadUiBundleError.versionMismatch(expected: QuadUIGen.bundleVersion, actual: bundle.version)
        }
        return bundle
    }
}

// MARK: - Runtime State & Solver Output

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

public struct QuadRect: Sendable, Equatable {
    public let x: Double
    public let y: Double
    public let w: Double
    public let h: Double

    public init(x: Double, y: Double, w: Double, h: Double) {
        self.x = x
        self.y = y
        self.w = w
        self.h = h
    }

    public var cgRect: CGRect {
        CGRect(x: x, y: y, width: max(0, w), height: max(0, h))
    }

    public func contains(x px: Double, y py: Double) -> Bool {
        px >= x && px <= x + w && py >= y && py <= y + h
    }

    public func intersected(_ other: QuadRect) -> QuadRect {
        let nx = max(x, other.x)
        let ny = max(y, other.y)
        let nr = min(x + w, other.x + other.w)
        let nb = min(y + h, other.y + other.h)
        return QuadRect(x: nx, y: ny, w: max(0, nr - nx), h: max(0, nb - ny))
    }
}

public struct QuadResolvedProps: Sendable {
    public var strings: [String: String] = [:]
    public var numbers: [String: Double] = [:]
    public var bools: [String: Bool] = [:]
    public var tabs: [QuadNavTabDef] = []

    public func str(_ key: String) -> String? { strings[key] }
    public func num(_ key: String) -> Double? { numbers[key] }
    public func bool(_ key: String) -> Bool? { bools[key] }
}

public struct QuadDrawOp: Sendable {
    public let id: String?
    public let kind: QuadNodeKind
    public let rect: QuadRect
    public let clip: QuadRect?
    public let props: QuadResolvedProps
    public let index: Int?
    public let action: QuadActionId?
    public let param: String?
}

public struct QuadHitRect: Sendable {
    public let id: String?
    public let rect: QuadRect
    public let clip: QuadRect?
    public let action: QuadActionId
    public let param: String?
    public let index: Int?
    public let blocksPointer: Bool
    public let cursor: String?
}

public struct QuadScrollBounds: Sendable {
    public let key: String
    public let rect: QuadRect
    public let maxScroll: Double
}

public struct QuadLayoutResult: Sendable {
    public let width: Double
    public let height: Double
    public let draws: [QuadDrawOp]
    public let hits: [QuadHitRect]
    public let scrollRanges: [String: Double]
    public let scrollBounds: [QuadScrollBounds]
}

// MARK: - Condition, String Interpolation & Layout Solver

public enum QuadLayoutSolver {
    public static func evalCondition(_ expr: String?, state: QuadUiState, item: QuadUiRepeatItem? = nil) -> Bool {
        guard let raw = expr else { return true }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }
        let parts = trimmed.split(whereSeparator: { $0.isWhitespace })
        for partSub in parts {
            let part = String(partSub)
            let neg = part.hasPrefix("!")
            let key = neg ? String(part.dropFirst()) : part
            let val: Bool
            if key == "true" {
                val = true
            } else if key == "false" {
                val = false
            } else if key == "itemSelected" {
                val = item?.selected ?? false
            } else if key == "itemDisabled" {
                val = item?.disabled ?? false
            } else {
                val = state.flags[key] ?? false
            }
            if neg ? val : !val {
                return false
            }
        }
        return true
    }

    public static func resolveString(
        _ template: String?,
        state: QuadUiState,
        item: QuadUiRepeatItem? = nil,
        itemIdx: Int = 0
    ) -> String {
        guard let template, !template.isEmpty else { return "" }
        if !template.contains("$") { return template }

        var result = ""
        result.reserveCapacity(template.count + 8)
        var idx = template.startIndex
        while idx < template.endIndex {
            let ch = template[idx]
            if ch == "$" {
                let nextIdx = template.index(after: idx)
                if nextIdx < template.endIndex, isIdentStart(template[nextIdx]) {
                    var endIdx = template.index(after: nextIdx)
                    while endIdx < template.endIndex, isIdentContinue(template[endIdx]) {
                        endIdx = template.index(after: endIdx)
                    }
                    let varName = String(template[nextIdx..<endIdx])
                    result.append(lookupStringVar(varName, state: state, item: item, itemIdx: itemIdx))
                    idx = endIdx
                    continue
                }
            }
            result.append(ch)
            idx = template.index(after: idx)
        }
        return result
    }

    private static func isIdentStart(_ ch: Character) -> Bool {
        ch.isLetter || ch == "_"
    }

    private static func isIdentContinue(_ ch: Character) -> Bool {
        ch.isLetter || ch.isNumber || ch == "_"
    }

    private static func formatCompactNumber(_ n: Double) -> String {
        if abs(n - n.rounded()) < 0.0001 {
            return String(Int(n.rounded()))
        }
        return String(format: "%.1f", n)
    }

    private static func lookupStringVar(
        _ name: String,
        state: QuadUiState,
        item: QuadUiRepeatItem?,
        itemIdx: Int
    ) -> String {
        if let item {
            switch name {
            case "itemId": return item.id
            case "itemLabel": return item.label
            case "itemSub": return item.sub ?? ""
            case "itemArt": return item.art ?? ""
            case "itemRarity": return item.rarity ?? "common"
            case "itemBadge": return item.badge ?? ""
            case "itemHotkey": return item.hotkey ?? ""
            case "itemAction": return item.action ?? ""
            case "itemParam": return item.param ?? item.id
            case "itemCost": return item.cost.map { formatCompactNumber($0) } ?? ""
            case "itemIdx", "itemIndex": return String(itemIdx)
            default: break
            }
        }
        if let s = state.strings[name] { return s }
        if let n = state.numbers[name] { return formatCompactNumber(n) }
        return ""
    }

    private static func lookupRepeatNumber(_ name: String, item: QuadUiRepeatItem?, itemIdx: Int) -> Double? {
        guard let item else { return nil }
        switch name {
        case "itemCost": return item.cost ?? 0
        case "itemCurtain": return item.curtain ?? 0
        case "itemCycle": return item.cycleSlide ?? 0
        case "itemDeal": return item.dealDelay ?? 0
        case "itemFlash": return item.readyFlash ?? 0
        case "itemIdx", "itemIndex": return Double(itemIdx)
        default: return nil
        }
    }

    private static func resolveNumBind(_ key: String?, state: QuadUiState, item: QuadUiRepeatItem?, itemIdx: Int) -> Double? {
        guard let key else { return nil }
        if let v = lookupRepeatNumber(key, item: item, itemIdx: itemIdx) { return v }
        return state.numbers[key] ?? 0
    }

    private static func resolveStrBind(
        _ key: String?,
        state: QuadUiState,
        item: QuadUiRepeatItem?,
        itemIdx: Int,
        fallbackToLiteral: Bool = false
    ) -> String? {
        guard let key else { return nil }
        if let item {
            switch key {
            case "itemId": return item.id
            case "itemRarity": return item.rarity ?? "common"
            case "itemBadge": return item.badge ?? ""
            case "itemHotkey": return item.hotkey ?? ""
            default: break
            }
        }
        if let s = state.strings[key] { return s }
        return fallbackToLiteral ? key : ""
    }

    public static func resolveProps(
        _ raw: QuadNodeProps?,
        state: QuadUiState,
        item: QuadUiRepeatItem? = nil,
        itemIdx: Int = 0
    ) -> QuadResolvedProps {
        var out = QuadResolvedProps()
        guard let raw else { return out }

        if let v = raw.topHex { out.strings["topHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.botHex { out.strings["botHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.strokeHex { out.strings["strokeHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.strokeW { out.numbers["strokeW"] = v }
        if let v = raw.radius { out.numbers["radius"] = v }
        if let v = raw.lipHex { out.strings["lipHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.lipH { out.numbers["lipH"] = v }
        if let v = raw.gloss { out.numbers["gloss"] = v }
        if let v = raw.innerShadow { out.bools["innerShadow"] = v }
        if let v = raw.variant { out.strings["variant"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.themeBind {
            out.strings["theme"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx, fallbackToLiteral: true) ?? "wood"
        }
        if let v = raw.accentBarHex { out.strings["accentBarHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }

        if let v = raw.label { out.strings["label"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.subLabel { out.strings["subLabel"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.icon { out.strings["icon"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.iconColor { out.strings["iconColor"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.iconSize { out.numbers["iconSize"] = v }

        if let v = raw.text { out.strings["text"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.fontSize { out.numbers["fontSize"] = v }
        if let v = raw.bold { out.bools["bold"] = v }
        if let v = raw.colorHex { out.strings["colorHex"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.shadowDy { out.numbers["shadowDy"] = v }
        if let v = raw.textAlign { out.strings["textAlign"] = v }
        if let v = raw.shrinkToFit { out.bools["shrinkToFit"] = v }

        if let v = raw.artKey { out.strings["artKey"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.alpha { out.numbers["alpha"] = v }

        if let v = raw.valueBind {
            out.strings["value"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? ""
        } else if let v = raw.value {
            out.strings["value"] = resolveString(v, state: state, item: item, itemIdx: itemIdx)
        }
        if let v = raw.showMax { out.strings["showMax"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.pulseBind { out.bools["pulse"] = evalCondition(v, state: state, item: item) }
        if let v = raw.goldGlowBind { out.bools["goldGlow"] = evalCondition(v, state: state, item: item) }

        if let v = raw.earnedBind { out.bools["earned"] = evalCondition(v, state: state, item: item) }
        if let v = raw.teamBand { out.strings["teamBand"] = v }
        if let v = raw.starburstBind { out.bools["starburst"] = evalCondition(v, state: state, item: item) }

        if let v = raw.team { out.strings["team"] = v }
        if let v = raw.medalText { out.strings["medalText"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }

        if let v = raw.ratioBind { out.numbers["ratio"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.fillTopHex { out.strings["fillTopHex"] = v }
        if let v = raw.fillBotHex { out.strings["fillBotHex"] = v }
        if let v = raw.trackHex { out.strings["trackHex"] = v }
        if let v = raw.ticks { out.numbers["ticks"] = Double(v) }
        if let v = raw.shimmerBind { out.bools["shimmer"] = evalCondition(v, state: state, item: item) }
        if let v = raw.goldBorderBind { out.bools["goldBorder"] = evalCondition(v, state: state, item: item) }
        if let v = raw.centerTextBind { out.strings["centerText"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? "" }

        if let v = raw.haloHex { out.strings["haloHex"] = v }
        if let v = raw.ribbonText { out.strings["ribbonText"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.titleText { out.strings["titleText"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }
        if let v = raw.subText { out.strings["subText"] = resolveString(v, state: state, item: item, itemIdx: itemIdx) }

        if let tabs = raw.tabs { out.tabs = tabs }
        if let v = raw.activeTabBind {
            out.strings["activeTab"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx, fallbackToLiteral: true) ?? ""
        }

        if let v = raw.cardIdBind { out.strings["cardId"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? "" }
        if let v = raw.costBind { out.numbers["cost"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.rarityBind { out.strings["rarity"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? "common" }
        if let v = raw.costPlacement { out.strings["costPlacement"] = v }
        if let v = raw.selectedBind { out.bools["selected"] = evalCondition(v, state: state, item: item) }
        if let v = raw.disabledBind { out.bools["disabled"] = evalCondition(v, state: state, item: item) }
        if let v = raw.curtainBind { out.numbers["curtainRatio"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.badgeBind { out.strings["badge"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? "" }
        if let v = raw.hotkeyBind { out.strings["hotkey"] = resolveStrBind(v, state: state, item: item, itemIdx: itemIdx) ?? "" }
        if let v = raw.cycleSlideBind { out.numbers["cycleSlide"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.dealDelayBind { out.numbers["dealDelay"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.readyFlashBind { out.numbers["readyFlash"] = resolveNumBind(v, state: state, item: item, itemIdx: itemIdx) ?? 0 }
        if let v = raw.liftPx { out.numbers["liftPx"] = v }

        if let v = raw.fieldKey { out.strings["fieldKey"] = v }
        if let v = raw.placeholder { out.strings["placeholder"] = v }
        if let v = raw.maxLen { out.numbers["maxLen"] = Double(v) }
        if let v = raw.focusedBind { out.bools["focused"] = evalCondition(v, state: state, item: item) }

        return out
    }

    private struct ExpandedChild {
        let node: QuadNode
        let item: QuadUiRepeatItem?
        let itemIdx: Int?
    }

    private static func expandChildren(
        of parent: QuadNode,
        state: QuadUiState,
        inheritedItem: QuadUiRepeatItem?,
        inheritedItemIdx: Int?
    ) -> [ExpandedChild] {
        guard let children = parent.children, !children.isEmpty else { return [] }
        if let repeatKey = parent.repeat {
            let items = state.lists[repeatKey] ?? []
            let template = children[0]
            var result: [ExpandedChild] = []
            result.reserveCapacity(items.count)
            for (idx, item) in items.enumerated() {
                if evalCondition(template.visibleWhen, state: state, item: item) {
                    result.append(ExpandedChild(node: template, item: item, itemIdx: idx))
                }
            }
            return result
        }

        var result: [ExpandedChild] = []
        result.reserveCapacity(children.count)
        for child in children {
            if evalCondition(child.visibleWhen, state: state, item: inheritedItem) {
                result.append(ExpandedChild(node: child, item: inheritedItem, itemIdx: inheritedItemIdx))
            }
        }
        return result
    }

    private static func clampSize(_ value: Double, min minVal: Double?, max maxVal: Double?) -> Double {
        var v = value
        if let minVal { v = Swift.max(minVal, v) }
        if let maxVal { v = Swift.min(maxVal, v) }
        return Swift.max(0, v)
    }

    private static func resolveCrossSize(
        type: QuadSizeUnit?,
        val: Double?,
        avail: Double,
        minVal: Double?,
        maxVal: Double?
    ) -> Double {
        let raw: Double
        switch type ?? .fill {
        case .px:
            raw = val ?? 0
        case .pct:
            raw = avail * ((val ?? 100) / 100.0)
        case .fill, .flex:
            raw = avail
        }
        return clampSize(raw, min: minVal, max: maxVal)
    }

    private static func resolveAbsRect(
        node: QuadNode,
        parentRect: QuadRect,
        state: QuadUiState,
        item: QuadUiRepeatItem?,
        itemIdx: Int
    ) -> QuadRect {
        let w: Double
        if let wt = node.wType {
            w = resolveCrossSize(type: wt, val: node.wVal, avail: parentRect.w, minVal: node.minW, maxVal: node.maxW)
        } else if let l = node.left, let r = node.right {
            w = clampSize(parentRect.w - l - r, min: node.minW, max: node.maxW)
        } else {
            w = clampSize(parentRect.w, min: node.minW, max: node.maxW)
        }

        let h: Double
        if let ht = node.hType {
            h = resolveCrossSize(type: ht, val: node.hVal, avail: parentRect.h, minVal: node.minH, maxVal: node.maxH)
        } else if let t = node.top, let b = node.bottom {
            h = clampSize(parentRect.h - t - b, min: node.minH, max: node.maxH)
        } else {
            h = clampSize(parentRect.h, min: node.minH, max: node.maxH)
        }

        let baseX: Double
        if let l = node.left {
            baseX = parentRect.x + l
        } else if let r = node.right {
            baseX = parentRect.x + parentRect.w - r - w
        } else {
            baseX = parentRect.x + (parentRect.w - w) * 0.5
        }

        let baseY: Double
        if let t = node.top {
            baseY = parentRect.y + t
        } else if let b = node.bottom {
            baseY = parentRect.y + parentRect.h - b - h
        } else {
            baseY = parentRect.y + (parentRect.h - h) * 0.5
        }

        let dx = resolveNumBind(node.dxBind, state: state, item: item, itemIdx: itemIdx) ?? 0
        let dy = resolveNumBind(node.dyBind, state: state, item: item, itemIdx: itemIdx) ?? 0
        return QuadRect(x: baseX + dx, y: baseY + dy, w: w, h: h)
    }

    public static func computeNavTabRects(
        barRect: QuadRect,
        tabs: [QuadNavTabDef],
        activeTab: String,
        tokens: QuadNavBarTokens
    ) -> [QuadRect] {
        guard !tabs.isEmpty else { return [] }
        let ratio = tokens.activeRatio
        let pop = tokens.activePop
        let hasActive = tabs.contains { $0.id == activeTab }
        let totalUnits = Double(tabs.count - (hasActive ? 1 : 0)) + (hasActive ? ratio : 0)
        guard totalUnits > 0 else { return [] }

        var cursorX = barRect.x
        var result: [QuadRect] = []
        result.reserveCapacity(tabs.count)
        for tab in tabs {
            let isActive = (tab.id == activeTab)
            let w = barRect.w * (isActive ? ratio : 1.0) / totalUnits
            if isActive {
                result.append(QuadRect(x: cursorX, y: barRect.y - pop, w: w, h: barRect.h + pop))
            } else {
                result.append(QuadRect(x: cursorX, y: barRect.y, w: w, h: barRect.h))
            }
            cursorX += w
        }
        return result
    }

    private static func intersectClip(_ a: QuadRect?, _ b: QuadRect?) -> QuadRect? {
        switch (a, b) {
        case (nil, nil): return nil
        case (let r?, nil), (nil, let r?): return r
        case (let r1?, let r2?): return r1.intersected(r2)
        }
    }

    private struct LinearLayoutItem {
        let child: ExpandedChild
        var mainSize: Double
        var isFlex: Bool
        var weight: Double
        let minMain: Double?
        let maxMain: Double?
    }

    private struct WalkContext {
        let bundle: QuadUiBundle
        let state: QuadUiState
        let scrollOffsets: [String: Double]
        var draws: [QuadDrawOp] = []
        var hits: [QuadHitRect] = []
        var scrollRanges: [String: Double] = [:]
        var scrollBounds: [QuadScrollBounds] = []
    }

    public static func evaluate(
        screen: QuadScreenKey,
        bundle: QuadUiBundle,
        width: Double,
        height: Double,
        state: QuadUiState,
        scrollOffsets: [String: Double] = [:]
    ) -> QuadLayoutResult {
        guard let root = bundle.screenRoot(for: screen) else {
            return QuadLayoutResult(width: width, height: height, draws: [], hits: [], scrollRanges: [:], scrollBounds: [])
        }
        if !evalCondition(root.visibleWhen, state: state, item: nil) {
            return QuadLayoutResult(width: width, height: height, draws: [], hits: [], scrollRanges: [:], scrollBounds: [])
        }
        var ctx = WalkContext(bundle: bundle, state: state, scrollOffsets: scrollOffsets)
        let rootRect = QuadRect(x: 0, y: 0, w: width, h: height)
        walkNode(root, rect: rootRect, clip: nil, item: nil, itemIdx: nil, ctx: &ctx)
        return QuadLayoutResult(
            width: width,
            height: height,
            draws: ctx.draws,
            hits: ctx.hits,
            scrollRanges: ctx.scrollRanges,
            scrollBounds: ctx.scrollBounds
        )
    }

    public static func hitTest(x: Double, y: Double, layout: QuadLayoutResult) -> QuadHitRect? {
        for hit in layout.hits.reversed() {
            if let clip = hit.clip, !clip.contains(x: x, y: y) {
                continue
            }
            if hit.rect.contains(x: x, y: y) {
                return hit
            }
        }
        return nil
    }

    private static func emitHitIfInteractive(
        _ node: QuadNode,
        rect: QuadRect,
        clip: QuadRect?,
        resolvedProps: QuadResolvedProps,
        item: QuadUiRepeatItem?,
        itemIdx: Int?,
        ctx: inout WalkContext
    ) {
        if node.kind == .navBar {
            let tabs = resolvedProps.tabs
            let activeTab = resolvedProps.str("activeTab") ?? ""
            let tabRects = computeNavTabRects(barRect: rect, tabs: tabs, activeTab: activeTab, tokens: ctx.bundle.tokens.navBar)
            for (idx, tab) in tabs.enumerated() where idx < tabRects.count {
                ctx.hits.append(
                    QuadHitRect(
                        id: tab.id,
                        rect: tabRects[idx],
                        clip: nil,
                        action: .switchTab,
                        param: tab.param ?? tab.id,
                        index: idx,
                        blocksPointer: true,
                        cursor: "pointer"
                    )
                )
            }
            return
        }

        let actionStr = node.action.map { resolveString($0, state: ctx.state, item: item, itemIdx: itemIdx ?? 0) }
        let resolvedAction = actionStr.flatMap { QuadActionId(rawValue: $0) }
        let hasAction = resolvedAction != nil && resolvedAction != .none
        let blocks = node.blocksPointer ?? false

        if hasAction || blocks {
            let hitIndex = (node.index == -1) ? (itemIdx ?? 0) : (node.index ?? itemIdx)
            let paramStr = node.param.map { resolveString($0, state: ctx.state, item: item, itemIdx: itemIdx ?? 0) }
            let isInput = (node.kind == .textInput)
            let cursor: String? = hasAction ? (isInput ? "text" : "pointer") : nil
            ctx.hits.append(
                QuadHitRect(
                    id: node.id,
                    rect: rect,
                    clip: clip,
                    action: resolvedAction ?? .none,
                    param: paramStr,
                    index: hitIndex,
                    blocksPointer: blocks || hasAction,
                    cursor: cursor
                )
            )
        }
    }

    private static func walkNode(
        _ node: QuadNode,
        rect: QuadRect,
        clip: QuadRect?,
        item: QuadUiRepeatItem?,
        itemIdx: Int?,
        ctx: inout WalkContext
    ) {
        let resolvedProps = resolveProps(node.props, state: ctx.state, item: item, itemIdx: itemIdx ?? 0)
        ctx.draws.append(
            QuadDrawOp(
                id: node.id,
                kind: node.kind,
                rect: rect,
                clip: clip,
                props: resolvedProps,
                index: itemIdx ?? node.index,
                action: node.action.flatMap {
                    QuadActionId(rawValue: resolveString($0, state: ctx.state, item: item, itemIdx: itemIdx ?? 0))
                },
                param: node.param.map { resolveString($0, state: ctx.state, item: item, itemIdx: itemIdx ?? 0) }
            )
        )

        emitHitIfInteractive(node, rect: rect, clip: clip, resolvedProps: resolvedProps, item: item, itemIdx: itemIdx, ctx: &ctx)

        let expanded = expandChildren(of: node, state: ctx.state, inheritedItem: item, inheritedItemIdx: itemIdx)
        if expanded.isEmpty { return }

        let padArr = node.pad ?? []
        let padT = padArr.count > 0 ? padArr[0] : 0
        let padR = padArr.count > 1 ? padArr[1] : 0
        let padB = padArr.count > 2 ? padArr[2] : 0
        let padL = padArr.count > 3 ? padArr[3] : 0

        let innerRect = QuadRect(
            x: rect.x + padL,
            y: rect.y + padT,
            w: max(0, rect.w - padL - padR),
            h: max(0, rect.h - padT - padB)
        )

        let isClipped = (node.clip == true) || (node.scrollKey != nil)
        let childClip = isClipped ? intersectClip(clip, rect) : clip

        switch node.kind {
        case .vbox, .hbox:
            layoutLinearChildren(
                parent: node,
                parentRect: rect,
                innerRect: innerRect,
                childClip: childClip,
                children: expanded,
                ctx: &ctx
            )
        case .grid:
            layoutGridChildren(
                parent: node,
                parentRect: rect,
                innerRect: innerRect,
                childClip: childClip,
                children: expanded,
                ctx: &ctx
            )
        default:
            for exp in expanded {
                let c = exp.node
                let childRect = resolveAbsRect(
                    node: c,
                    parentRect: (c.pos == "abs") ? rect : innerRect,
                    state: ctx.state,
                    item: exp.item,
                    itemIdx: exp.itemIdx ?? 0
                )
                walkNode(c, rect: childRect, clip: childClip, item: exp.item, itemIdx: exp.itemIdx, ctx: &ctx)
            }
        }
    }

    private static func layoutLinearChildren(
        parent: QuadNode,
        parentRect: QuadRect,
        innerRect: QuadRect,
        childClip: QuadRect?,
        children: [ExpandedChild],
        ctx: inout WalkContext
    ) {
        let isVbox = (parent.kind == .vbox)
        let gap = parent.gap ?? 0
        let align = parent.align ?? .stretch
        let justify = parent.justify ?? .start

        var absChildren: [ExpandedChild] = []
        var flowChildren: [ExpandedChild] = []
        for exp in children {
            if exp.node.pos == "abs" {
                absChildren.append(exp)
            } else {
                flowChildren.append(exp)
            }
        }

        if !flowChildren.isEmpty {
            let mainAvail = isVbox ? innerRect.h : innerRect.w
            let crossAvail = isVbox ? innerRect.w : innerRect.h
            let totalGap = flowChildren.count > 1 ? gap * Double(flowChildren.count - 1) : 0
            let availAfterGap = max(0, mainAvail - totalGap)

            var items: [LinearLayoutItem] = []
            items.reserveCapacity(flowChildren.count)
            var fixedSum = 0.0

            for exp in flowChildren {
                let c = exp.node
                let mType = isVbox ? c.hType : c.wType
                let mVal = isVbox ? c.hVal : c.wVal
                let minM = isVbox ? c.minH : c.minW
                let maxM = isVbox ? c.maxH : c.maxW

                switch mType ?? .flex {
                case .px:
                    let sz = clampSize(mVal ?? 0, min: minM, max: maxM)
                    fixedSum += sz
                    items.append(LinearLayoutItem(child: exp, mainSize: sz, isFlex: false, weight: 0, minMain: minM, maxMain: maxM))
                case .pct:
                    let sz = clampSize(mainAvail * ((mVal ?? 100) / 100.0), min: minM, max: maxM)
                    fixedSum += sz
                    items.append(LinearLayoutItem(child: exp, mainSize: sz, isFlex: false, weight: 0, minMain: minM, maxMain: maxM))
                case .fill:
                    if parent.scrollKey != nil {
                        let sz = clampSize(mainAvail, min: minM, max: maxM)
                        fixedSum += sz
                        items.append(LinearLayoutItem(child: exp, mainSize: sz, isFlex: false, weight: 0, minMain: minM, maxMain: maxM))
                    } else {
                        items.append(LinearLayoutItem(child: exp, mainSize: 0, isFlex: true, weight: 1, minMain: minM, maxMain: maxM))
                    }
                case .flex:
                    items.append(LinearLayoutItem(child: exp, mainSize: 0, isFlex: true, weight: max(0.001, mVal ?? 1), minMain: minM, maxMain: maxM))
                }
            }

            // Iterative flex clamp distribution matching layoutSolver.ts
            var rem = max(0, availAfterGap - fixedSum)
            var activeIndices = items.indices.filter { items[$0].isFlex }
            while !activeIndices.isEmpty {
                let totalWeight = activeIndices.reduce(0.0) { $0 + items[$1].weight }
                if totalWeight <= 0 { break }
                var clampedAny = false
                var nextActive: [Int] = []
                for idx in activeIndices {
                    let raw = rem * (items[idx].weight / totalWeight)
                    let clamped = clampSize(raw, min: items[idx].minMain, max: items[idx].maxMain)
                    if abs(clamped - raw) > 0.001 {
                        items[idx].mainSize = clamped
                        rem = max(0, rem - clamped)
                        clampedAny = true
                    } else {
                        items[idx].mainSize = raw
                        nextActive.append(idx)
                    }
                }
                if !clampedAny { break }
                activeIndices = nextActive
            }

            let contentMain = items.reduce(0.0) { $0 + $1.mainSize } + totalGap
            var startMain = isVbox ? innerRect.y : innerRect.x
            var effectiveGap = gap

            if parent.scrollKey == nil {
                let slack = max(0, mainAvail - contentMain)
                switch justify {
                case .start:
                    break
                case .center:
                    startMain += slack * 0.5
                case .end:
                    startMain += slack
                case .between:
                    if items.count > 1 {
                        effectiveGap = gap + slack / Double(items.count - 1)
                    }
                }
            }

            var scrollOffset = 0.0
            if let sk = parent.scrollKey {
                let maxScroll = max(0, contentMain - mainAvail)
                ctx.scrollRanges[sk] = maxScroll
                ctx.scrollBounds.append(QuadScrollBounds(key: sk, rect: parentRect, maxScroll: maxScroll))
                scrollOffset = min(max(0, ctx.scrollOffsets[sk] ?? 0), maxScroll)
            }

            var cursor = startMain - scrollOffset
            for item in items {
                let c = item.child.node
                let cCrossType = isVbox ? c.wType : c.hType
                let cCrossVal = isVbox ? c.wVal : c.hVal
                let cMinCross = isVbox ? c.minW : c.minH
                let cMaxCross = isVbox ? c.maxW : c.maxH

                let crossSize = resolveCrossSize(
                    type: cCrossType,
                    val: cCrossVal,
                    avail: crossAvail,
                    minVal: cMinCross,
                    maxVal: cMaxCross
                )

                let crossStartBase = isVbox ? innerRect.x : innerRect.y
                let crossOffset: Double
                switch align {
                case .start, .stretch:
                    crossOffset = 0
                case .center:
                    crossOffset = (crossAvail - crossSize) * 0.5
                case .end:
                    crossOffset = crossAvail - crossSize
                }

                let dx = resolveNumBind(c.dxBind, state: ctx.state, item: item.child.item, itemIdx: item.child.itemIdx ?? 0) ?? 0
                let dy = resolveNumBind(c.dyBind, state: ctx.state, item: item.child.item, itemIdx: item.child.itemIdx ?? 0) ?? 0

                let childRect = isVbox
                    ? QuadRect(x: crossStartBase + crossOffset + dx, y: cursor + dy, w: crossSize, h: item.mainSize)
                    : QuadRect(x: cursor + dx, y: crossStartBase + crossOffset + dy, w: item.mainSize, h: crossSize)

                walkNode(c, rect: childRect, clip: childClip, item: item.child.item, itemIdx: item.child.itemIdx, ctx: &ctx)
                cursor += item.mainSize + effectiveGap
            }
        } else if let sk = parent.scrollKey {
            ctx.scrollRanges[sk] = 0
            ctx.scrollBounds.append(QuadScrollBounds(key: sk, rect: parentRect, maxScroll: 0))
        }

        for exp in absChildren {
            let childRect = resolveAbsRect(
                node: exp.node,
                parentRect: parentRect,
                state: ctx.state,
                item: exp.item,
                itemIdx: exp.itemIdx ?? 0
            )
            walkNode(exp.node, rect: childRect, clip: childClip, item: exp.item, itemIdx: exp.itemIdx, ctx: &ctx)
        }
    }

    private static func layoutGridChildren(
        parent: QuadNode,
        parentRect: QuadRect,
        innerRect: QuadRect,
        childClip: QuadRect?,
        children: [ExpandedChild],
        ctx: inout WalkContext
    ) {
        let cols = max(1, parent.cols ?? 4)
        let colGap = parent.gap ?? 0
        let rowGap = parent.rowGap ?? colGap
        let cellW = max(0, (innerRect.w - colGap * Double(cols - 1)) / Double(cols))

        var absChildren: [ExpandedChild] = []
        var flowChildren: [ExpandedChild] = []
        for exp in children {
            if exp.node.pos == "abs" {
                absChildren.append(exp)
            } else {
                flowChildren.append(exp)
            }
        }

        let rows = (flowChildren.count + cols - 1) / cols
        var rowHeights: [Double] = Array(repeating: 0, count: rows)
        for r in 0..<rows {
            var maxH = 0.0
            for cIdx in 0..<cols {
                let idx = r * cols + cIdx
                guard idx < flowChildren.count else { break }
                let child = flowChildren[idx].node
                let h: Double
                switch child.hType ?? .px {
                case .px:
                    h = clampSize(child.hVal ?? cellW * 1.15, min: child.minH, max: child.maxH)
                case .pct:
                    h = clampSize(innerRect.h * ((child.hVal ?? 25) / 100.0), min: child.minH, max: child.maxH)
                case .fill, .flex:
                    if rows > 0 && parent.scrollKey == nil {
                        let availPerRow = max(0, (innerRect.h - rowGap * Double(rows - 1)) / Double(rows))
                        h = clampSize(availPerRow, min: child.minH, max: child.maxH)
                    } else {
                        h = clampSize(cellW * 1.15, min: child.minH, max: child.maxH)
                    }
                }
                if h > maxH { maxH = h }
            }
            rowHeights[r] = maxH
        }

        let contentH = rowHeights.reduce(0, +) + (rows > 1 ? rowGap * Double(rows - 1) : 0)
        var scrollOffset = 0.0
        if let sk = parent.scrollKey {
            let maxScroll = max(0, contentH - innerRect.h)
            ctx.scrollRanges[sk] = maxScroll
            ctx.scrollBounds.append(QuadScrollBounds(key: sk, rect: parentRect, maxScroll: maxScroll))
            scrollOffset = min(max(0, ctx.scrollOffsets[sk] ?? 0), maxScroll)
        }

        var rowY = innerRect.y - scrollOffset
        for r in 0..<rows {
            let rh = rowHeights[r]
            for cIdx in 0..<cols {
                let idx = r * cols + cIdx
                guard idx < flowChildren.count else { break }
                let exp = flowChildren[idx]
                let child = exp.node
                let cw = resolveCrossSize(
                    type: child.wType,
                    val: child.wVal,
                    avail: cellW,
                    minVal: child.minW,
                    maxVal: child.maxW
                )
                let cx = innerRect.x + Double(cIdx) * (cellW + colGap) + (cellW - cw) * 0.5
                let dx = resolveNumBind(child.dxBind, state: ctx.state, item: exp.item, itemIdx: exp.itemIdx ?? 0) ?? 0
                let dy = resolveNumBind(child.dyBind, state: ctx.state, item: exp.item, itemIdx: exp.itemIdx ?? 0) ?? 0
                let childRect = QuadRect(x: cx + dx, y: rowY + dy, w: cw, h: rh)
                walkNode(child, rect: childRect, clip: childClip, item: exp.item, itemIdx: exp.itemIdx, ctx: &ctx)
            }
            rowY += rh + rowGap
        }

        for exp in absChildren {
            let childRect = resolveAbsRect(
                node: exp.node,
                parentRect: parentRect,
                state: ctx.state,
                item: exp.item,
                itemIdx: exp.itemIdx ?? 0
            )
            walkNode(exp.node, rect: childRect, clip: childClip, item: exp.item, itemIdx: exp.itemIdx, ctx: &ctx)
        }
    }
}
