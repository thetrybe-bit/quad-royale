import AppKit
import Foundation
import QuartzCore

// MARK: - Shared AppKit Helpers

@MainActor
final class FlippedContentView: NSView {
    override var isFlipped: Bool { true }
}

@MainActor
final class StyledActionButton: NSButton {
    private var normalBg: NSColor
    private var hoverBg: NSColor
    private var textColor: NSColor
    private var borderCol: NSColor
    private var trackingRef: NSTrackingArea?
    private var isHovered: Bool = false

    init(
        title: String,
        bgColor: NSColor,
        hoverColor: NSColor? = nil,
        textColor: NSColor = .white,
        borderColor: NSColor = NSColor(white: 1.0, alpha: 0.16),
        fontSize: CGFloat = 13.5,
        weight: NSFont.Weight = .semibold,
        cornerRadius: CGFloat = 10.0,
        target: AnyObject? = nil,
        action: Selector? = nil
    ) {
        self.normalBg = bgColor
        self.hoverBg = hoverColor ?? bgColor.blended(withFraction: 0.16, of: .white) ?? bgColor
        self.textColor = textColor
        self.borderCol = borderColor
        super.init(frame: .zero)
        self.isBordered = false
        self.wantsLayer = true
        self.layer?.cornerRadius = cornerRadius
        self.layer?.borderWidth = 1.0
        self.font = NSFont.systemFont(ofSize: fontSize, weight: weight)
        self.target = target
        self.action = action
        self.setButtonTitle(title)
        applyVisualStyle()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setButtonTitle(_ title: String) {
        self.title = title
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
            .font: self.font ?? NSFont.systemFont(ofSize: 13.5, weight: .semibold),
            .foregroundColor: textColor,
            .paragraphStyle: para
        ]
        self.attributedTitle = NSAttributedString(string: title, attributes: attrs)
    }

    func updatePalette(bgColor: NSColor, textColor: NSColor? = nil, borderColor: NSColor? = nil) {
        self.normalBg = bgColor
        self.hoverBg = bgColor.blended(withFraction: 0.16, of: .white) ?? bgColor
        if let tc = textColor {
            self.textColor = tc
            setButtonTitle(self.title)
        }
        if let bc = borderColor {
            self.borderCol = bc
        }
        applyVisualStyle()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingRef = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        applyVisualStyle()
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        applyVisualStyle()
    }

    private func applyVisualStyle() {
        layer?.backgroundColor = (isHovered ? hoverBg : normalBg).cgColor
        layer?.borderColor = borderCol.cgColor
    }
}

// MARK: - Interactive Deck Card Tile (PNG Art + Cost Badge + Checkmark)

@MainActor
final class DeckTileView: NSView {
    let cardId: CardId
    var onTap: ((CardId) -> Void)?

    private let imageView = NSImageView()
    private let costBadge = NSTextField(labelWithString: "")
    private let checkBadge = NSTextField(labelWithString: "✓")
    private let nameLabel = NSTextField(labelWithString: "")
    private let statLabel = NSTextField(labelWithString: "")

    init(card: CardDef, image: NSImage, selected: Bool, inspected: Bool) {
        self.cardId = card.id
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 11.0
        layer?.masksToBounds = true
        setupViews(card: card, image: image)
        updateState(card: card, selected: selected, inspected: inspected)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews(card: CardDef, image: NSImage) {
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.image = image
        imageView.imageScaling = .scaleProportionallyUpOrDown
        imageView.wantsLayer = true
        imageView.layer?.cornerRadius = 7.0
        imageView.layer?.masksToBounds = true
        addSubview(imageView)

        costBadge.translatesAutoresizingMaskIntoConstraints = false
        costBadge.stringValue = "\(card.cost)"
        costBadge.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .heavy)
        costBadge.textColor = .white
        costBadge.alignment = .center
        costBadge.wantsLayer = true
        costBadge.layer?.backgroundColor = NSColor(hex: 0x9333EA).cgColor
        costBadge.layer?.cornerRadius = 9.5
        costBadge.layer?.borderWidth = 1.0
        costBadge.layer?.borderColor = NSColor(hex: 0xE9D5FF, alpha: 0.7).cgColor
        addSubview(costBadge)

        checkBadge.translatesAutoresizingMaskIntoConstraints = false
        checkBadge.font = NSFont.systemFont(ofSize: 11, weight: .heavy)
        checkBadge.textColor = .white
        checkBadge.alignment = .center
        checkBadge.wantsLayer = true
        checkBadge.layer?.backgroundColor = NSColor(hex: 0x16A34A).cgColor
        checkBadge.layer?.cornerRadius = 9.5
        addSubview(checkBadge)

        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.stringValue = card.name
        nameLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .bold)
        nameLabel.textColor = NSColor(hex: 0xF8FAFC)
        nameLabel.alignment = .center
        nameLabel.lineBreakMode = .byTruncatingTail
        addSubview(nameLabel)

        statLabel.translatesAutoresizingMaskIntoConstraints = false
        statLabel.stringValue = card.miniStatText
        statLabel.font = NSFont.systemFont(ofSize: 9.5, weight: .medium)
        statLabel.textColor = NSColor(hex: 0x94A3B8)
        statLabel.alignment = .center
        statLabel.lineBreakMode = .byTruncatingTail
        addSubview(statLabel)

        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            imageView.centerXAnchor.constraint(equalTo: centerXAnchor),
            imageView.widthAnchor.constraint(equalToConstant: 78),
            imageView.heightAnchor.constraint(equalToConstant: 86),

            costBadge.topAnchor.constraint(equalTo: topAnchor, constant: 4),
            costBadge.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 5),
            costBadge.widthAnchor.constraint(equalToConstant: 20),
            costBadge.heightAnchor.constraint(equalToConstant: 19),

            checkBadge.topAnchor.constraint(equalTo: topAnchor, constant: 4),
            checkBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -5),
            checkBadge.widthAnchor.constraint(equalToConstant: 19),
            checkBadge.heightAnchor.constraint(equalToConstant: 19),

            nameLabel.topAnchor.constraint(equalTo: imageView.bottomAnchor, constant: 4),
            nameLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 4),
            nameLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -4),

            statLabel.topAnchor.constraint(equalTo: nameLabel.bottomAnchor, constant: 1),
            statLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 4),
            statLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -4),
            statLabel.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -4)
        ])
    }

    func updateState(card: CardDef, selected: Bool, inspected: Bool) {
        checkBadge.isHidden = !selected
        if inspected {
            layer?.borderWidth = 2.0
            layer?.borderColor = NSColor(hex: 0x38BDF8).cgColor
        } else if selected {
            layer?.borderWidth = 1.5
            layer?.borderColor = NSColor(hex: card.rarity.accentHex, alpha: 0.9).cgColor
        } else {
            layer?.borderWidth = 1.0
            layer?.borderColor = NSColor(white: 1.0, alpha: 0.12).cgColor
        }
        layer?.backgroundColor = selected
            ? NSColor(hex: 0x1E293B, alpha: 0.92).cgColor
            : NSColor(hex: 0x0F172A, alpha: 0.65).cgColor
        alphaValue = selected ? 1.0 : 0.72
    }

    override func mouseDown(with event: NSEvent) {
        onTap?(cardId)
    }
}

// MARK: - Lobby Overlay Delegate & Main Lobby View

@MainActor
protocol LobbyOverlayDelegate: AnyObject {
    func lobbyDidRequestReconnect(serverAddress: String)
    func lobbyDidRequestStartBot()
    func lobbyDidRequestQuickMatch()
    func lobbyDidRequestCreateRoom()
    func lobbyDidRequestJoinRoom(code: String)
    func lobbyDidToggleInfiniteElixir()
    func lobbyDidSelectBotDifficulty(_ difficulty: BotDifficulty)
    func lobbyDidToggleMute()
    func lobbyDidToggleSandboxPreview()
    func lobbyDidChangeDeck(_ deck: [CardId])
    func lobbyDidRequestRefreshReplays()
    func lobbyDidChangeGraphicsSettings(_ settings: GraphicsQualitySettings)
    func lobbyDidEmitToast(_ message: String)
}

@MainActor
final class LobbyOverlayView: NSView, NSTextFieldDelegate {
    weak var delegate: LobbyOverlayDelegate?

    private let assets: AssetRepository
    private var deck: [CardId]
    private var inspectedCard: CardId = .wildDog
    private var infiniteElixirEnabled: Bool = false
    private var botDifficulty: BotDifficulty = .normal
    private var graphicsSettings: GraphicsQualitySettings
    private var playerRecord: PlayerRecord
    private var activeTabIndex: Int = 0

    private let cardContainer = NSView()
    private let playerRecordLabel = NSTextField(labelWithString: "🏆 0 · Lv.1 · 0胜0负")
    private let statusDot = NSView()
    private let statusTextLabel = NSTextField(labelWithString: "离线")
    private let serverField = NSTextField()
    private let connectButton: StyledActionButton
    private let muteButton: StyledActionButton
    private let sandboxButton: StyledActionButton

    private let tabBattleBtn: StyledActionButton
    private let tabDeckBtn: StyledActionButton
    private let tabEncyBtn: StyledActionButton
    private let tabReplaysBtn: StyledActionButton
    private let tabSettingsBtn: StyledActionButton

    // Panes
    private let battlePane = NSView()
    private let deckPane = NSView()
    private let encyPane = NSView()
    private let replaysPane = NSView()
    private let settingsPane = NSView()

    // Battle Pane subviews
    private let infiniteToggleBtn: StyledActionButton
    private let diffEasyBtn: StyledActionButton
    private let diffNormalBtn: StyledActionButton
    private let diffHardBtn: StyledActionButton
    private let roomCodeField = NSTextField()
    private let lanInfoLabel = NSTextField(labelWithString: "服务端信息：等待连接...")
    private let battleDeckAvgLabel = NSTextField(labelWithString: "均费 3.8")
    private let battleDeckStrip = NSStackView()

    // Deck Pane subviews
    private let deckHeaderLabel = NSTextField(labelWithString: "已选 8/8 张 · 均费 3.8")
    private let deckRowsStack = NSStackView()
    private var deckTileViews: [CardId: DeckTileView] = [:]
    private let inspImageView = NSImageView()
    private let inspTitleLabel = NSTextField(labelWithString: "")
    private let inspSpecsLabel = NSTextField(wrappingLabelWithString: "")
    private let inspSummaryLabel = NSTextField(wrappingLabelWithString: "")
    private let inspTipLabel = NSTextField(wrappingLabelWithString: "")

    // Replays Pane subviews
    private let replaysRecordLabel = NSTextField(labelWithString: "")
    private let replaysStatusLabel = NSTextField(labelWithString: "等待拉取服务端战报...")
    private let refreshReplaysBtn: StyledActionButton
    private let replaysListStack = NSStackView()

    // Graphics Settings Pane buttons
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

    init(
        assets: AssetRepository,
        initialServer: String,
        initialDeck: [CardId],
        initialInfinite: Bool,
        initialDifficulty: BotDifficulty,
        initialMuted: Bool,
        initialGraphics: GraphicsQualitySettings,
        initialPlayerRecord: PlayerRecord
    ) {
        self.assets = assets
        self.deck = initialDeck
        self.infiniteElixirEnabled = initialInfinite
        self.botDifficulty = initialDifficulty
        self.graphicsSettings = initialGraphics
        self.playerRecord = initialPlayerRecord

        self.connectButton = StyledActionButton(
            title: "连接",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 12.0,
            cornerRadius: 8.0
        )
        self.muteButton = StyledActionButton(
            title: initialMuted ? "🔇" : "🔊",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 13.0,
            cornerRadius: 8.0
        )
        self.sandboxButton = StyledActionButton(
            title: "3D 视角",
            bgColor: NSColor(hex: 0x0F766E),
            fontSize: 12.0,
            cornerRadius: 8.0
        )

        self.tabBattleBtn = StyledActionButton(title: "⚔️ 对战", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.5, cornerRadius: 9.0)
        self.tabDeckBtn = StyledActionButton(title: "🃏 卡组 (8/8)", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, cornerRadius: 9.0)
        self.tabEncyBtn = StyledActionButton(title: "📖 图鉴", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, cornerRadius: 9.0)
        self.tabReplaysBtn = StyledActionButton(title: "📜 战报", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, cornerRadius: 9.0)
        self.tabSettingsBtn = StyledActionButton(title: "⚙️ 画质", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, cornerRadius: 9.0)

        self.infiniteToggleBtn = StyledActionButton(
            title: "∞ 无限圣水：关",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 12.0,
            cornerRadius: 8.0
        )
        self.diffEasyBtn = StyledActionButton(title: "简单", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.0, cornerRadius: 7.0)
        self.diffNormalBtn = StyledActionButton(title: "普通", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.0, cornerRadius: 7.0)
        self.diffHardBtn = StyledActionButton(title: "困难", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.0, cornerRadius: 7.0)

        self.refreshReplaysBtn = StyledActionButton(title: "🔄 刷新战报", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.0, cornerRadius: 8.0)

        let optBg = NSColor(hex: 0x1E293B)
        self.presetUltraBtn = StyledActionButton(title: "极致", bgColor: optBg, fontSize: 12.0, cornerRadius: 8.0)
        self.presetHighBtn = StyledActionButton(title: "高 (默认)", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.0, cornerRadius: 8.0)
        self.presetMediumBtn = StyledActionButton(title: "中", bgColor: optBg, fontSize: 12.0, cornerRadius: 8.0)
        self.presetLowBtn = StyledActionButton(title: "低", bgColor: optBg, fontSize: 12.0, cornerRadius: 8.0)
        self.presetCustomBtn = StyledActionButton(title: "自定义", bgColor: optBg, fontSize: 12.0, cornerRadius: 8.0)

        self.shadowHighBtn = StyledActionButton(title: "高 (2048²)", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
        self.shadowMediumBtn = StyledActionButton(title: "中 (1024²)", bgColor: optBg, fontSize: 11.5, cornerRadius: 7.0)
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
        layer?.backgroundColor = NSColor(hex: 0x060A14, alpha: 0.68).cgColor

        serverField.stringValue = initialServer
        setupHierarchy()
        wireActions()
        updateInfiniteButton()
        updateDifficultyButtons()
        updatePlayerRecord(initialPlayerRecord)
        updateGraphicsSettingsButtons()
        applyGlassBlur(initialGraphics.glassBlur)
        rebuildBattleDeckStrip()
        rebuildDeckBuilder()
        buildEncyclopediaPane()
        setupReplaysPane()
        setupSettingsPane()
        switchTab(0)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Public State Updates

    func setConnectionState(connected: Bool, reconnecting: Bool) {
        if connected {
            statusDot.layer?.backgroundColor = NSColor(hex: 0x22C55E).cgColor
            statusTextLabel.stringValue = "在线"
            statusTextLabel.textColor = NSColor(hex: 0x86EFAC)
        } else if reconnecting {
            statusDot.layer?.backgroundColor = NSColor(hex: 0xF59E0B).cgColor
            statusTextLabel.stringValue = "重连中"
            statusTextLabel.textColor = NSColor(hex: 0xFDE68A)
        } else {
            statusDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
            statusTextLabel.stringValue = "离线"
            statusTextLabel.textColor = NSColor(hex: 0xFCA5A5)
        }
    }

    func updateServerInfo(_ info: ServerInfoResponse?) {
        guard let info else {
            lanInfoLabel.stringValue = "服务端状态：未获取到 /api/info（请确认 Node 服务端已在 \(serverField.stringValue) 启动）"
            return
        }
        let lanText = (info.lanUrls?.first).map { "局域网 \($0)" } ?? "本机端口 \(info.port)"
        let onlineCount = info.onlinePlayers ?? 0
        let roomsCount = info.activeRooms ?? 0
        lanInfoLabel.stringValue = "服务端就绪 · \(lanText) · 在线 \(onlineCount) 人 · 活跃房间 \(roomsCount)"
    }

    func setInfiniteElixir(_ enabled: Bool) {
        self.infiniteElixirEnabled = enabled
        updateInfiniteButton()
    }

    func setBotDifficulty(_ difficulty: BotDifficulty) {
        self.botDifficulty = difficulty
        updateDifficultyButtons()
    }

    func setMuted(_ muted: Bool) {
        muteButton.setButtonTitle(muted ? "🔇" : "🔊")
    }

    func updatePlayerRecord(_ record: PlayerRecord) {
        playerRecord = record
        playerRecordLabel.stringValue = "🏆 \(record.trophies) · Lv.\(record.level) · \(record.wins)胜\(record.losses)负"
        replaysRecordLabel.stringValue = "本机战绩：🏆 \(record.trophies) 杯 · Lv.\(record.level) · \(record.wins)胜 \(record.losses)负 \(record.draws)平 · 累计 👑 \(record.totalCrowns)"
    }

    func setGraphicsSettings(_ settings: GraphicsQualitySettings) {
        graphicsSettings = settings
        updateGraphicsSettingsButtons()
        applyGlassBlur(settings.glassBlur)
    }

    func applyGlassBlur(_ enabled: Bool) {
        layer?.backgroundColor = NSColor(hex: 0x060A14, alpha: enabled ? 0.64 : 0.84).cgColor
        cardContainer.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: enabled ? 0.88 : 0.98).cgColor
    }

    func updateReplays(_ replays: [ReplaySummary]?, loading: Bool = false) {
        for v in replaysListStack.arrangedSubviews {
            replaysListStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }

        if loading {
            replaysStatusLabel.stringValue = "正在从服务端拉取战报..."
            return
        }
        guard let replays else {
            replaysStatusLabel.stringValue = "无法拉取 /api/replays（请确认服务端在线）"
            return
        }
        if replays.isEmpty {
            replaysStatusLabel.stringValue = "暂无服务端对局战报 — 完成一局人机或联机对战后会自动记录"
            return
        }
        replaysStatusLabel.stringValue = "已加载最近 \(replays.count) 场服务端战报（点击刷新同步最新对局）"
        for summary in replays {
            let row = makeReplayRow(summary: summary)
            replaysListStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: replaysListStack.widthAnchor).isActive = true
        }
    }

    func currentServerAddress() -> String {
        let trimmed = serverField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "127.0.0.1:3000" : trimmed
    }

    // MARK: - Layout Setup

    private func setupHierarchy() {
        cardContainer.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.wantsLayer = true
        cardContainer.layer?.backgroundColor = NSColor(hex: 0x0E1525, alpha: 0.92).cgColor
        cardContainer.layer?.cornerRadius = 18.0
        cardContainer.layer?.borderWidth = 1.0
        cardContainer.layer?.borderColor = NSColor(white: 1.0, alpha: 0.14).cgColor
        addSubview(cardContainer)

        NSLayoutConstraint.activate([
            cardContainer.centerXAnchor.constraint(equalTo: centerXAnchor),
            cardContainer.centerYAnchor.constraint(equalTo: centerYAnchor),
            cardContainer.widthAnchor.constraint(lessThanOrEqualToConstant: 900),
            cardContainer.widthAnchor.constraint(equalTo: widthAnchor, constant: -48).withPriority(.defaultHigh),
            cardContainer.heightAnchor.constraint(lessThanOrEqualToConstant: 660),
            cardContainer.heightAnchor.constraint(equalTo: heightAnchor, constant: -44).withPriority(.defaultHigh),
            cardContainer.widthAnchor.constraint(greaterThanOrEqualToConstant: 680),
            cardContainer.heightAnchor.constraint(greaterThanOrEqualToConstant: 540)
        ])

        // Top Header Bar
        let headerRow = NSView()
        headerRow.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(headerRow)

        let titleLabel = NSTextField(labelWithString: "QUAD ROYALE")
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = NSFont.systemFont(ofSize: 17, weight: .heavy)
        titleLabel.textColor = .white
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        headerRow.addSubview(titleLabel)

        let recordPill = NSView()
        recordPill.translatesAutoresizingMaskIntoConstraints = false
        recordPill.wantsLayer = true
        recordPill.layer?.backgroundColor = NSColor(hex: 0x1E293B, alpha: 0.92).cgColor
        recordPill.layer?.cornerRadius = 11.0
        recordPill.layer?.borderWidth = 1.0
        recordPill.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.35).cgColor
        headerRow.addSubview(recordPill)

        playerRecordLabel.translatesAutoresizingMaskIntoConstraints = false
        playerRecordLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .bold)
        playerRecordLabel.textColor = NSColor(hex: 0xFDE68A)
        playerRecordLabel.lineBreakMode = .byTruncatingTail
        playerRecordLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        recordPill.addSubview(playerRecordLabel)

        let statusPill = NSView()
        statusPill.translatesAutoresizingMaskIntoConstraints = false
        statusPill.wantsLayer = true
        statusPill.layer?.backgroundColor = NSColor(hex: 0x1E293B, alpha: 0.9).cgColor
        statusPill.layer?.cornerRadius = 11.0
        statusPill.layer?.borderWidth = 1.0
        statusPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.12).cgColor
        headerRow.addSubview(statusPill)

        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 4.5
        statusDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
        statusPill.addSubview(statusDot)

        statusTextLabel.translatesAutoresizingMaskIntoConstraints = false
        statusTextLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .bold)
        statusTextLabel.textColor = NSColor(hex: 0xFCA5A5)
        statusTextLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        statusPill.addSubview(statusTextLabel)

        serverField.translatesAutoresizingMaskIntoConstraints = false
        serverField.placeholderString = "127.0.0.1:3000"
        serverField.font = NSFont.monospacedSystemFont(ofSize: 12.0, weight: .medium)
        serverField.isEditable = true
        serverField.isBezeled = true
        serverField.bezelStyle = .roundedBezel
        serverField.delegate = self
        headerRow.addSubview(serverField)

        for btn in [connectButton, sandboxButton, muteButton] {
            btn.translatesAutoresizingMaskIntoConstraints = false
            headerRow.addSubview(btn)
        }

        NSLayoutConstraint.activate([
            headerRow.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 16),
            headerRow.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 20),
            headerRow.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -20),
            headerRow.heightAnchor.constraint(equalToConstant: 36),

            titleLabel.leadingAnchor.constraint(equalTo: headerRow.leadingAnchor),
            titleLabel.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),

            recordPill.leadingAnchor.constraint(equalTo: titleLabel.trailingAnchor, constant: 8),
            recordPill.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            recordPill.heightAnchor.constraint(equalToConstant: 24),

            playerRecordLabel.leadingAnchor.constraint(equalTo: recordPill.leadingAnchor, constant: 9),
            playerRecordLabel.trailingAnchor.constraint(equalTo: recordPill.trailingAnchor, constant: -9),
            playerRecordLabel.centerYAnchor.constraint(equalTo: recordPill.centerYAnchor),

            statusPill.leadingAnchor.constraint(equalTo: recordPill.trailingAnchor, constant: 8),
            statusPill.trailingAnchor.constraint(lessThanOrEqualTo: serverField.leadingAnchor, constant: -8),
            statusPill.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            statusPill.heightAnchor.constraint(equalToConstant: 24),

            statusDot.leadingAnchor.constraint(equalTo: statusPill.leadingAnchor, constant: 9),
            statusDot.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),
            statusDot.widthAnchor.constraint(equalToConstant: 9),
            statusDot.heightAnchor.constraint(equalToConstant: 9),

            statusTextLabel.leadingAnchor.constraint(equalTo: statusDot.trailingAnchor, constant: 6),
            statusTextLabel.trailingAnchor.constraint(equalTo: statusPill.trailingAnchor, constant: -10),
            statusTextLabel.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),

            muteButton.trailingAnchor.constraint(equalTo: headerRow.trailingAnchor),
            muteButton.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            muteButton.widthAnchor.constraint(equalToConstant: 34),
            muteButton.heightAnchor.constraint(equalToConstant: 28),

            sandboxButton.trailingAnchor.constraint(equalTo: muteButton.leadingAnchor, constant: -6),
            sandboxButton.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            sandboxButton.widthAnchor.constraint(equalToConstant: 66),
            sandboxButton.heightAnchor.constraint(equalToConstant: 28),

            connectButton.trailingAnchor.constraint(equalTo: sandboxButton.leadingAnchor, constant: -6),
            connectButton.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            connectButton.widthAnchor.constraint(equalToConstant: 52),
            connectButton.heightAnchor.constraint(equalToConstant: 28),

            serverField.trailingAnchor.constraint(equalTo: connectButton.leadingAnchor, constant: -6),
            serverField.centerYAnchor.constraint(equalTo: headerRow.centerYAnchor),
            serverField.widthAnchor.constraint(equalToConstant: 152)
        ])

        // 5-Tab Navigation Bar
        let tabBar = NSStackView(views: [tabBattleBtn, tabDeckBtn, tabEncyBtn, tabReplaysBtn, tabSettingsBtn])
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.orientation = .horizontal
        tabBar.distribution = .fillEqually
        tabBar.spacing = 8
        cardContainer.addSubview(tabBar)

        NSLayoutConstraint.activate([
            tabBar.topAnchor.constraint(equalTo: headerRow.bottomAnchor, constant: 14),
            tabBar.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 20),
            tabBar.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -20),
            tabBar.heightAnchor.constraint(equalToConstant: 36)
        ])

        // Pane Container
        let paneHost = NSView()
        paneHost.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(paneHost)

        NSLayoutConstraint.activate([
            paneHost.topAnchor.constraint(equalTo: tabBar.bottomAnchor, constant: 14),
            paneHost.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 20),
            paneHost.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -20),
            paneHost.bottomAnchor.constraint(equalTo: cardContainer.bottomAnchor, constant: -18)
        ])

        for pane in [battlePane, deckPane, encyPane, replaysPane, settingsPane] {
            pane.translatesAutoresizingMaskIntoConstraints = false
            paneHost.addSubview(pane)
            NSLayoutConstraint.activate([
                pane.topAnchor.constraint(equalTo: paneHost.topAnchor),
                pane.leadingAnchor.constraint(equalTo: paneHost.leadingAnchor),
                pane.trailingAnchor.constraint(equalTo: paneHost.trailingAnchor),
                pane.bottomAnchor.constraint(equalTo: paneHost.bottomAnchor)
            ])
        }

        setupBattlePane()
        setupDeckPane()
    }

    private func setupBattlePane() {
        // Primary Mode Buttons Row
        let botBtn = StyledActionButton(
            title: "🤖 开始人机对战",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 15.0,
            weight: .bold,
            cornerRadius: 12.0,
            target: self,
            action: #selector(onStartBot)
        )
        let quickBtn = StyledActionButton(
            title: "⚡ 快速匹配",
            bgColor: NSColor(hex: 0x059669),
            fontSize: 15.0,
            weight: .bold,
            cornerRadius: 12.0,
            target: self,
            action: #selector(onQuickMatch)
        )
        let modeRow = NSStackView(views: [botBtn, quickBtn])
        modeRow.translatesAutoresizingMaskIntoConstraints = false
        modeRow.orientation = .horizontal
        modeRow.distribution = .fillEqually
        modeRow.spacing = 12
        battlePane.addSubview(modeRow)

        // Compact Bot Options Strip: 3-tier AI Difficulty + Infinite Elixir Toggle
        let botOptionsBar = NSView()
        botOptionsBar.translatesAutoresizingMaskIntoConstraints = false
        botOptionsBar.wantsLayer = true
        botOptionsBar.layer?.backgroundColor = NSColor(hex: 0x131D30, alpha: 0.9).cgColor
        botOptionsBar.layer?.cornerRadius = 10.0
        botOptionsBar.layer?.borderWidth = 1.0
        botOptionsBar.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        battlePane.addSubview(botOptionsBar)

        let diffLabel = NSTextField(labelWithString: "人机难度：")
        diffLabel.translatesAutoresizingMaskIntoConstraints = false
        diffLabel.font = NSFont.systemFont(ofSize: 12.0, weight: .semibold)
        diffLabel.textColor = NSColor(hex: 0xCBD5E1)
        botOptionsBar.addSubview(diffLabel)

        let diffStack = NSStackView(views: [diffEasyBtn, diffNormalBtn, diffHardBtn])
        diffStack.translatesAutoresizingMaskIntoConstraints = false
        diffStack.orientation = .horizontal
        diffStack.distribution = .fillEqually
        diffStack.spacing = 6
        botOptionsBar.addSubview(diffStack)

        infiniteToggleBtn.translatesAutoresizingMaskIntoConstraints = false
        botOptionsBar.addSubview(infiniteToggleBtn)

        // 4-Digit Friend Room Card
        let roomCard = NSView()
        roomCard.translatesAutoresizingMaskIntoConstraints = false
        roomCard.wantsLayer = true
        roomCard.layer?.backgroundColor = NSColor(hex: 0x162033, alpha: 0.9).cgColor
        roomCard.layer?.cornerRadius = 12.0
        roomCard.layer?.borderWidth = 1.0
        roomCard.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        battlePane.addSubview(roomCard)

        let roomTitle = NSTextField(labelWithString: "好友房对战（4位数字房号）")
        roomTitle.translatesAutoresizingMaskIntoConstraints = false
        roomTitle.font = NSFont.systemFont(ofSize: 13.5, weight: .bold)
        roomTitle.textColor = .white
        roomCard.addSubview(roomTitle)

        let createRoomBtn = StyledActionButton(
            title: "🏠 创建好友房",
            bgColor: NSColor(hex: 0x7C3AED),
            fontSize: 13.0,
            cornerRadius: 9.0,
            target: self,
            action: #selector(onCreateRoom)
        )
        createRoomBtn.translatesAutoresizingMaskIntoConstraints = false
        roomCard.addSubview(createRoomBtn)

        roomCodeField.translatesAutoresizingMaskIntoConstraints = false
        roomCodeField.placeholderString = "输入4位房号"
        roomCodeField.font = NSFont.monospacedSystemFont(ofSize: 14.0, weight: .bold)
        roomCodeField.alignment = .center
        roomCodeField.isEditable = true
        roomCodeField.isBezeled = true
        roomCodeField.bezelStyle = .roundedBezel
        roomCodeField.delegate = self
        roomCard.addSubview(roomCodeField)

        let joinRoomBtn = StyledActionButton(
            title: "加入好友房",
            bgColor: NSColor(hex: 0xEA580C),
            fontSize: 13.0,
            cornerRadius: 9.0,
            target: self,
            action: #selector(onJoinRoom)
        )
        joinRoomBtn.translatesAutoresizingMaskIntoConstraints = false
        roomCard.addSubview(joinRoomBtn)

        lanInfoLabel.translatesAutoresizingMaskIntoConstraints = false
        lanInfoLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        lanInfoLabel.textColor = NSColor(hex: 0x94A3B8)
        roomCard.addSubview(lanInfoLabel)

        // Current 8-Card Deck Preview Section
        let deckBox = NSView()
        deckBox.translatesAutoresizingMaskIntoConstraints = false
        deckBox.wantsLayer = true
        deckBox.layer?.backgroundColor = NSColor(hex: 0x111A2B, alpha: 0.92).cgColor
        deckBox.layer?.cornerRadius = 12.0
        deckBox.layer?.borderWidth = 1.0
        deckBox.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        battlePane.addSubview(deckBox)

        let deckBoxTitle = NSTextField(labelWithString: "当前出战卡组（8张）")
        deckBoxTitle.translatesAutoresizingMaskIntoConstraints = false
        deckBoxTitle.font = NSFont.systemFont(ofSize: 13.5, weight: .bold)
        deckBoxTitle.textColor = .white
        deckBox.addSubview(deckBoxTitle)

        battleDeckAvgLabel.translatesAutoresizingMaskIntoConstraints = false
        battleDeckAvgLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .bold)
        battleDeckAvgLabel.textColor = NSColor(hex: 0xD8B4FE)
        deckBox.addSubview(battleDeckAvgLabel)

        let editDeckBtn = StyledActionButton(
            title: "调整卡组 →",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 12.0,
            cornerRadius: 8.0,
            target: self,
            action: #selector(onOpenDeckTab)
        )
        editDeckBtn.translatesAutoresizingMaskIntoConstraints = false
        deckBox.addSubview(editDeckBtn)

        battleDeckStrip.translatesAutoresizingMaskIntoConstraints = false
        battleDeckStrip.orientation = .horizontal
        battleDeckStrip.distribution = .fillEqually
        battleDeckStrip.spacing = 8
        deckBox.addSubview(battleDeckStrip)

        // Control Tips Footer
        let tipLabel = NSTextField(labelWithString: "操作提示：战斗中支持「点击选牌再点战场」或「直接从手牌拖拽到 3D 战场」出牌，数字键 1-4 快捷选卡，右键/ESC 取消选卡。")
        tipLabel.translatesAutoresizingMaskIntoConstraints = false
        tipLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .regular)
        tipLabel.textColor = NSColor(hex: 0x94A3B8)
        battlePane.addSubview(tipLabel)

        NSLayoutConstraint.activate([
            modeRow.topAnchor.constraint(equalTo: battlePane.topAnchor, constant: 2),
            modeRow.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            modeRow.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            modeRow.heightAnchor.constraint(equalToConstant: 44),

            botOptionsBar.topAnchor.constraint(equalTo: modeRow.bottomAnchor, constant: 8),
            botOptionsBar.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            botOptionsBar.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            botOptionsBar.heightAnchor.constraint(equalToConstant: 34),

            diffLabel.leadingAnchor.constraint(equalTo: botOptionsBar.leadingAnchor, constant: 14),
            diffLabel.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),

            diffStack.leadingAnchor.constraint(equalTo: diffLabel.trailingAnchor, constant: 6),
            diffStack.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),
            diffStack.widthAnchor.constraint(equalToConstant: 192),
            diffStack.heightAnchor.constraint(equalToConstant: 24),

            infiniteToggleBtn.trailingAnchor.constraint(equalTo: botOptionsBar.trailingAnchor, constant: -10),
            infiniteToggleBtn.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),
            infiniteToggleBtn.widthAnchor.constraint(equalToConstant: 142),
            infiniteToggleBtn.heightAnchor.constraint(equalToConstant: 24),

            roomCard.topAnchor.constraint(equalTo: botOptionsBar.bottomAnchor, constant: 10),
            roomCard.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            roomCard.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            roomCard.heightAnchor.constraint(equalToConstant: 96),

            roomTitle.topAnchor.constraint(equalTo: roomCard.topAnchor, constant: 10),
            roomTitle.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 16),

            createRoomBtn.topAnchor.constraint(equalTo: roomTitle.bottomAnchor, constant: 8),
            createRoomBtn.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 16),
            createRoomBtn.widthAnchor.constraint(equalToConstant: 146),
            createRoomBtn.heightAnchor.constraint(equalToConstant: 32),

            roomCodeField.centerYAnchor.constraint(equalTo: createRoomBtn.centerYAnchor),
            roomCodeField.leadingAnchor.constraint(equalTo: createRoomBtn.trailingAnchor, constant: 14),
            roomCodeField.widthAnchor.constraint(equalToConstant: 132),

            joinRoomBtn.centerYAnchor.constraint(equalTo: createRoomBtn.centerYAnchor),
            joinRoomBtn.leadingAnchor.constraint(equalTo: roomCodeField.trailingAnchor, constant: 10),
            joinRoomBtn.widthAnchor.constraint(equalToConstant: 118),
            joinRoomBtn.heightAnchor.constraint(equalToConstant: 32),

            lanInfoLabel.bottomAnchor.constraint(equalTo: roomCard.bottomAnchor, constant: -8),
            lanInfoLabel.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 16),
            lanInfoLabel.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -16),

            deckBox.topAnchor.constraint(equalTo: roomCard.bottomAnchor, constant: 10),
            deckBox.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            deckBox.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            deckBox.heightAnchor.constraint(equalToConstant: 178),

            deckBoxTitle.topAnchor.constraint(equalTo: deckBox.topAnchor, constant: 8),
            deckBoxTitle.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 16),

            battleDeckAvgLabel.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            battleDeckAvgLabel.leadingAnchor.constraint(equalTo: deckBoxTitle.trailingAnchor, constant: 12),

            editDeckBtn.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            editDeckBtn.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -14),
            editDeckBtn.widthAnchor.constraint(equalToConstant: 92),
            editDeckBtn.heightAnchor.constraint(equalToConstant: 24),

            battleDeckStrip.topAnchor.constraint(equalTo: deckBoxTitle.bottomAnchor, constant: 8),
            battleDeckStrip.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 14),
            battleDeckStrip.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -14),
            battleDeckStrip.bottomAnchor.constraint(equalTo: deckBox.bottomAnchor, constant: -8),

            tipLabel.topAnchor.constraint(equalTo: deckBox.bottomAnchor, constant: 8),
            tipLabel.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor, constant: 4),
            tipLabel.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor, constant: -4)
        ])
    }

    private func setupDeckPane() {
        deckHeaderLabel.translatesAutoresizingMaskIntoConstraints = false
        deckHeaderLabel.font = NSFont.systemFont(ofSize: 13.5, weight: .bold)
        deckHeaderLabel.textColor = .white
        deckPane.addSubview(deckHeaderLabel)

        let resetBtn = StyledActionButton(
            title: "恢复默认卡组",
            bgColor: NSColor(hex: 0x334155),
            fontSize: 12.0,
            cornerRadius: 8.0,
            target: self,
            action: #selector(onResetDefaultDeck)
        )
        resetBtn.translatesAutoresizingMaskIntoConstraints = false
        deckPane.addSubview(resetBtn)

        deckRowsStack.translatesAutoresizingMaskIntoConstraints = false
        deckRowsStack.orientation = .vertical
        deckRowsStack.distribution = .fillEqually
        deckRowsStack.spacing = 8
        deckPane.addSubview(deckRowsStack)

        // Detailed Card Inspector Panel
        let inspectorBox = NSView()
        inspectorBox.translatesAutoresizingMaskIntoConstraints = false
        inspectorBox.wantsLayer = true
        inspectorBox.layer?.backgroundColor = NSColor(hex: 0x162033, alpha: 0.94).cgColor
        inspectorBox.layer?.cornerRadius = 12.0
        inspectorBox.layer?.borderWidth = 1.0
        inspectorBox.layer?.borderColor = NSColor(hex: 0x38BDF8, alpha: 0.3).cgColor
        deckPane.addSubview(inspectorBox)

        inspImageView.translatesAutoresizingMaskIntoConstraints = false
        inspImageView.imageScaling = .scaleProportionallyUpOrDown
        inspImageView.wantsLayer = true
        inspImageView.layer?.cornerRadius = 8.0
        inspImageView.layer?.masksToBounds = true
        inspectorBox.addSubview(inspImageView)

        inspTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTitleLabel.font = NSFont.systemFont(ofSize: 14.0, weight: .bold)
        inspTitleLabel.textColor = .white
        inspectorBox.addSubview(inspTitleLabel)

        inspSpecsLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSpecsLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .semibold)
        inspSpecsLabel.textColor = NSColor(hex: 0x7DD3FC)
        inspectorBox.addSubview(inspSpecsLabel)

        inspSummaryLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSummaryLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .regular)
        inspSummaryLabel.textColor = NSColor(hex: 0xE2E8F0)
        inspectorBox.addSubview(inspSummaryLabel)

        inspTipLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTipLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .medium)
        inspTipLabel.textColor = NSColor(hex: 0xFCD34D)
        inspectorBox.addSubview(inspTipLabel)

        NSLayoutConstraint.activate([
            deckHeaderLabel.topAnchor.constraint(equalTo: deckPane.topAnchor, constant: 2),
            deckHeaderLabel.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor, constant: 2),

            resetBtn.centerYAnchor.constraint(equalTo: deckHeaderLabel.centerYAnchor),
            resetBtn.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            resetBtn.widthAnchor.constraint(equalToConstant: 108),
            resetBtn.heightAnchor.constraint(equalToConstant: 26),

            deckRowsStack.topAnchor.constraint(equalTo: deckHeaderLabel.bottomAnchor, constant: 10),
            deckRowsStack.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            deckRowsStack.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            deckRowsStack.heightAnchor.constraint(equalToConstant: 292),

            inspectorBox.topAnchor.constraint(equalTo: deckRowsStack.bottomAnchor, constant: 10),
            inspectorBox.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            inspectorBox.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            inspectorBox.bottomAnchor.constraint(equalTo: deckPane.bottomAnchor),

            inspImageView.leadingAnchor.constraint(equalTo: inspectorBox.leadingAnchor, constant: 12),
            inspImageView.centerYAnchor.constraint(equalTo: inspectorBox.centerYAnchor),
            inspImageView.widthAnchor.constraint(equalToConstant: 82),
            inspImageView.heightAnchor.constraint(equalToConstant: 96),

            inspTitleLabel.topAnchor.constraint(equalTo: inspectorBox.topAnchor, constant: 10),
            inspTitleLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 14),
            inspTitleLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -12),

            inspSpecsLabel.topAnchor.constraint(equalTo: inspTitleLabel.bottomAnchor, constant: 4),
            inspSpecsLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 14),
            inspSpecsLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -12),

            inspSummaryLabel.topAnchor.constraint(equalTo: inspSpecsLabel.bottomAnchor, constant: 5),
            inspSummaryLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 14),
            inspSummaryLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -12),

            inspTipLabel.topAnchor.constraint(equalTo: inspSummaryLabel.bottomAnchor, constant: 4),
            inspTipLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 14),
            inspTipLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -12)
        ])
    }

    private func buildEncyclopediaPane() {
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        encyPane.addSubview(scrollView)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: encyPane.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: encyPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: encyPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: encyPane.bottomAnchor)
        ])

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let listStack = NSStackView()
        listStack.translatesAutoresizingMaskIntoConstraints = false
        listStack.orientation = .vertical
        listStack.alignment = .leading
        listStack.spacing = 10
        docView.addSubview(listStack)

        let entries = EncyclopediaEntry.buildAll14()
        for entry in entries {
            let row = makeEncyclopediaRow(entry: entry)
            listStack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: listStack.widthAnchor).isActive = true
        }

        NSLayoutConstraint.activate([
            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            listStack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 4),
            listStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            listStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -12),
            listStack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -8)
        ])
    }

    private func makeEncyclopediaRow(entry: EncyclopediaEntry) -> NSView {
        let card = NSView()
        card.translatesAutoresizingMaskIntoConstraints = false
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(hex: 0x151E30, alpha: 0.94).cgColor
        card.layer?.cornerRadius = 11.0
        card.layer?.borderWidth = 1.0
        card.layer?.borderColor = NSColor(hex: entry.accentHex, alpha: 0.35).cgColor

        let img: NSImage
        if let cid = entry.cardId {
            img = assets.cardImage(for: cid)
        } else if let sprite = entry.spriteName {
            img = assets.spriteImage(named: sprite, fallbackTitle: entry.title, accentHex: entry.accentHex)
        } else {
            img = assets.spriteImage(named: entry.id, fallbackTitle: entry.title, accentHex: entry.accentHex)
        }

        let iv = NSImageView(image: img)
        iv.translatesAutoresizingMaskIntoConstraints = false
        iv.imageScaling = .scaleProportionallyUpOrDown
        iv.wantsLayer = true
        iv.layer?.cornerRadius = 8.0
        iv.layer?.masksToBounds = true
        card.addSubview(iv)

        let titleLbl = NSTextField(labelWithString: "\(entry.title)  [\(entry.subtitle)]")
        titleLbl.translatesAutoresizingMaskIntoConstraints = false
        titleLbl.font = NSFont.systemFont(ofSize: 13.5, weight: .bold)
        titleLbl.textColor = .white
        card.addSubview(titleLbl)

        let specText = entry.specs.map { "\($0.0): \($0.1)" }.joined(separator: "  ·  ")
        let specLbl = NSTextField(wrappingLabelWithString: specText)
        specLbl.translatesAutoresizingMaskIntoConstraints = false
        specLbl.font = NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .semibold)
        specLbl.textColor = NSColor(hex: 0x7DD3FC)
        card.addSubview(specLbl)

        let summaryLbl = NSTextField(wrappingLabelWithString: entry.summary)
        summaryLbl.translatesAutoresizingMaskIntoConstraints = false
        summaryLbl.font = NSFont.systemFont(ofSize: 11.5, weight: .regular)
        summaryLbl.textColor = NSColor(hex: 0xE2E8F0)
        card.addSubview(summaryLbl)

        var lastAnchor = summaryLbl.bottomAnchor
        if let tip = entry.counterTip {
            let tipLbl = NSTextField(wrappingLabelWithString: tip)
            tipLbl.translatesAutoresizingMaskIntoConstraints = false
            tipLbl.font = NSFont.systemFont(ofSize: 11.0, weight: .medium)
            tipLbl.textColor = NSColor(hex: 0xFCD34D)
            card.addSubview(tipLbl)
            NSLayoutConstraint.activate([
                tipLbl.topAnchor.constraint(equalTo: summaryLbl.bottomAnchor, constant: 4),
                tipLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 12),
                tipLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12)
            ])
            lastAnchor = tipLbl.bottomAnchor
        }

        NSLayoutConstraint.activate([
            iv.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            iv.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
            iv.widthAnchor.constraint(equalToConstant: 72),
            iv.heightAnchor.constraint(equalToConstant: 82),
            card.bottomAnchor.constraint(greaterThanOrEqualTo: iv.bottomAnchor, constant: 10),

            titleLbl.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
            titleLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 12),
            titleLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),

            specLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 4),
            specLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 12),
            specLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),

            summaryLbl.topAnchor.constraint(equalTo: specLbl.bottomAnchor, constant: 4),
            summaryLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 12),
            summaryLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),

            card.bottomAnchor.constraint(greaterThanOrEqualTo: lastAnchor, constant: 10)
        ])

        return card
    }

    // MARK: - Replays ("战报") Pane

    private func setupReplaysPane() {
        let headerCard = NSView()
        headerCard.translatesAutoresizingMaskIntoConstraints = false
        headerCard.wantsLayer = true
        headerCard.layer?.backgroundColor = NSColor(hex: 0x131D30, alpha: 0.92).cgColor
        headerCard.layer?.cornerRadius = 11.0
        headerCard.layer?.borderWidth = 1.0
        headerCard.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.28).cgColor
        replaysPane.addSubview(headerCard)

        replaysRecordLabel.translatesAutoresizingMaskIntoConstraints = false
        replaysRecordLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12.0, weight: .bold)
        replaysRecordLabel.textColor = NSColor(hex: 0xFDE68A)
        headerCard.addSubview(replaysRecordLabel)

        refreshReplaysBtn.translatesAutoresizingMaskIntoConstraints = false
        headerCard.addSubview(refreshReplaysBtn)

        replaysStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        replaysStatusLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        replaysStatusLabel.textColor = NSColor(hex: 0x94A3B8)
        replaysPane.addSubview(replaysStatusLabel)

        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        replaysPane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        replaysListStack.translatesAutoresizingMaskIntoConstraints = false
        replaysListStack.orientation = .vertical
        replaysListStack.alignment = .leading
        replaysListStack.spacing = 8
        docView.addSubview(replaysListStack)

        NSLayoutConstraint.activate([
            headerCard.topAnchor.constraint(equalTo: replaysPane.topAnchor),
            headerCard.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor),
            headerCard.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor),
            headerCard.heightAnchor.constraint(equalToConstant: 40),

            replaysRecordLabel.leadingAnchor.constraint(equalTo: headerCard.leadingAnchor, constant: 14),
            replaysRecordLabel.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            replaysRecordLabel.trailingAnchor.constraint(lessThanOrEqualTo: refreshReplaysBtn.leadingAnchor, constant: -10),

            refreshReplaysBtn.trailingAnchor.constraint(equalTo: headerCard.trailingAnchor, constant: -10),
            refreshReplaysBtn.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            refreshReplaysBtn.widthAnchor.constraint(equalToConstant: 96),
            refreshReplaysBtn.heightAnchor.constraint(equalToConstant: 26),

            replaysStatusLabel.topAnchor.constraint(equalTo: headerCard.bottomAnchor, constant: 8),
            replaysStatusLabel.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor, constant: 4),
            replaysStatusLabel.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor, constant: -4),

            scrollView.topAnchor.constraint(equalTo: replaysStatusLabel.bottomAnchor, constant: 8),
            scrollView.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: replaysPane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            replaysListStack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            replaysListStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            replaysListStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -12),
            replaysListStack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -8)
        ])
    }

    private func makeReplayRow(summary: ReplaySummary) -> NSView {
        let card = NSView()
        card.translatesAutoresizingMaskIntoConstraints = false
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor(hex: 0x151E30, alpha: 0.94).cgColor
        card.layer?.cornerRadius = 11.0
        card.layer?.borderWidth = 1.0

        let outcomeText: String
        let outcomeBg: UInt32
        let borderHex: UInt32
        switch summary.winner {
        case .draw:
            outcomeText = "平局"
            outcomeBg = 0x854D0E
            borderHex = 0xFACC15
        case .side(0):
            outcomeText = (summary.mode == .bot) ? "我方胜" : "蓝方胜"
            outcomeBg = 0x1D4ED8
            borderHex = 0x60A5FA
        default:
            outcomeText = (summary.mode == .bot) ? "AI 胜" : "红方胜"
            outcomeBg = 0x991B1B
            borderHex = 0xF87171
        }
        card.layer?.borderColor = NSColor(hex: borderHex, alpha: 0.36).cgColor

        let badge = NSTextField(labelWithString: outcomeText)
        badge.translatesAutoresizingMaskIntoConstraints = false
        badge.font = NSFont.systemFont(ofSize: 11.5, weight: .heavy)
        badge.textColor = .white
        badge.alignment = .center
        badge.wantsLayer = true
        badge.layer?.backgroundColor = NSColor(hex: outcomeBg).cgColor
        badge.layer?.cornerRadius = 7.0
        card.addSubview(badge)

        let c0 = summary.crowns.count > 0 ? summary.crowns[0] : 0
        let c1 = summary.crowns.count > 1 ? summary.crowns[1] : 0
        let modeDesc: String
        switch summary.mode {
        case .bot:
            let dName = summary.botDifficulty?.displayName ?? "普通"
            modeDesc = "人机 (\(dName))"
        case .pvp:
            modeDesc = "联机对战"
        }

        let secs = max(0, summary.durationTicks / 20)
        let durText = String(format: "%02d:%02d", secs / 60, secs % 60)
        let timeStr = formatReplayTimestamp(summary.endedAt)
        let timeSuffix = timeStr.isEmpty ? "" : "  ·  \(timeStr)"

        let topMeta = NSTextField(
            labelWithString: "👑 \(c0) : \(c1)  ·  \(modeDesc)  ·  时长 \(durText)  ·  \(summary.actionCount) 次出牌\(timeSuffix)"
        )
        topMeta.translatesAutoresizingMaskIntoConstraints = false
        topMeta.font = NSFont.monospacedDigitSystemFont(ofSize: 12.0, weight: .bold)
        topMeta.textColor = .white
        card.addSubview(topMeta)

        let reasonLbl = NSTextField(labelWithString: "结果：\(summary.winReason)")
        reasonLbl.translatesAutoresizingMaskIntoConstraints = false
        reasonLbl.font = NSFont.systemFont(ofSize: 11.0, weight: .medium)
        reasonLbl.textColor = NSColor(hex: 0xCBD5E1)
        card.addSubview(reasonLbl)

        let d0Names = summary.deck0.map { CardCatalog.card(for: $0).name }.joined(separator: " / ")
        let d1Names = summary.deck1.map { CardCatalog.card(for: $0).name }.joined(separator: " / ")
        let deckLbl = NSTextField(wrappingLabelWithString: "蓝方：\(d0Names)\n红方：\(d1Names)")
        deckLbl.translatesAutoresizingMaskIntoConstraints = false
        deckLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
        deckLbl.textColor = NSColor(hex: 0x94A3B8)
        card.addSubview(deckLbl)

        NSLayoutConstraint.activate([
            badge.topAnchor.constraint(equalTo: card.topAnchor, constant: 10),
            badge.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 12),
            badge.widthAnchor.constraint(equalToConstant: 56),
            badge.heightAnchor.constraint(equalToConstant: 20),

            topMeta.centerYAnchor.constraint(equalTo: badge.centerYAnchor),
            topMeta.leadingAnchor.constraint(equalTo: badge.trailingAnchor, constant: 10),
            topMeta.trailingAnchor.constraint(lessThanOrEqualTo: card.trailingAnchor, constant: -12),

            reasonLbl.topAnchor.constraint(equalTo: badge.bottomAnchor, constant: 6),
            reasonLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 12),
            reasonLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),

            deckLbl.topAnchor.constraint(equalTo: reasonLbl.bottomAnchor, constant: 4),
            deckLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 12),
            deckLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -12),
            deckLbl.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -10)
        ])

        return card
    }

    private static let replayIsoFormatterWithFrac: ISO8601DateFormatter = {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fmt
    }()

    private static let replayIsoFormatterBasic: ISO8601DateFormatter = {
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime]
        return fmt
    }()

    private static let replayDateFormatter: DateFormatter = {
        let fmt = DateFormatter()
        fmt.dateFormat = "MM-dd HH:mm"
        return fmt
    }()

    private func formatReplayTimestamp(_ isoString: String) -> String {
        let trimmed = isoString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if let date = Self.replayIsoFormatterWithFrac.date(from: trimmed)
            ?? Self.replayIsoFormatterBasic.date(from: trimmed) {
            return Self.replayDateFormatter.string(from: date)
        }
        if let epochMs = Double(trimmed), epochMs > 0 {
            let date = Date(timeIntervalSince1970: epochMs / 1000.0)
            return Self.replayDateFormatter.string(from: date)
        }
        return ""
    }

    // MARK: - Graphics Quality Settings ("画质") Pane

    private func setupSettingsPane() {
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        settingsPane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let stack = NSStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 9
        docView.addSubview(stack)

        let intro = NSTextField(
            wrappingLabelWithString: "画质完全由玩家自主控制：默认「高 (100% 原画质)」且永不后台自动降画质，调整任何开关即时生效并永久保存。"
        )
        intro.font = NSFont.systemFont(ofSize: 12.0, weight: .semibold)
        intro.textColor = NSColor(hex: 0x93C5FD)
        stack.addArrangedSubview(intro)
        intro.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true

        func makeOptionCard(title: String, subtitle: String, buttons: [StyledActionButton]) -> NSView {
            let box = NSView()
            box.translatesAutoresizingMaskIntoConstraints = false
            box.wantsLayer = true
            box.layer?.backgroundColor = NSColor(hex: 0x141E30, alpha: 0.94).cgColor
            box.layer?.cornerRadius = 11.0
            box.layer?.borderWidth = 1.0
            box.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor

            let titleLbl = NSTextField(labelWithString: title)
            titleLbl.translatesAutoresizingMaskIntoConstraints = false
            titleLbl.font = NSFont.systemFont(ofSize: 13.0, weight: .bold)
            titleLbl.textColor = .white
            box.addSubview(titleLbl)

            let subLbl = NSTextField(labelWithString: subtitle)
            subLbl.translatesAutoresizingMaskIntoConstraints = false
            subLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
            subLbl.textColor = NSColor(hex: 0x94A3B8)
            box.addSubview(subLbl)

            let btnRow = NSStackView(views: buttons)
            btnRow.translatesAutoresizingMaskIntoConstraints = false
            btnRow.orientation = .horizontal
            btnRow.distribution = .fillEqually
            btnRow.spacing = 6
            box.addSubview(btnRow)

            let rowW: CGFloat = buttons.count >= 5 ? 390 : (buttons.count == 3 ? 286 : 196)
            NSLayoutConstraint.activate([
                box.heightAnchor.constraint(equalToConstant: 50),

                titleLbl.topAnchor.constraint(equalTo: box.topAnchor, constant: 8),
                titleLbl.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 14),

                subLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 2),
                subLbl.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 14),
                subLbl.trailingAnchor.constraint(lessThanOrEqualTo: btnRow.leadingAnchor, constant: -10),

                btnRow.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -12),
                btnRow.centerYAnchor.constraint(equalTo: box.centerYAnchor),
                btnRow.widthAnchor.constraint(equalToConstant: rowW),
                btnRow.heightAnchor.constraint(equalToConstant: 28)
            ])
            return box
        }

        let rows: [NSView] = [
            makeOptionCard(
                title: "画质预设",
                subtitle: "一键切换整套 Metal 渲染与 UI 特效档位",
                buttons: [presetUltraBtn, presetHighBtn, presetMediumBtn, presetLowBtn, presetCustomBtn]
            ),
            makeOptionCard(
                title: "实时阴影 (Shadow Map)",
                subtitle: "方向光实时软阴影贴图分辨率（默认 2048²）",
                buttons: [shadowHighBtn, shadowMediumBtn, shadowOffBtn]
            ),
            makeOptionCard(
                title: "抗锯齿 (MSAA)",
                subtitle: "Metal 硬件多重采样边缘平滑（默认 4×）",
                buttons: [aaOnBtn, aaOffBtn]
            ),
            makeOptionCard(
                title: "渲染清晰度 (Render Scale)",
                subtitle: "Retina 视网膜屏幕渲染缩放倍率（默认 2.0×）",
                buttons: [scale20Btn, scale15Btn, scale10Btn]
            ),
            makeOptionCard(
                title: "界面毛玻璃 (Glass UI)",
                subtitle: "大厅与战斗 HUD 半透明磨砂层次效果",
                buttons: [glassOnBtn, glassOffBtn]
            ),
            makeOptionCard(
                title: "粒子特效密度",
                subtitle: "爆炸碎片、受击火花与圣水消散粒子上限",
                buttons: [particlesFullBtn, particlesReducedBtn]
            )
        ]

        for row in rows {
            stack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: settingsPane.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: settingsPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: settingsPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: settingsPane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            stack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            stack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            stack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -12),
            stack.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -8)
        ])
    }

    private func updateGraphicsSettingsButtons() {
        let onBg = NSColor(hex: 0x2563EB)
        let onBorder = NSColor(hex: 0x93C5FD, alpha: 0.85)
        let offBg = NSColor(hex: 0x1E293B)
        let offBorder = NSColor(white: 1.0, alpha: 0.14)

        func style(_ btn: StyledActionButton, active: Bool, accentBg: NSColor = onBg) {
            btn.updatePalette(bgColor: active ? accentBg : offBg, borderColor: active ? onBorder : offBorder)
        }

        style(presetUltraBtn, active: graphicsSettings.preset == .ultra, accentBg: NSColor(hex: 0x7C3AED))
        style(presetHighBtn, active: graphicsSettings.preset == .high)
        style(presetMediumBtn, active: graphicsSettings.preset == .medium, accentBg: NSColor(hex: 0x059669))
        style(presetLowBtn, active: graphicsSettings.preset == .low, accentBg: NSColor(hex: 0xD97706))
        style(presetCustomBtn, active: graphicsSettings.preset == .custom, accentBg: NSColor(hex: 0x0284C7))

        style(shadowHighBtn, active: graphicsSettings.shadowQuality == .high)
        style(shadowMediumBtn, active: graphicsSettings.shadowQuality == .medium)
        style(shadowOffBtn, active: graphicsSettings.shadowQuality == .off)

        style(aaOnBtn, active: graphicsSettings.antialias)
        style(aaOffBtn, active: !graphicsSettings.antialias)

        style(scale20Btn, active: graphicsSettings.renderScale >= 1.8)
        style(scale15Btn, active: graphicsSettings.renderScale >= 1.25 && graphicsSettings.renderScale < 1.8)
        style(scale10Btn, active: graphicsSettings.renderScale < 1.25)

        style(glassOnBtn, active: graphicsSettings.glassBlur)
        style(glassOffBtn, active: !graphicsSettings.glassBlur)

        style(particlesFullBtn, active: graphicsSettings.particleDensity == .full)
        style(particlesReducedBtn, active: graphicsSettings.particleDensity == .reduced)
    }

    private func emitGraphicsUpdate(_ next: GraphicsQualitySettings) {
        graphicsSettings = next
        ClientStorage.saveGraphicsSettings(next)
        updateGraphicsSettingsButtons()
        applyGlassBlur(next.glassBlur)
        delegate?.lobbyDidChangeGraphicsSettings(next)
    }

    // MARK: - Dynamic Deck Builder & Strip Refresh

    private func averageCostString() -> String {
        guard !deck.isEmpty else { return "0.0" }
        let total = deck.reduce(0) { $0 + CardCatalog.card(for: $1).cost }
        return String(format: "%.1f", Double(total) / Double(deck.count))
    }

    private func rebuildBattleDeckStrip() {
        for v in battleDeckStrip.arrangedSubviews {
            battleDeckStrip.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        battleDeckAvgLabel.stringValue = "均费 \(averageCostString())"

        for cid in deck {
            let card = CardCatalog.card(for: cid)
            let tile = DeckTileView(
                card: card,
                image: assets.cardImage(for: cid),
                selected: true,
                inspected: false
            )
            tile.onTap = { [weak self] tappedId in
                guard let self else { return }
                self.inspectedCard = tappedId
                self.updateDeckStates()
                self.switchTab(1)
            }
            battleDeckStrip.addArrangedSubview(tile)
        }
    }

    private func rebuildDeckBuilder() {
        for v in deckRowsStack.arrangedSubviews {
            deckRowsStack.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        deckTileViews.removeAll()

        let allCards = GameConstants.allCardIds
        let row1Cards = Array(allCards.prefix(5))
        let row2Cards = Array(allCards.dropFirst(5))

        for chunk in [row1Cards, row2Cards] {
            let row = NSStackView()
            row.orientation = .horizontal
            row.distribution = .fillEqually
            row.spacing = 8
            for cid in chunk {
                let card = CardCatalog.card(for: cid)
                let tile = DeckTileView(
                    card: card,
                    image: assets.cardImage(for: cid),
                    selected: deck.contains(cid),
                    inspected: inspectedCard == cid
                )
                tile.onTap = { [weak self] tappedId in
                    self?.handleDeckTileTap(tappedId)
                }
                deckTileViews[cid] = tile
                row.addArrangedSubview(tile)
            }
            deckRowsStack.addArrangedSubview(row)
        }

        updateDeckStates()
    }

    private func handleDeckTileTap(_ cardId: CardId) {
        inspectedCard = cardId
        if let idx = deck.firstIndex(of: cardId) {
            if deck.count > 1 {
                deck.remove(at: idx)
            } else {
                delegate?.lobbyDidEmitToast("卡组至少保留 1 张卡牌")
            }
        } else if deck.count < 8 {
            deck.append(cardId)
        } else {
            delegate?.lobbyDidEmitToast("卡组已满 8 张，先点掉一张再换入")
        }

        if deck.count == 8 {
            ClientStorage.saveDeck(deck)
        }
        delegate?.lobbyDidChangeDeck(deck)
        updateDeckStates()
        rebuildBattleDeckStrip()
    }

    private func updateDeckStates() {
        let avg = averageCostString()
        deckHeaderLabel.stringValue = "10 选 8 可视化编组 · 已选 \(deck.count)/8 张 · 均费 \(avg)"
        tabDeckBtn.setButtonTitle("🃏 卡组 (\(deck.count)/8)")

        for cid in GameConstants.allCardIds {
            if let tile = deckTileViews[cid] {
                tile.updateState(
                    card: CardCatalog.card(for: cid),
                    selected: deck.contains(cid),
                    inspected: inspectedCard == cid
                )
            }
        }

        let card = CardCatalog.card(for: inspectedCard)
        inspImageView.image = assets.cardImage(for: inspectedCard)
        inspTitleLabel.stringValue = "\(card.name) · \(card.cost) 圣水（\(card.rarity.displayName) · \(card.miniTag)）"
        inspSpecsLabel.stringValue = CardCatalog.specLines(for: card).map { "\($0.0): \($0.1)" }.joined(separator: "  ·  ")
        inspSummaryLabel.stringValue = card.summary
        inspTipLabel.stringValue = card.counterTip
    }

    private func updateInfiniteButton() {
        if infiniteElixirEnabled {
            infiniteToggleBtn.setButtonTitle("∞ 无限圣水：开")
            infiniteToggleBtn.updatePalette(
                bgColor: NSColor(hex: 0x9333EA),
                borderColor: NSColor(hex: 0xF5D0FE, alpha: 0.7)
            )
        } else {
            infiniteToggleBtn.setButtonTitle("∞ 无限圣水：关")
            infiniteToggleBtn.updatePalette(
                bgColor: NSColor(hex: 0x1E293B),
                borderColor: NSColor(white: 1.0, alpha: 0.16)
            )
        }
    }

    private func updateDifficultyButtons() {
        let inactiveBg = NSColor(hex: 0x1E293B)
        let inactiveBorder = NSColor(white: 1.0, alpha: 0.14)

        diffEasyBtn.updatePalette(
            bgColor: botDifficulty == .easy ? NSColor(hex: 0x059669) : inactiveBg,
            borderColor: botDifficulty == .easy ? NSColor(hex: 0x6EE7B7, alpha: 0.8) : inactiveBorder
        )
        diffNormalBtn.updatePalette(
            bgColor: botDifficulty == .normal ? NSColor(hex: 0x2563EB) : inactiveBg,
            borderColor: botDifficulty == .normal ? NSColor(hex: 0x93C5FD, alpha: 0.8) : inactiveBorder
        )
        diffHardBtn.updatePalette(
            bgColor: botDifficulty == .hard ? NSColor(hex: 0xDC2626) : inactiveBg,
            borderColor: botDifficulty == .hard ? NSColor(hex: 0xFCA5A5, alpha: 0.8) : inactiveBorder
        )
    }

    private func switchTab(_ idx: Int) {
        activeTabIndex = idx
        battlePane.isHidden = (idx != 0)
        deckPane.isHidden = (idx != 1)
        encyPane.isHidden = (idx != 2)
        replaysPane.isHidden = (idx != 3)
        settingsPane.isHidden = (idx != 4)

        let activeBg = NSColor(hex: 0x2563EB)
        let inactiveBg = NSColor(hex: 0x1E293B)
        tabBattleBtn.updatePalette(bgColor: idx == 0 ? activeBg : inactiveBg)
        tabDeckBtn.updatePalette(bgColor: idx == 1 ? activeBg : inactiveBg)
        tabEncyBtn.updatePalette(bgColor: idx == 2 ? activeBg : inactiveBg)
        tabReplaysBtn.updatePalette(bgColor: idx == 3 ? activeBg : inactiveBg)
        tabSettingsBtn.updatePalette(bgColor: idx == 4 ? activeBg : inactiveBg)

        if idx == 3 {
            delegate?.lobbyDidRequestRefreshReplays()
        }
    }

    // MARK: - Actions & NSTextFieldDelegate

    private func wireActions() {
        connectButton.target = self
        connectButton.action = #selector(onReconnect)
        muteButton.target = self
        muteButton.action = #selector(onToggleMute)
        sandboxButton.target = self
        sandboxButton.action = #selector(onToggleSandbox)
        infiniteToggleBtn.target = self
        infiniteToggleBtn.action = #selector(onToggleInfinite)
        diffEasyBtn.target = self
        diffEasyBtn.action = #selector(onDifficultyEasy)
        diffNormalBtn.target = self
        diffNormalBtn.action = #selector(onDifficultyNormal)
        diffHardBtn.target = self
        diffHardBtn.action = #selector(onDifficultyHard)

        tabBattleBtn.target = self
        tabBattleBtn.action = #selector(onTabBattle)
        tabDeckBtn.target = self
        tabDeckBtn.action = #selector(onTabDeck)
        tabEncyBtn.target = self
        tabEncyBtn.action = #selector(onTabEncy)
        tabReplaysBtn.target = self
        tabReplaysBtn.action = #selector(onTabReplays)
        tabSettingsBtn.target = self
        tabSettingsBtn.action = #selector(onTabSettings)

        refreshReplaysBtn.target = self
        refreshReplaysBtn.action = #selector(onRefreshReplays)

        presetUltraBtn.target = self
        presetUltraBtn.action = #selector(onPresetUltra)
        presetHighBtn.target = self
        presetHighBtn.action = #selector(onPresetHigh)
        presetMediumBtn.target = self
        presetMediumBtn.action = #selector(onPresetMedium)
        presetLowBtn.target = self
        presetLowBtn.action = #selector(onPresetLow)
        presetCustomBtn.target = self
        presetCustomBtn.action = #selector(onPresetCustom)

        shadowHighBtn.target = self
        shadowHighBtn.action = #selector(onShadowHigh)
        shadowMediumBtn.target = self
        shadowMediumBtn.action = #selector(onShadowMedium)
        shadowOffBtn.target = self
        shadowOffBtn.action = #selector(onShadowOff)

        aaOnBtn.target = self
        aaOnBtn.action = #selector(onAAOn)
        aaOffBtn.target = self
        aaOffBtn.action = #selector(onAAOff)

        scale20Btn.target = self
        scale20Btn.action = #selector(onScale20)
        scale15Btn.target = self
        scale15Btn.action = #selector(onScale15)
        scale10Btn.target = self
        scale10Btn.action = #selector(onScale10)

        glassOnBtn.target = self
        glassOnBtn.action = #selector(onGlassOn)
        glassOffBtn.target = self
        glassOffBtn.action = #selector(onGlassOff)

        particlesFullBtn.target = self
        particlesFullBtn.action = #selector(onParticlesFull)
        particlesReducedBtn.target = self
        particlesReducedBtn.action = #selector(onParticlesReduced)
    }

    @objc private func onReconnect() {
        let addr = currentServerAddress()
        ClientStorage.saveServerAddress(addr)
        delegate?.lobbyDidRequestReconnect(serverAddress: addr)
    }

    @objc private func onToggleMute() {
        delegate?.lobbyDidToggleMute()
    }

    @objc private func onToggleSandbox() {
        delegate?.lobbyDidToggleSandboxPreview()
    }

    @objc private func onToggleInfinite() {
        delegate?.lobbyDidToggleInfiniteElixir()
    }

    @objc private func onDifficultyEasy() {
        botDifficulty = .easy
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.easy)
    }

    @objc private func onDifficultyNormal() {
        botDifficulty = .normal
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.normal)
    }

    @objc private func onDifficultyHard() {
        botDifficulty = .hard
        updateDifficultyButtons()
        delegate?.lobbyDidSelectBotDifficulty(.hard)
    }

    @objc private func onStartBot() {
        delegate?.lobbyDidRequestStartBot()
    }

    @objc private func onQuickMatch() {
        delegate?.lobbyDidRequestQuickMatch()
    }

    @objc private func onCreateRoom() {
        delegate?.lobbyDidRequestCreateRoom()
    }

    @objc private func onJoinRoom() {
        let code = roomCodeField.stringValue.filter { $0.isNumber }
        guard code.count == 4 else {
            delegate?.lobbyDidEmitToast("请输入 4 位数字房间号")
            return
        }
        delegate?.lobbyDidRequestJoinRoom(code: code)
    }

    @objc private func onTabBattle() { switchTab(0) }
    @objc private func onTabDeck() { switchTab(1) }
    @objc private func onTabEncy() { switchTab(2) }
    @objc private func onTabReplays() { switchTab(3) }
    @objc private func onTabSettings() { switchTab(4) }
    @objc private func onOpenDeckTab() { switchTab(1) }
    @objc private func onRefreshReplays() { delegate?.lobbyDidRequestRefreshReplays() }

    @objc private func onPresetUltra() { emitGraphicsUpdate(.forPreset(.ultra)) }
    @objc private func onPresetHigh() { emitGraphicsUpdate(.forPreset(.high)) }
    @objc private func onPresetMedium() { emitGraphicsUpdate(.forPreset(.medium)) }
    @objc private func onPresetLow() { emitGraphicsUpdate(.forPreset(.low)) }
    @objc private func onPresetCustom() {
        var next = graphicsSettings
        next.preset = .custom
        emitGraphicsUpdate(next)
    }

    @objc private func onShadowHigh() {
        var next = graphicsSettings; next.preset = .custom; next.shadowQuality = .high
        emitGraphicsUpdate(next)
    }
    @objc private func onShadowMedium() {
        var next = graphicsSettings; next.preset = .custom; next.shadowQuality = .medium
        emitGraphicsUpdate(next)
    }
    @objc private func onShadowOff() {
        var next = graphicsSettings; next.preset = .custom; next.shadowQuality = .off
        emitGraphicsUpdate(next)
    }
    @objc private func onAAOn() {
        var next = graphicsSettings; next.preset = .custom; next.antialias = true
        emitGraphicsUpdate(next)
    }
    @objc private func onAAOff() {
        var next = graphicsSettings; next.preset = .custom; next.antialias = false
        emitGraphicsUpdate(next)
    }
    @objc private func onScale20() {
        var next = graphicsSettings; next.preset = .custom; next.renderScale = 2.0
        emitGraphicsUpdate(next)
    }
    @objc private func onScale15() {
        var next = graphicsSettings; next.preset = .custom; next.renderScale = 1.5
        emitGraphicsUpdate(next)
    }
    @objc private func onScale10() {
        var next = graphicsSettings; next.preset = .custom; next.renderScale = 1.0
        emitGraphicsUpdate(next)
    }
    @objc private func onGlassOn() {
        var next = graphicsSettings; next.preset = .custom; next.glassBlur = true
        emitGraphicsUpdate(next)
    }
    @objc private func onGlassOff() {
        var next = graphicsSettings; next.preset = .custom; next.glassBlur = false
        emitGraphicsUpdate(next)
    }
    @objc private func onParticlesFull() {
        var next = graphicsSettings; next.preset = .custom; next.particleDensity = .full
        emitGraphicsUpdate(next)
    }
    @objc private func onParticlesReduced() {
        var next = graphicsSettings; next.preset = .custom; next.particleDensity = .reduced
        emitGraphicsUpdate(next)
    }

    @objc private func onResetDefaultDeck() {
        deck = GameConstants.defaultDeck
        ClientStorage.saveDeck(deck)
        delegate?.lobbyDidChangeDeck(deck)
        updateDeckStates()
        rebuildBattleDeckStrip()
        delegate?.lobbyDidEmitToast("已恢复默认 8 张卡组")
    }

    func controlTextDidChange(_ obj: Notification) {
        guard let field = obj.object as? NSTextField, field === roomCodeField else { return }
        let digitsOnly = String(field.stringValue.filter { $0.isNumber }.prefix(4))
        if field.stringValue != digitsOnly {
            field.stringValue = digitsOnly
        }
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            if control === serverField {
                onReconnect()
                return true
            }
            if control === roomCodeField {
                onJoinRoom()
                return true
            }
        }
        return false
    }
}

private extension NSLayoutConstraint {
    func withPriority(_ priority: NSLayoutConstraint.Priority) -> NSLayoutConstraint {
        self.priority = priority
        return self
    }
}
