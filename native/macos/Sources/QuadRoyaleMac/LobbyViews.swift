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
    var onAction: (() -> Void)? {
        didSet {
            if onAction != nil && target == nil && action == nil {
                target = self
                action = #selector(handleClosureAction)
            }
        }
    }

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

    @objc private func handleClosureAction() {
        onAction?()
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

    init(card: CardDef, image: NSImage, selected: Bool, inspected: Bool, compact: Bool = false) {
        self.cardId = card.id
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = compact ? 9.0 : 11.0
        layer?.masksToBounds = true
        setupViews(card: card, image: image, compact: compact)
        updateState(card: card, selected: selected, inspected: inspected)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupViews(card: CardDef, image: NSImage, compact: Bool) {
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.image = image
        imageView.imageScaling = .scaleProportionallyUpOrDown
        imageView.wantsLayer = true
        imageView.layer?.cornerRadius = compact ? 6.0 : 7.0
        imageView.layer?.masksToBounds = true
        addSubview(imageView)

        costBadge.translatesAutoresizingMaskIntoConstraints = false
        costBadge.stringValue = "\(card.cost)"
        costBadge.font = NSFont.monospacedDigitSystemFont(ofSize: compact ? 10.5 : 11.5, weight: .heavy)
        costBadge.textColor = .white
        costBadge.alignment = .center
        costBadge.wantsLayer = true
        costBadge.layer?.backgroundColor = NSColor(hex: 0x9333EA).cgColor
        costBadge.layer?.cornerRadius = compact ? 8.5 : 9.5
        costBadge.layer?.borderWidth = 1.0
        costBadge.layer?.borderColor = NSColor(hex: 0xE9D5FF, alpha: 0.7).cgColor
        addSubview(costBadge)

        checkBadge.translatesAutoresizingMaskIntoConstraints = false
        checkBadge.font = NSFont.systemFont(ofSize: compact ? 10.0 : 11.0, weight: .heavy)
        checkBadge.textColor = .white
        checkBadge.alignment = .center
        checkBadge.wantsLayer = true
        checkBadge.layer?.backgroundColor = NSColor(hex: 0x16A34A).cgColor
        checkBadge.layer?.cornerRadius = compact ? 8.5 : 9.5
        addSubview(checkBadge)

        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        nameLabel.stringValue = card.name
        nameLabel.font = NSFont.systemFont(ofSize: compact ? 10.5 : 11.5, weight: .bold)
        nameLabel.textColor = NSColor(hex: 0xF8FAFC)
        nameLabel.alignment = .center
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        addSubview(nameLabel)

        statLabel.translatesAutoresizingMaskIntoConstraints = false
        statLabel.stringValue = card.miniStatText
        statLabel.font = NSFont.systemFont(ofSize: compact ? 8.5 : 9.5, weight: .medium)
        statLabel.textColor = NSColor(hex: 0x94A3B8)
        statLabel.alignment = .center
        statLabel.lineBreakMode = .byTruncatingTail
        statLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        addSubview(statLabel)

        let imgW: CGFloat = compact ? 48 : 78
        let imgH: CGFloat = compact ? 50 : 86
        let badgeW: CGFloat = compact ? 18 : 20
        let badgeH: CGFloat = compact ? 17 : 19
        let chkSize: CGFloat = compact ? 17 : 19
        let padX: CGFloat = compact ? 2 : 4

        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: topAnchor, constant: compact ? 5 : 6),
            imageView.centerXAnchor.constraint(equalTo: centerXAnchor),
            imageView.widthAnchor.constraint(equalToConstant: imgW),
            imageView.heightAnchor.constraint(equalToConstant: imgH),

            costBadge.topAnchor.constraint(equalTo: topAnchor, constant: compact ? 3 : 4),
            costBadge.leadingAnchor.constraint(equalTo: leadingAnchor, constant: compact ? 3 : 5),
            costBadge.widthAnchor.constraint(equalToConstant: badgeW),
            costBadge.heightAnchor.constraint(equalToConstant: badgeH),

            checkBadge.topAnchor.constraint(equalTo: topAnchor, constant: compact ? 3 : 4),
            checkBadge.trailingAnchor.constraint(equalTo: trailingAnchor, constant: compact ? -3 : -5),
            checkBadge.widthAnchor.constraint(equalToConstant: chkSize),
            checkBadge.heightAnchor.constraint(equalToConstant: chkSize),

            nameLabel.topAnchor.constraint(equalTo: imageView.bottomAnchor, constant: compact ? 3 : 4),
            nameLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: padX),
            nameLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -padX),

            statLabel.topAnchor.constraint(equalTo: nameLabel.bottomAnchor, constant: 1),
            statLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: padX),
            statLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -padX),
            statLabel.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: compact ? -3 : -4)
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
    func lobbyDidRequestWatchReplay(_ summary: ReplaySummary)
    func lobbyDidRequestReplayIntro()
    func lobbyDidRequestOpenGraphicsSettings()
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
    private var playerRecord: PlayerRecord
    private var activeTabIndex: Int = 0

    private let cardContainer = NSView()
    private let playerRecordLabel = NSTextField(labelWithString: "🏆 0 · Lv.1 · 0胜0负")
    private let statusDot = NSView()
    private let statusTextLabel = NSTextField(labelWithString: "离线")
    private let serverField = NSTextField()
    private let connectButton: StyledActionButton
    private let sandboxButton: StyledActionButton
    private let replayIntroButton: StyledActionButton
    private let graphicsButton: StyledActionButton
    private let muteButton: StyledActionButton

    // 4 Main Tabs (strict 3-platform parity: 对战 / 卡组 / 图鉴 / 战报)
    private let tabBattleBtn: StyledActionButton
    private let tabDeckBtn: StyledActionButton
    private let tabEncyBtn: StyledActionButton
    private let tabReplaysBtn: StyledActionButton

    // Panes
    private let battlePane = NSView()
    private let deckPane = NSView()
    private let encyPane = NSView()
    private let replaysPane = NSView()

    // Battle Pane subviews
    private let infiniteToggleBtn: StyledActionButton
    private let diffEasyBtn: StyledActionButton
    private let diffNormalBtn: StyledActionButton
    private let diffHardBtn: StyledActionButton
    private let roomCodeField = NSTextField()
    private let lanInfoLabel = NSTextField(labelWithString: "服务端信息：等待连接...")
    private let battleDeckAvgLabel = NSTextField(labelWithString: "均费 3.8")
    private let battleDeckGrid = NSStackView()

    // Deck Pane subviews (Portrait: 4x2 active deck + 4-col all-10 pool + bottom inspector)
    private let deckHeaderLabel = NSTextField(labelWithString: "已选 8/8 · 均费 3.8")
    private let deckActiveGrid = NSStackView()
    private let deckPoolGrid = NSStackView()
    private var deckTileViews: [CardId: DeckTileView] = [:]
    private let inspImageView = NSImageView()
    private let inspTitleLabel = NSTextField(labelWithString: "")
    private let inspSpecsLabel = NSTextField(wrappingLabelWithString: "")
    private let inspSummaryLabel = NSTextField(wrappingLabelWithString: "")
    private let inspTipLabel = NSTextField(wrappingLabelWithString: "")

    // Replays Pane subviews
    private let replaysRecordLabel = NSTextField(wrappingLabelWithString: "")
    private let replaysStatusLabel = NSTextField(wrappingLabelWithString: "等待拉取服务端战报...")
    private let refreshReplaysBtn: StyledActionButton
    private let replaysListStack = NSStackView()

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
        self.playerRecord = initialPlayerRecord

        self.connectButton = StyledActionButton(
            title: "连接",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 11.0,
            cornerRadius: 7.0
        )
        self.sandboxButton = StyledActionButton(
            title: "3D",
            bgColor: NSColor(hex: 0x0F766E),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 7.0
        )
        self.replayIntroButton = StyledActionButton(
            title: "▶ 重播",
            bgColor: NSColor(hex: 0x4338CA),
            fontSize: 11.0,
            cornerRadius: 7.0
        )
        self.graphicsButton = StyledActionButton(
            title: "⚙ 画质",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 11.0,
            cornerRadius: 7.0
        )
        self.muteButton = StyledActionButton(
            title: initialMuted ? "🔇" : "🔊",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 12.5,
            cornerRadius: 7.0
        )

        self.tabBattleBtn = StyledActionButton(title: "⚔️ 对战", bgColor: NSColor(hex: 0x2563EB), fontSize: 12.5, weight: .bold, cornerRadius: 10.0)
        self.tabDeckBtn = StyledActionButton(title: "🃏 卡组", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, weight: .bold, cornerRadius: 10.0)
        self.tabEncyBtn = StyledActionButton(title: "📖 图鉴", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, weight: .bold, cornerRadius: 10.0)
        self.tabReplaysBtn = StyledActionButton(title: "📜 战报", bgColor: NSColor(hex: 0x1E293B), fontSize: 12.5, weight: .bold, cornerRadius: 10.0)

        self.infiniteToggleBtn = StyledActionButton(
            title: "∞ 圣水：关",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 11.5,
            cornerRadius: 7.0
        )
        self.diffEasyBtn = StyledActionButton(title: "简单", bgColor: NSColor(hex: 0x1E293B), fontSize: 11.5, cornerRadius: 7.0)
        self.diffNormalBtn = StyledActionButton(title: "普通", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 7.0)
        self.diffHardBtn = StyledActionButton(title: "困难", bgColor: NSColor(hex: 0x1E293B), fontSize: 11.5, cornerRadius: 7.0)

        self.refreshReplaysBtn = StyledActionButton(title: "🔄 刷新", bgColor: NSColor(hex: 0x2563EB), fontSize: 11.5, cornerRadius: 7.0)

        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(hex: 0x060A14, alpha: 0.68).cgColor

        serverField.stringValue = initialServer
        sandboxButton.toolTip = "3D 校园沙盒轨道预览"
        replayIntroButton.toolTip = "完整重播两阶段开机动画与音效"
        graphicsButton.toolTip = "打开画面品质设置面板"
        setupHierarchy()
        wireActions()
        updateInfiniteButton()
        updateDifficultyButtons()
        updatePlayerRecord(initialPlayerRecord)
        applyGlassBlur(initialGraphics.glassBlur)
        rebuildBattleDeckStrip()
        rebuildDeckBuilder()
        buildEncyclopediaPane()
        setupReplaysPane()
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
            cardContainer.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            cardContainer.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8),
            cardContainer.topAnchor.constraint(greaterThanOrEqualTo: topAnchor, constant: 8),
            cardContainer.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -8),
            cardContainer.widthAnchor.constraint(lessThanOrEqualToConstant: 500),
            cardContainer.widthAnchor.constraint(equalTo: widthAnchor, constant: -16).withPriority(.defaultHigh),
            cardContainer.heightAnchor.constraint(lessThanOrEqualToConstant: 880),
            cardContainer.heightAnchor.constraint(equalTo: heightAnchor, constant: -16).withPriority(.defaultHigh)
        ])

        // Compact 2-Row Portrait Top Header
        let headerBox = NSView()
        headerBox.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(headerBox)

        let titleLabel = NSTextField(labelWithString: "野狗战争")
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = NSFont.systemFont(ofSize: 16, weight: .heavy)
        titleLabel.textColor = .white
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        headerBox.addSubview(titleLabel)

        let recordPill = NSView()
        recordPill.translatesAutoresizingMaskIntoConstraints = false
        recordPill.wantsLayer = true
        recordPill.layer?.backgroundColor = NSColor(hex: 0x1E293B, alpha: 0.92).cgColor
        recordPill.layer?.cornerRadius = 10.0
        recordPill.layer?.borderWidth = 1.0
        recordPill.layer?.borderColor = NSColor(hex: 0xFACC15, alpha: 0.35).cgColor
        headerBox.addSubview(recordPill)

        playerRecordLabel.translatesAutoresizingMaskIntoConstraints = false
        playerRecordLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .bold)
        playerRecordLabel.textColor = NSColor(hex: 0xFDE68A)
        playerRecordLabel.lineBreakMode = .byTruncatingTail
        playerRecordLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        recordPill.addSubview(playerRecordLabel)

        let statusPill = NSView()
        statusPill.translatesAutoresizingMaskIntoConstraints = false
        statusPill.wantsLayer = true
        statusPill.layer?.backgroundColor = NSColor(hex: 0x1E293B, alpha: 0.9).cgColor
        statusPill.layer?.cornerRadius = 10.0
        statusPill.layer?.borderWidth = 1.0
        statusPill.layer?.borderColor = NSColor(white: 1.0, alpha: 0.12).cgColor
        headerBox.addSubview(statusPill)

        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 4.0
        statusDot.layer?.backgroundColor = NSColor(hex: 0xEF4444).cgColor
        statusPill.addSubview(statusDot)

        statusTextLabel.translatesAutoresizingMaskIntoConstraints = false
        statusTextLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .bold)
        statusTextLabel.textColor = NSColor(hex: 0xFCA5A5)
        statusTextLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        statusPill.addSubview(statusTextLabel)

        serverField.translatesAutoresizingMaskIntoConstraints = false
        serverField.placeholderString = "127.0.0.1:3000"
        serverField.font = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .medium)
        serverField.isEditable = true
        serverField.isBezeled = true
        serverField.bezelStyle = .roundedBezel
        serverField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        serverField.delegate = self
        headerBox.addSubview(serverField)

        for btn in [connectButton, sandboxButton, replayIntroButton, graphicsButton, muteButton] {
            btn.translatesAutoresizingMaskIntoConstraints = false
            headerBox.addSubview(btn)
        }

        // Fixed Bottom 4-Tab Bar (1:1 Clash Royale portrait parity: 对战 | 卡组 | 图鉴 | 战报)
        let tabDivider = NSView()
        tabDivider.translatesAutoresizingMaskIntoConstraints = false
        tabDivider.wantsLayer = true
        tabDivider.layer?.backgroundColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        cardContainer.addSubview(tabDivider)

        let tabBar = NSStackView(views: [tabBattleBtn, tabDeckBtn, tabEncyBtn, tabReplaysBtn])
        tabBar.translatesAutoresizingMaskIntoConstraints = false
        tabBar.orientation = .horizontal
        tabBar.distribution = .fillEqually
        tabBar.spacing = 6
        cardContainer.addSubview(tabBar)

        // Pane Container between Top Header and Bottom Tab Bar
        let paneHost = NSView()
        paneHost.translatesAutoresizingMaskIntoConstraints = false
        cardContainer.addSubview(paneHost)

        NSLayoutConstraint.activate([
            headerBox.topAnchor.constraint(equalTo: cardContainer.topAnchor, constant: 10),
            headerBox.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 10),
            headerBox.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -10),
            headerBox.heightAnchor.constraint(equalToConstant: 64),

            // Header Row 1: Title + Record Pill | [▶ 重播][⚙ 画质][🔊]
            titleLabel.leadingAnchor.constraint(equalTo: headerBox.leadingAnchor),
            titleLabel.topAnchor.constraint(equalTo: headerBox.topAnchor, constant: 4),

            muteButton.trailingAnchor.constraint(equalTo: headerBox.trailingAnchor),
            muteButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            muteButton.widthAnchor.constraint(equalToConstant: 28),
            muteButton.heightAnchor.constraint(equalToConstant: 26),

            graphicsButton.trailingAnchor.constraint(equalTo: muteButton.leadingAnchor, constant: -4),
            graphicsButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            graphicsButton.widthAnchor.constraint(equalToConstant: 56),
            graphicsButton.heightAnchor.constraint(equalToConstant: 26),

            replayIntroButton.trailingAnchor.constraint(equalTo: graphicsButton.leadingAnchor, constant: -4),
            replayIntroButton.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            replayIntroButton.widthAnchor.constraint(equalToConstant: 56),
            replayIntroButton.heightAnchor.constraint(equalToConstant: 26),

            recordPill.leadingAnchor.constraint(equalTo: titleLabel.trailingAnchor, constant: 6),
            recordPill.trailingAnchor.constraint(lessThanOrEqualTo: replayIntroButton.leadingAnchor, constant: -6),
            recordPill.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            recordPill.heightAnchor.constraint(equalToConstant: 24),

            playerRecordLabel.leadingAnchor.constraint(equalTo: recordPill.leadingAnchor, constant: 7),
            playerRecordLabel.trailingAnchor.constraint(equalTo: recordPill.trailingAnchor, constant: -7),
            playerRecordLabel.centerYAnchor.constraint(equalTo: recordPill.centerYAnchor),

            // Header Row 2: [● 在线] + [Server Address Field] + [连接][3D]
            statusPill.leadingAnchor.constraint(equalTo: headerBox.leadingAnchor),
            statusPill.bottomAnchor.constraint(equalTo: headerBox.bottomAnchor, constant: -2),
            statusPill.heightAnchor.constraint(equalToConstant: 24),

            statusDot.leadingAnchor.constraint(equalTo: statusPill.leadingAnchor, constant: 7),
            statusDot.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),
            statusDot.widthAnchor.constraint(equalToConstant: 8),
            statusDot.heightAnchor.constraint(equalToConstant: 8),

            statusTextLabel.leadingAnchor.constraint(equalTo: statusDot.trailingAnchor, constant: 5),
            statusTextLabel.trailingAnchor.constraint(equalTo: statusPill.trailingAnchor, constant: -8),
            statusTextLabel.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),

            sandboxButton.trailingAnchor.constraint(equalTo: headerBox.trailingAnchor),
            sandboxButton.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),
            sandboxButton.widthAnchor.constraint(equalToConstant: 34),
            sandboxButton.heightAnchor.constraint(equalToConstant: 26),

            connectButton.trailingAnchor.constraint(equalTo: sandboxButton.leadingAnchor, constant: -5),
            connectButton.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),
            connectButton.widthAnchor.constraint(equalToConstant: 44),
            connectButton.heightAnchor.constraint(equalToConstant: 26),

            serverField.leadingAnchor.constraint(equalTo: statusPill.trailingAnchor, constant: 6),
            serverField.trailingAnchor.constraint(equalTo: connectButton.leadingAnchor, constant: -5),
            serverField.centerYAnchor.constraint(equalTo: statusPill.centerYAnchor),

            // Bottom Fixed 4-Tab Bar
            tabBar.bottomAnchor.constraint(equalTo: cardContainer.bottomAnchor, constant: -10),
            tabBar.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 10),
            tabBar.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -10),
            tabBar.heightAnchor.constraint(equalToConstant: 42),

            tabDivider.bottomAnchor.constraint(equalTo: tabBar.topAnchor, constant: -8),
            tabDivider.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 10),
            tabDivider.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -10),
            tabDivider.heightAnchor.constraint(equalToConstant: 1),

            // Central Pane Host
            paneHost.topAnchor.constraint(equalTo: headerBox.bottomAnchor, constant: 8),
            paneHost.leadingAnchor.constraint(equalTo: cardContainer.leadingAnchor, constant: 10),
            paneHost.trailingAnchor.constraint(equalTo: cardContainer.trailingAnchor, constant: -10),
            paneHost.bottomAnchor.constraint(equalTo: tabDivider.topAnchor, constant: -6)
        ])

        for pane in [battlePane, deckPane, encyPane, replaysPane] {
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
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        battlePane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        // 1. Primary Bot Battle CTA
        let botBtn = StyledActionButton(
            title: "🤖 开始人机对战",
            bgColor: NSColor(hex: 0x2563EB),
            fontSize: 15.0,
            weight: .bold,
            cornerRadius: 12.0,
            target: self,
            action: #selector(onStartBot)
        )
        botBtn.translatesAutoresizingMaskIntoConstraints = false
        docView.addSubview(botBtn)

        // 2. Compact Bot Options Strip: 3-Tier AI Difficulty + Infinite Elixir Toggle
        let botOptionsBar = NSView()
        botOptionsBar.translatesAutoresizingMaskIntoConstraints = false
        botOptionsBar.wantsLayer = true
        botOptionsBar.layer?.backgroundColor = NSColor(hex: 0x131D30, alpha: 0.92).cgColor
        botOptionsBar.layer?.cornerRadius = 10.0
        botOptionsBar.layer?.borderWidth = 1.0
        botOptionsBar.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        docView.addSubview(botOptionsBar)

        let diffLabel = NSTextField(labelWithString: "难度")
        diffLabel.translatesAutoresizingMaskIntoConstraints = false
        diffLabel.font = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        diffLabel.textColor = NSColor(hex: 0xCBD5E1)
        botOptionsBar.addSubview(diffLabel)

        let diffStack = NSStackView(views: [diffEasyBtn, diffNormalBtn, diffHardBtn])
        diffStack.translatesAutoresizingMaskIntoConstraints = false
        diffStack.orientation = .horizontal
        diffStack.distribution = .fillEqually
        diffStack.spacing = 4
        botOptionsBar.addSubview(diffStack)

        infiniteToggleBtn.translatesAutoresizingMaskIntoConstraints = false
        botOptionsBar.addSubview(infiniteToggleBtn)

        // 3. Quick Match & 4-Digit Friend Room Card
        let roomCard = NSView()
        roomCard.translatesAutoresizingMaskIntoConstraints = false
        roomCard.wantsLayer = true
        roomCard.layer?.backgroundColor = NSColor(hex: 0x162033, alpha: 0.92).cgColor
        roomCard.layer?.cornerRadius = 12.0
        roomCard.layer?.borderWidth = 1.0
        roomCard.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        docView.addSubview(roomCard)

        let quickBtn = StyledActionButton(
            title: "⚡ 快速匹配",
            bgColor: NSColor(hex: 0x059669),
            fontSize: 13.0,
            weight: .bold,
            cornerRadius: 9.0,
            target: self,
            action: #selector(onQuickMatch)
        )
        let createRoomBtn = StyledActionButton(
            title: "🏠 创建好友房",
            bgColor: NSColor(hex: 0x7C3AED),
            fontSize: 13.0,
            weight: .bold,
            cornerRadius: 9.0,
            target: self,
            action: #selector(onCreateRoom)
        )
        let pvpTopRow = NSStackView(views: [quickBtn, createRoomBtn])
        pvpTopRow.translatesAutoresizingMaskIntoConstraints = false
        pvpTopRow.orientation = .horizontal
        pvpTopRow.distribution = .fillEqually
        pvpTopRow.spacing = 8
        roomCard.addSubview(pvpTopRow)

        roomCodeField.translatesAutoresizingMaskIntoConstraints = false
        roomCodeField.placeholderString = "输入4位数字房号"
        roomCodeField.font = NSFont.monospacedSystemFont(ofSize: 13.0, weight: .bold)
        roomCodeField.alignment = .center
        roomCodeField.isEditable = true
        roomCodeField.isBezeled = true
        roomCodeField.bezelStyle = .roundedBezel
        roomCodeField.delegate = self
        roomCard.addSubview(roomCodeField)

        let joinRoomBtn = StyledActionButton(
            title: "加入好友房",
            bgColor: NSColor(hex: 0xEA580C),
            fontSize: 12.5,
            weight: .bold,
            cornerRadius: 9.0,
            target: self,
            action: #selector(onJoinRoom)
        )
        joinRoomBtn.translatesAutoresizingMaskIntoConstraints = false
        roomCard.addSubview(joinRoomBtn)

        lanInfoLabel.translatesAutoresizingMaskIntoConstraints = false
        lanInfoLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        lanInfoLabel.textColor = NSColor(hex: 0x94A3B8)
        lanInfoLabel.lineBreakMode = .byTruncatingTail
        lanInfoLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        roomCard.addSubview(lanInfoLabel)

        // 4. Current 8-Card Deck Preview Section (Portrait 4 cols x 2 rows Grid!)
        let deckBox = NSView()
        deckBox.translatesAutoresizingMaskIntoConstraints = false
        deckBox.wantsLayer = true
        deckBox.layer?.backgroundColor = NSColor(hex: 0x111A2B, alpha: 0.92).cgColor
        deckBox.layer?.cornerRadius = 12.0
        deckBox.layer?.borderWidth = 1.0
        deckBox.layer?.borderColor = NSColor(white: 1.0, alpha: 0.1).cgColor
        docView.addSubview(deckBox)

        let deckBoxTitle = NSTextField(labelWithString: "当前出战卡组")
        deckBoxTitle.translatesAutoresizingMaskIntoConstraints = false
        deckBoxTitle.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        deckBoxTitle.textColor = .white
        deckBox.addSubview(deckBoxTitle)

        battleDeckAvgLabel.translatesAutoresizingMaskIntoConstraints = false
        battleDeckAvgLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .bold)
        battleDeckAvgLabel.textColor = NSColor(hex: 0xD8B4FE)
        deckBox.addSubview(battleDeckAvgLabel)

        let editDeckBtn = StyledActionButton(
            title: "调整卡组 →",
            bgColor: NSColor(hex: 0x1E293B),
            fontSize: 11.0,
            cornerRadius: 7.0,
            target: self,
            action: #selector(onOpenDeckTab)
        )
        editDeckBtn.translatesAutoresizingMaskIntoConstraints = false
        deckBox.addSubview(editDeckBtn)

        battleDeckGrid.translatesAutoresizingMaskIntoConstraints = false
        battleDeckGrid.orientation = .vertical
        battleDeckGrid.distribution = .fillEqually
        battleDeckGrid.spacing = 6
        deckBox.addSubview(battleDeckGrid)

        // 5. Wrapping Control Tips Footer
        let tipLabel = NSTextField(
            wrappingLabelWithString: "操作提示：战斗中支持「点击选牌再点战场」或「直接从手牌拖拽到 3D 战场」出牌，数字键 1-4 快捷选卡，右键/ESC 取消。"
        )
        tipLabel.translatesAutoresizingMaskIntoConstraints = false
        tipLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
        tipLabel.textColor = NSColor(hex: 0x94A3B8)
        docView.addSubview(tipLabel)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: battlePane.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: battlePane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: battlePane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: battlePane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),

            botBtn.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            botBtn.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            botBtn.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -4),
            botBtn.heightAnchor.constraint(equalToConstant: 44),

            botOptionsBar.topAnchor.constraint(equalTo: botBtn.bottomAnchor, constant: 8),
            botOptionsBar.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            botOptionsBar.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -4),
            botOptionsBar.heightAnchor.constraint(equalToConstant: 36),

            diffLabel.leadingAnchor.constraint(equalTo: botOptionsBar.leadingAnchor, constant: 10),
            diffLabel.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),

            diffStack.leadingAnchor.constraint(equalTo: diffLabel.trailingAnchor, constant: 6),
            diffStack.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),
            diffStack.widthAnchor.constraint(equalToConstant: 144),
            diffStack.heightAnchor.constraint(equalToConstant: 24),

            infiniteToggleBtn.trailingAnchor.constraint(equalTo: botOptionsBar.trailingAnchor, constant: -8),
            infiniteToggleBtn.centerYAnchor.constraint(equalTo: botOptionsBar.centerYAnchor),
            infiniteToggleBtn.widthAnchor.constraint(equalToConstant: 110),
            infiniteToggleBtn.heightAnchor.constraint(equalToConstant: 24),

            roomCard.topAnchor.constraint(equalTo: botOptionsBar.bottomAnchor, constant: 8),
            roomCard.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            roomCard.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -4),
            roomCard.heightAnchor.constraint(equalToConstant: 104),

            pvpTopRow.topAnchor.constraint(equalTo: roomCard.topAnchor, constant: 8),
            pvpTopRow.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 10),
            pvpTopRow.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -10),
            pvpTopRow.heightAnchor.constraint(equalToConstant: 32),

            joinRoomBtn.topAnchor.constraint(equalTo: pvpTopRow.bottomAnchor, constant: 8),
            joinRoomBtn.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -10),
            joinRoomBtn.widthAnchor.constraint(equalToConstant: 104),
            joinRoomBtn.heightAnchor.constraint(equalToConstant: 28),

            roomCodeField.centerYAnchor.constraint(equalTo: joinRoomBtn.centerYAnchor),
            roomCodeField.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 10),
            roomCodeField.trailingAnchor.constraint(equalTo: joinRoomBtn.leadingAnchor, constant: -8),

            lanInfoLabel.bottomAnchor.constraint(equalTo: roomCard.bottomAnchor, constant: -7),
            lanInfoLabel.leadingAnchor.constraint(equalTo: roomCard.leadingAnchor, constant: 10),
            lanInfoLabel.trailingAnchor.constraint(equalTo: roomCard.trailingAnchor, constant: -10),

            deckBox.topAnchor.constraint(equalTo: roomCard.bottomAnchor, constant: 8),
            deckBox.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckBox.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -4),
            deckBox.heightAnchor.constraint(equalToConstant: 236),

            deckBoxTitle.topAnchor.constraint(equalTo: deckBox.topAnchor, constant: 8),
            deckBoxTitle.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 10),

            battleDeckAvgLabel.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            battleDeckAvgLabel.leadingAnchor.constraint(equalTo: deckBoxTitle.trailingAnchor, constant: 8),

            editDeckBtn.centerYAnchor.constraint(equalTo: deckBoxTitle.centerYAnchor),
            editDeckBtn.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -10),
            editDeckBtn.widthAnchor.constraint(equalToConstant: 82),
            editDeckBtn.heightAnchor.constraint(equalToConstant: 22),

            battleDeckGrid.topAnchor.constraint(equalTo: deckBoxTitle.bottomAnchor, constant: 8),
            battleDeckGrid.leadingAnchor.constraint(equalTo: deckBox.leadingAnchor, constant: 8),
            battleDeckGrid.trailingAnchor.constraint(equalTo: deckBox.trailingAnchor, constant: -8),
            battleDeckGrid.bottomAnchor.constraint(equalTo: deckBox.bottomAnchor, constant: -8),

            tipLabel.topAnchor.constraint(equalTo: deckBox.bottomAnchor, constant: 8),
            tipLabel.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            tipLabel.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),
            tipLabel.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -6)
        ])
    }

    private func setupDeckPane() {
        deckHeaderLabel.translatesAutoresizingMaskIntoConstraints = false
        deckHeaderLabel.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        deckHeaderLabel.textColor = .white
        deckHeaderLabel.lineBreakMode = .byTruncatingTail
        deckHeaderLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        deckPane.addSubview(deckHeaderLabel)

        let resetBtn = StyledActionButton(
            title: "恢复默认",
            bgColor: NSColor(hex: 0x334155),
            fontSize: 11.5,
            cornerRadius: 7.0,
            target: self,
            action: #selector(onResetDefaultDeck)
        )
        resetBtn.translatesAutoresizingMaskIntoConstraints = false
        deckPane.addSubview(resetBtn)

        // Scrollable top 4x2 active deck + middle 4-col all-10 card pool
        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        deckPane.addSubview(scrollView)

        let docView = FlippedContentView()
        docView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = docView

        let activeSectionTitle = NSTextField(labelWithString: "当前出战卡组 (4×2 · 点击移出 / 检视)")
        activeSectionTitle.translatesAutoresizingMaskIntoConstraints = false
        activeSectionTitle.font = NSFont.systemFont(ofSize: 11.0, weight: .bold)
        activeSectionTitle.textColor = NSColor(hex: 0x93C5FD)
        docView.addSubview(activeSectionTitle)

        deckActiveGrid.translatesAutoresizingMaskIntoConstraints = false
        deckActiveGrid.orientation = .vertical
        deckActiveGrid.distribution = .fillEqually
        deckActiveGrid.spacing = 6
        docView.addSubview(deckActiveGrid)

        let poolSectionTitle = NSTextField(labelWithString: "全部卡牌池 (10 选 8 · 点击加入 / 移出)")
        poolSectionTitle.translatesAutoresizingMaskIntoConstraints = false
        poolSectionTitle.font = NSFont.systemFont(ofSize: 11.0, weight: .bold)
        poolSectionTitle.textColor = NSColor(hex: 0xFDE68A)
        docView.addSubview(poolSectionTitle)

        deckPoolGrid.translatesAutoresizingMaskIntoConstraints = false
        deckPoolGrid.orientation = .vertical
        deckPoolGrid.distribution = .fillEqually
        deckPoolGrid.spacing = 6
        docView.addSubview(deckPoolGrid)

        // Fixed Bottom Selected Card Inspector Panel
        let inspectorBox = NSView()
        inspectorBox.translatesAutoresizingMaskIntoConstraints = false
        inspectorBox.wantsLayer = true
        inspectorBox.layer?.backgroundColor = NSColor(hex: 0x162033, alpha: 0.96).cgColor
        inspectorBox.layer?.cornerRadius = 11.0
        inspectorBox.layer?.borderWidth = 1.0
        inspectorBox.layer?.borderColor = NSColor(hex: 0x38BDF8, alpha: 0.35).cgColor
        deckPane.addSubview(inspectorBox)

        inspImageView.translatesAutoresizingMaskIntoConstraints = false
        inspImageView.imageScaling = .scaleProportionallyUpOrDown
        inspImageView.wantsLayer = true
        inspImageView.layer?.cornerRadius = 7.0
        inspImageView.layer?.masksToBounds = true
        inspectorBox.addSubview(inspImageView)

        inspTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTitleLabel.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        inspTitleLabel.textColor = .white
        inspTitleLabel.lineBreakMode = .byTruncatingTail
        inspTitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        inspectorBox.addSubview(inspTitleLabel)

        inspSpecsLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSpecsLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .semibold)
        inspSpecsLabel.textColor = NSColor(hex: 0x7DD3FC)
        inspSpecsLabel.maximumNumberOfLines = 2
        inspSpecsLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspSpecsLabel)

        inspSummaryLabel.translatesAutoresizingMaskIntoConstraints = false
        inspSummaryLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
        inspSummaryLabel.textColor = NSColor(hex: 0xE2E8F0)
        inspSummaryLabel.maximumNumberOfLines = 2
        inspSummaryLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspSummaryLabel)

        inspTipLabel.translatesAutoresizingMaskIntoConstraints = false
        inspTipLabel.font = NSFont.systemFont(ofSize: 10.0, weight: .medium)
        inspTipLabel.textColor = NSColor(hex: 0xFCD34D)
        inspTipLabel.maximumNumberOfLines = 2
        inspTipLabel.lineBreakMode = .byTruncatingTail
        inspectorBox.addSubview(inspTipLabel)

        NSLayoutConstraint.activate([
            deckHeaderLabel.topAnchor.constraint(equalTo: deckPane.topAnchor, constant: 4),
            deckHeaderLabel.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor, constant: 2),
            deckHeaderLabel.trailingAnchor.constraint(lessThanOrEqualTo: resetBtn.leadingAnchor, constant: -8),

            resetBtn.centerYAnchor.constraint(equalTo: deckHeaderLabel.centerYAnchor),
            resetBtn.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            resetBtn.widthAnchor.constraint(equalToConstant: 78),
            resetBtn.heightAnchor.constraint(equalToConstant: 24),

            inspectorBox.bottomAnchor.constraint(equalTo: deckPane.bottomAnchor),
            inspectorBox.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            inspectorBox.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            inspectorBox.heightAnchor.constraint(equalToConstant: 132),

            scrollView.topAnchor.constraint(equalTo: resetBtn.bottomAnchor, constant: 6),
            scrollView.leadingAnchor.constraint(equalTo: deckPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: deckPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: inspectorBox.topAnchor, constant: -8),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),

            activeSectionTitle.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            activeSectionTitle.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            activeSectionTitle.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),

            deckActiveGrid.topAnchor.constraint(equalTo: activeSectionTitle.bottomAnchor, constant: 5),
            deckActiveGrid.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckActiveGrid.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),
            deckActiveGrid.heightAnchor.constraint(equalToConstant: 198),

            poolSectionTitle.topAnchor.constraint(equalTo: deckActiveGrid.bottomAnchor, constant: 10),
            poolSectionTitle.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 2),
            poolSectionTitle.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),

            deckPoolGrid.topAnchor.constraint(equalTo: poolSectionTitle.bottomAnchor, constant: 5),
            deckPoolGrid.leadingAnchor.constraint(equalTo: docView.leadingAnchor),
            deckPoolGrid.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -6),
            deckPoolGrid.heightAnchor.constraint(equalToConstant: 300),
            deckPoolGrid.bottomAnchor.constraint(equalTo: docView.bottomAnchor, constant: -6),

            inspImageView.leadingAnchor.constraint(equalTo: inspectorBox.leadingAnchor, constant: 10),
            inspImageView.centerYAnchor.constraint(equalTo: inspectorBox.centerYAnchor),
            inspImageView.widthAnchor.constraint(equalToConstant: 64),
            inspImageView.heightAnchor.constraint(equalToConstant: 76),

            inspTitleLabel.topAnchor.constraint(equalTo: inspectorBox.topAnchor, constant: 7),
            inspTitleLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspTitleLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspSpecsLabel.topAnchor.constraint(equalTo: inspTitleLabel.bottomAnchor, constant: 3),
            inspSpecsLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspSpecsLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspSummaryLabel.topAnchor.constraint(equalTo: inspSpecsLabel.bottomAnchor, constant: 3),
            inspSummaryLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspSummaryLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),

            inspTipLabel.topAnchor.constraint(equalTo: inspSummaryLabel.bottomAnchor, constant: 2),
            inspTipLabel.leadingAnchor.constraint(equalTo: inspImageView.trailingAnchor, constant: 10),
            inspTipLabel.trailingAnchor.constraint(equalTo: inspectorBox.trailingAnchor, constant: -10),
            inspTipLabel.bottomAnchor.constraint(lessThanOrEqualTo: inspectorBox.bottomAnchor, constant: -6)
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

        let titleLbl = NSTextField(wrappingLabelWithString: "\(entry.title)  [\(entry.subtitle)]")
        titleLbl.translatesAutoresizingMaskIntoConstraints = false
        titleLbl.font = NSFont.systemFont(ofSize: 12.5, weight: .bold)
        titleLbl.textColor = .white
        card.addSubview(titleLbl)

        let specText = entry.specs.map { "\($0.0): \($0.1)" }.joined(separator: "  ·  ")
        let specLbl = NSTextField(wrappingLabelWithString: specText)
        specLbl.translatesAutoresizingMaskIntoConstraints = false
        specLbl.font = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .semibold)
        specLbl.textColor = NSColor(hex: 0x7DD3FC)
        card.addSubview(specLbl)

        let summaryLbl = NSTextField(wrappingLabelWithString: entry.summary)
        summaryLbl.translatesAutoresizingMaskIntoConstraints = false
        summaryLbl.font = NSFont.systemFont(ofSize: 11.0, weight: .regular)
        summaryLbl.textColor = NSColor(hex: 0xE2E8F0)
        card.addSubview(summaryLbl)

        var lastAnchor = summaryLbl.bottomAnchor
        if let tip = entry.counterTip {
            let tipLbl = NSTextField(wrappingLabelWithString: tip)
            tipLbl.translatesAutoresizingMaskIntoConstraints = false
            tipLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
            tipLbl.textColor = NSColor(hex: 0xFCD34D)
            card.addSubview(tipLbl)
            NSLayoutConstraint.activate([
                tipLbl.topAnchor.constraint(equalTo: summaryLbl.bottomAnchor, constant: 4),
                tipLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
                tipLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10)
            ])
            lastAnchor = tipLbl.bottomAnchor
        }

        NSLayoutConstraint.activate([
            iv.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 8),
            iv.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            iv.widthAnchor.constraint(equalToConstant: 56),
            iv.heightAnchor.constraint(equalToConstant: 64),
            card.bottomAnchor.constraint(greaterThanOrEqualTo: iv.bottomAnchor, constant: 8),

            titleLbl.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            titleLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            titleLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            specLbl.topAnchor.constraint(equalTo: titleLbl.bottomAnchor, constant: 3),
            specLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            specLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            summaryLbl.topAnchor.constraint(equalTo: specLbl.bottomAnchor, constant: 3),
            summaryLbl.leadingAnchor.constraint(equalTo: iv.trailingAnchor, constant: 10),
            summaryLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            card.bottomAnchor.constraint(greaterThanOrEqualTo: lastAnchor, constant: 8)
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
        replaysRecordLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11.0, weight: .bold)
        replaysRecordLabel.textColor = NSColor(hex: 0xFDE68A)
        replaysRecordLabel.maximumNumberOfLines = 2
        replaysRecordLabel.lineBreakMode = .byTruncatingTail
        replaysRecordLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        headerCard.addSubview(replaysRecordLabel)

        refreshReplaysBtn.translatesAutoresizingMaskIntoConstraints = false
        headerCard.addSubview(refreshReplaysBtn)

        replaysStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        replaysStatusLabel.font = NSFont.systemFont(ofSize: 11.0, weight: .medium)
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
            headerCard.heightAnchor.constraint(equalToConstant: 46),

            replaysRecordLabel.leadingAnchor.constraint(equalTo: headerCard.leadingAnchor, constant: 10),
            replaysRecordLabel.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            replaysRecordLabel.trailingAnchor.constraint(equalTo: refreshReplaysBtn.leadingAnchor, constant: -8),

            refreshReplaysBtn.trailingAnchor.constraint(equalTo: headerCard.trailingAnchor, constant: -8),
            refreshReplaysBtn.centerYAnchor.constraint(equalTo: headerCard.centerYAnchor),
            refreshReplaysBtn.widthAnchor.constraint(equalToConstant: 68),
            refreshReplaysBtn.heightAnchor.constraint(equalToConstant: 26),

            replaysStatusLabel.topAnchor.constraint(equalTo: headerCard.bottomAnchor, constant: 6),
            replaysStatusLabel.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor, constant: 2),
            replaysStatusLabel.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor, constant: -2),

            scrollView.topAnchor.constraint(equalTo: replaysStatusLabel.bottomAnchor, constant: 6),
            scrollView.leadingAnchor.constraint(equalTo: replaysPane.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: replaysPane.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: replaysPane.bottomAnchor),

            docView.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor),
            replaysListStack.topAnchor.constraint(equalTo: docView.topAnchor, constant: 2),
            replaysListStack.leadingAnchor.constraint(equalTo: docView.leadingAnchor, constant: 1),
            replaysListStack.trailingAnchor.constraint(equalTo: docView.trailingAnchor, constant: -8),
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
            labelWithString: "👑 \(c0):\(c1) · \(modeDesc) · \(durText)"
        )
        topMeta.translatesAutoresizingMaskIntoConstraints = false
        topMeta.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .bold)
        topMeta.textColor = .white
        topMeta.lineBreakMode = .byTruncatingTail
        topMeta.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        card.addSubview(topMeta)

        let reasonText = "结果：\(summary.winReason) · \(summary.actionCount)次出牌\(timeSuffix)"
        let reasonLbl = NSTextField(wrappingLabelWithString: reasonText)
        reasonLbl.translatesAutoresizingMaskIntoConstraints = false
        reasonLbl.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        reasonLbl.textColor = NSColor(hex: 0xCBD5E1)
        card.addSubview(reasonLbl)

        let d0Names = summary.deck0.map { CardCatalog.card(for: $0).name }.joined(separator: "/")
        let d1Names = summary.deck1.map { CardCatalog.card(for: $0).name }.joined(separator: "/")
        let deckLbl = NSTextField(wrappingLabelWithString: "蓝方：\(d0Names)\n红方：\(d1Names)")
        deckLbl.translatesAutoresizingMaskIntoConstraints = false
        deckLbl.font = NSFont.systemFont(ofSize: 10.0, weight: .regular)
        deckLbl.textColor = NSColor(hex: 0x94A3B8)
        card.addSubview(deckLbl)

        let watchBtn = StyledActionButton(
            title: "▶ 3D 回放",
            bgColor: NSColor(hex: 0x7C3AED),
            borderColor: NSColor(hex: 0xE9D5FF, alpha: 0.45),
            fontSize: 11.0,
            weight: .bold,
            cornerRadius: 7.0
        )
        watchBtn.translatesAutoresizingMaskIntoConstraints = false
        watchBtn.onAction = { [weak self] in
            self?.delegate?.lobbyDidRequestWatchReplay(summary)
        }
        card.addSubview(watchBtn)

        NSLayoutConstraint.activate([
            watchBtn.topAnchor.constraint(equalTo: card.topAnchor, constant: 8),
            watchBtn.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),
            watchBtn.widthAnchor.constraint(equalToConstant: 82),
            watchBtn.heightAnchor.constraint(equalToConstant: 26),

            badge.centerYAnchor.constraint(equalTo: watchBtn.centerYAnchor),
            badge.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            badge.widthAnchor.constraint(equalToConstant: 50),
            badge.heightAnchor.constraint(equalToConstant: 20),

            topMeta.centerYAnchor.constraint(equalTo: watchBtn.centerYAnchor),
            topMeta.leadingAnchor.constraint(equalTo: badge.trailingAnchor, constant: 7),
            topMeta.trailingAnchor.constraint(lessThanOrEqualTo: watchBtn.leadingAnchor, constant: -6),

            reasonLbl.topAnchor.constraint(equalTo: watchBtn.bottomAnchor, constant: 6),
            reasonLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            reasonLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),

            deckLbl.topAnchor.constraint(equalTo: reasonLbl.bottomAnchor, constant: 4),
            deckLbl.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            deckLbl.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),
            deckLbl.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -9)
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

    // MARK: - Dynamic Deck Builder & Strip Refresh

    private func averageCostString() -> String {
        guard !deck.isEmpty else { return "0.0" }
        let total = deck.reduce(0) { $0 + CardCatalog.card(for: $1).cost }
        return String(format: "%.1f", Double(total) / Double(deck.count))
    }

    private func populateFourColumnDeckGrid(
        into container: NSStackView,
        cards: [CardId],
        rows: Int,
        markInspected: Bool,
        onTapCard: @escaping (CardId) -> Void
    ) {
        for v in container.arrangedSubviews {
            container.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        let cols = 4
        for r in 0..<rows {
            let rowStack = NSStackView()
            rowStack.translatesAutoresizingMaskIntoConstraints = false
            rowStack.orientation = .horizontal
            rowStack.distribution = .fillEqually
            rowStack.spacing = 6
            for c in 0..<cols {
                let idx = r * cols + c
                if idx < cards.count {
                    let cid = cards[idx]
                    let card = CardCatalog.card(for: cid)
                    let tile = DeckTileView(
                        card: card,
                        image: assets.cardImage(for: cid),
                        selected: true,
                        inspected: markInspected && (inspectedCard == cid),
                        compact: true
                    )
                    tile.onTap = onTapCard
                    rowStack.addArrangedSubview(tile)
                } else {
                    let placeholder = NSView()
                    placeholder.wantsLayer = true
                    placeholder.layer?.backgroundColor = NSColor(hex: 0x0B1120, alpha: 0.45).cgColor
                    placeholder.layer?.cornerRadius = 9.0
                    placeholder.layer?.borderWidth = 1.0
                    placeholder.layer?.borderColor = NSColor(white: 1.0, alpha: 0.08).cgColor
                    rowStack.addArrangedSubview(placeholder)
                }
            }
            container.addArrangedSubview(rowStack)
            rowStack.widthAnchor.constraint(equalTo: container.widthAnchor).isActive = true
        }
    }

    private func rebuildBattleDeckStrip() {
        battleDeckAvgLabel.stringValue = "\(deck.count)张 · 均费 \(averageCostString())"
        populateFourColumnDeckGrid(
            into: battleDeckGrid,
            cards: deck,
            rows: 2,
            markInspected: false
        ) { [weak self] tappedId in
            guard let self else { return }
            self.inspectedCard = tappedId
            self.updateDeckStates()
            self.switchTab(1)
        }
    }

    private func rebuildActiveDeckPreview() {
        populateFourColumnDeckGrid(
            into: deckActiveGrid,
            cards: deck,
            rows: 2,
            markInspected: true
        ) { [weak self] tappedId in
            self?.handleDeckTileTap(tappedId)
        }
    }

    private func rebuildDeckBuilder() {
        for v in deckPoolGrid.arrangedSubviews {
            deckPoolGrid.removeArrangedSubview(v)
            v.removeFromSuperview()
        }
        deckTileViews.removeAll()

        let allCards = GameConstants.allCardIds
        let cols = 4
        let totalRows = (allCards.count + cols - 1) / cols
        for r in 0..<totalRows {
            let row = NSStackView()
            row.translatesAutoresizingMaskIntoConstraints = false
            row.orientation = .horizontal
            row.distribution = .fillEqually
            row.spacing = 6
            for c in 0..<cols {
                let idx = r * cols + c
                if idx < allCards.count {
                    let cid = allCards[idx]
                    let card = CardCatalog.card(for: cid)
                    let tile = DeckTileView(
                        card: card,
                        image: assets.cardImage(for: cid),
                        selected: deck.contains(cid),
                        inspected: inspectedCard == cid,
                        compact: true
                    )
                    tile.onTap = { [weak self] tappedId in
                        self?.handleDeckTileTap(tappedId)
                    }
                    deckTileViews[cid] = tile
                    row.addArrangedSubview(tile)
                } else {
                    // Transparent spacer keeps last-row cards aligned to exact 1/4 width
                    let spacer = NSView()
                    row.addArrangedSubview(spacer)
                }
            }
            deckPoolGrid.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: deckPoolGrid.widthAnchor).isActive = true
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
        deckHeaderLabel.stringValue = "10 选 8 编组 · 已选 \(deck.count)/8 · 均费 \(avg)"
        tabDeckBtn.setButtonTitle(deck.count == 8 ? "🃏 卡组" : "🃏 卡组(\(deck.count))")

        rebuildActiveDeckPreview()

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
        inspTitleLabel.stringValue = "\(card.name) · \(card.cost)费（\(card.rarity.displayName) · \(card.miniTag)）"
        inspSpecsLabel.stringValue = CardCatalog.specLines(for: card).map { "\($0.0):\($0.1)" }.joined(separator: " · ")
        inspSummaryLabel.stringValue = card.summary
        inspTipLabel.stringValue = card.counterTip
    }

    private func updateInfiniteButton() {
        if infiniteElixirEnabled {
            infiniteToggleBtn.setButtonTitle("∞ 圣水：开")
            infiniteToggleBtn.updatePalette(
                bgColor: NSColor(hex: 0x9333EA),
                borderColor: NSColor(hex: 0xF5D0FE, alpha: 0.7)
            )
        } else {
            infiniteToggleBtn.setButtonTitle("∞ 圣水：关")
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

        let activeBg = NSColor(hex: 0x2563EB)
        let inactiveBg = NSColor(hex: 0x1E293B)
        tabBattleBtn.updatePalette(bgColor: idx == 0 ? activeBg : inactiveBg)
        tabDeckBtn.updatePalette(bgColor: idx == 1 ? activeBg : inactiveBg)
        tabEncyBtn.updatePalette(bgColor: idx == 2 ? activeBg : inactiveBg)
        tabReplaysBtn.updatePalette(bgColor: idx == 3 ? activeBg : inactiveBg)

        if idx == 3 {
            delegate?.lobbyDidRequestRefreshReplays()
        }
    }

    // MARK: - Actions & NSTextFieldDelegate

    private func wireActions() {
        connectButton.target = self
        connectButton.action = #selector(onReconnect)
        sandboxButton.target = self
        sandboxButton.action = #selector(onToggleSandbox)
        replayIntroButton.target = self
        replayIntroButton.action = #selector(onReplayIntro)
        graphicsButton.target = self
        graphicsButton.action = #selector(onOpenGraphics)
        muteButton.target = self
        muteButton.action = #selector(onToggleMute)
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

        refreshReplaysBtn.target = self
        refreshReplaysBtn.action = #selector(onRefreshReplays)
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

    @objc private func onReplayIntro() {
        delegate?.lobbyDidRequestReplayIntro()
    }

    @objc private func onOpenGraphics() {
        delegate?.lobbyDidRequestOpenGraphicsSettings()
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
    @objc private func onOpenDeckTab() { switchTab(1) }
    @objc private func onRefreshReplays() { delegate?.lobbyDidRequestRefreshReplays() }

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
