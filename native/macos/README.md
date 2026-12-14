# Quad Royale — 原生 macOS Swift 3D 客户端

100% 零第三方依赖原生 macOS 3D 客户端（标准 **9:16 皇室战争竖屏形态**，默认 `500×880`，最小 `420×700`，并在小屏 MacBook 上按竖屏比例自动适配可见高度），纯基于 Apple 系统框架（`AppKit`、`SceneKit` (Metal)、`QuartzCore`、`AVFoundation`、`Foundation`、`simd`）构建，不使用 `WKWebView`、Electron 或任何外部 SwiftPM 依赖。

## 环境要求

- macOS 13.0 (Ventura) 或更高版本（支持 Apple Silicon 与 Intel）
- Xcode 15+ 或 Swift 5.9+ Command Line Tools
- 运行中的 Quad Royale 权威服务端（仓库根目录 `npm run dev` 或 `npm start`，默认监听 `127.0.0.1:3000`）

## 快速运行与打包

### 1. 直接运行（开发模式）

```bash
cd native/macos
swift run QuadRoyaleMac
```

支持可选命令行启动参数：

```bash
swift run QuadRoyaleMac --server 192.168.1.20:3000 --assets ../../public
```

- `--server <host:port>`：指定 WebSocket/HTTP 服务器地址（默认 `127.0.0.1:3000`，支持 `host:port`、`http://`、`ws://`、`wss://`）。
- `--assets <dir>`：手动指定 `public/` 资产目录。省略时自动依次探测 `Bundle.main.resourceURL/public` 及向上 8 级工作区 `public/` 目录。

### 2. 一键打包独立 `QuadRoyale.app`

```bash
cd native/macos
chmod +x build_app.sh
./build_app.sh
open QuadRoyale.app
```

`build_app.sh` 会自动执行 `swift build -c release`、生成 `QuadRoyale.app/Contents/Info.plist`（含本地局域网 ATS 配置）、将仓库 `public/` 静态资产完整拷贝至 `Contents/Resources/public` 并做本地 ad-hoc 签名。

## 源码架构

| 文件 | 职责 |
|---|---|
| `Package.swift` | SwiftPM 5.9 清单，零第三方依赖（`dependencies: []`），目标平台 `.macOS(.v13)` |
| `Sources/QuadRoyaleMac/AppConfig.swift` | CLI 参数解析、`public/` 资产自动探测（含 `loading-splash.jpg`、`arena-campus.png`、全部 10 张卡图预热与纯系统 `CoreText` 按序探测 `zcool-kuaile.ttf/.otf/.woff2` 字体加载，在 macOS 13 仅存 `.woff2` 压缩容器时自动静默回退 macOS 圆体 `SF Rounded`）、`UserDefaults` 持久化（无限圣水默认关闭、玩家自主画质设置默认 `高` 无损、本地持久战绩 `PlayerRecord`）、卡图/精灵图缓存 |
| `Sources/QuadRoyaleMac/GameModels.swift` | 与 `shared/types.ts`、`shared/constants.ts`、`shared/cards.ts`、`shared/snapshotCodec.ts`、`server/replayStore.ts` 1:1 对齐的全部协议 v2 `Codable` 消息（12 `ClientMessage` 含 `START_BOT.difficulty` 与 3D 回放流 `START_REPLAY`/`REPLAY_CONTROL`/`STOP_REPLAY` + 11 `ServerMessage` 含 `STATE_SNAPSHOT`、`STATE_DELTA`、`REPLAY_STATE`、`ReplaySummary`）、10 张卡牌与 14 实体图鉴数据、`isValidDeployPosition`、`getTerrainHeight` |
| `Sources/QuadRoyaleMac/NetworkClient.swift` | `Foundation` 原生 `URLSessionWebSocketTask`，指数退避断线重连（含重连次数追踪）、20s Ping 保活、`/api/info` 与 `/api/replays` 探测、`@MainActor` 派发 |
| `Sources/QuadRoyaleMac/GLBLoader.swift` | 纯 Swift 自写 binary glTF 2.0 (`.glb`) 解析器（支持索引 `UNSIGNED_BYTE`/`UNSIGNED_SHORT`/`UNSIGNED_INT` 与非索引网格、`matrix` & TRS 节点变换、21 关节绑定、PBR + `KHR_materials_emissive_strength`、`ENEMY_COLOR_SWAPS` 且精准保护 `#334155` 金属炮管、零克隆浅拷贝受击闪白几何缓存、后台非阻塞异步 14-GLB 渐进预热） |
| `Sources/QuadRoyaleMac/CampusSceneBuilder.swift` | 3D 校园场景：浮岛地基、CoreGraphics 棋盘格草地与石板路纹理、流动河水与波纹、精确拱形双木桥（`0.21~0.38` 高程）、围墙/树/长椅/看台/路灯、可热更新的方向光软阴影、1×1 棋盘格部署吸附网格 |
| `Sources/QuadRoyaleMac/EntityRigs.swift` | 6 座防御塔、10 类单位/建筑（含 21 关节实时程序化动画、零克隆 `0.08s` 纯白受击闪白、高程贴合防穿模 + 缺失资产时的 `SCNBox` 程序化回退）、隐形地刺、投射物与可调上限的 3D 粒子/冲击波池 |
| `Sources/QuadRoyaleMac/ArenaSceneView.swift` | Metal `SCNView` 视口、9:16 竖屏 3D 校园镜头精调（边缘贴合无空蓝带、敌方主塔与双底角可部署区清晰避让顶/底栏）、玩家自主画质热切换（阴影分辨率/4× MSAA/清晰度缩放/粒子密度）、蓝/红 180° 相机切换、精确射线-地面相交 `screenToWorld`、1×1 部署网格 + EMP 范围内敌方红圈脉冲高亮 + `<16ms` 乐观落点光环、单位阵亡消散与破塔碎片爆炸、2D 投影血条/CR 1 秒部署倒计时圆盘/`Zzz`/减速与地刺标签/飘字叠层、3D 沙盒轨道视角 |
| `Sources/QuadRoyaleMac/AudioEngine.swift` | `AVFoundation`（`AVAudioEngine` + `AVAudioPlayerNode` 纯代码 PCM 合成开机铜管/铃音旋律、战斗音效与 10..1 倒计时滴答音 + `AVAudioPlayer` 播放 `public/audio/intro/bark.mp3`、`bgm/*.mp3` 平滑淡入与塔炮音效，缺失文件优雅回退，干净静音） |
| `Sources/QuadRoyaleMac/SplashAndReplayViews.swift` | 1:1 复刻 Web 原版两阶段开屏动画 `SplashOverlayView`（零跳过按钮；阶段一纯黑暗角 + 柔和冷白光晕 + 2×2 田字格纯白微渐变「野狗 / 战争」逐字弹性弹出 + 24° 斜向扫光 + 末段渐黑；阶段二闪白切入无多余顶标胶囊的干净 `loading-splash.jpg` + 模糊底衬 + 固定原版文案「正在载入竞技场」与真实 0%→100% 金色光泽进度条 + 原版 `SPLASH_TIPS` 战术贴士）、竖屏紧凑 3D 战报回放控制条 `ReplayControlBarView` 与竖屏可滚动画质设置弹窗 `GraphicsSettingsModalView` |
| `Sources/QuadRoyaleMac/LobbyViews.swift` | 1:1 复刻 Web 原版皇室战争竖屏大厅（顶栏金边头像+`Lv.X`+`校园战术家`+可点在线胶囊+金边奖杯+圆形 `⚙` 设置入口；`arena-campus.png` 竞技场头图横幅含悬浮 `🔊 音乐`/`▷ 重播开机` 与 `一阶竞技场 · 摩登都市校园`；3D 立体金橙高光「⚔️ 开始对战」大按钮与精巧难度条；左右双深色 PvP/好友房卡；`4×2` 出战卡组面板配立体紫水滴费率标；底部悬浮图标在上亮蓝立体胶囊 4 主页签：`对战`/`卡组`/`图鉴`/`战报`） |
| `Sources/QuadRoyaleMac/BattleHUDViews.swift` | 1:1 复刻 Web 原版战斗顶/底 HUD：单一悬浮圆角毛玻璃顶栏（左 3 枚圆形 `🔊`/`∞`/`✕` 按钮、中深底皇冠胶囊 `● 0 : 0 ●`、右 `摩登都市校园` + 快乐体倒计时）；悬浮毛玻璃底栏（3D 光泽紫水球 + 10 格分节圣水条 + 紧凑圆角「下一张」胶囊 + 4 张带左上角立体紫水滴费率标与灌注幕布的手牌）、拖拽幽灵卡、飞皇冠、10..1 大字倒计时、加时金边、红 Wi-Fi 断线指示与响应式弹窗 |
| `Sources/QuadRoyaleMac/MainWindowController.swift` | 9:16 竖屏主窗口（默认 `500×880`、`contentMinSize 420×700`，小屏按比例限高，标题统一为 `野狗战争 · Quad Royale`）、开机异步预热与两阶段仪式编排、真 3D 战报回放流状态机、快捷键（`1-4` 选卡、`Space` 回放暂停、`ESC` 取消/退回放、`M` 静音）、画质热切换与战绩持久化串联、60Hz `@MainActor` 渲染驱动 |
| `Sources/QuadRoyaleMac/main.swift` | 纯 AppKit `NSApplication` 入口与标准 macOS 菜单栏 |

## 快捷键与操作

- **出牌**：支持「点击手牌再点 3D 战场」与「直接从手牌拖拽到 3D 战场」两种交互
- **数字键 `1`–`4`**：快捷选中 / 取消对应手牌槽位
- **空格 `Space`**：3D 战报回放中暂停 / 继续播放
- **右键 / `ESC`**：取消当前选卡、关闭画质弹窗、退出 3D 回放或退出 3D 沙盒预览（开屏仪式不可跳过）
- **`M` 键**：全局静音 / 取消静音
