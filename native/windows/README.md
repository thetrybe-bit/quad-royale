# 野狗战争 · Quad Royale — 原生 Windows C++20 3D 客户端

100% 零第三方依赖原生 Windows 桌面客户端，仅基于 **C++20 STL + Windows SDK 系统 API**（无 Electron / WebView2 / 任何外部 C++ 库），与 Web / macOS 三端保持品牌、开屏仪式、3D 战报回放与 4 主页签交互严格一致。

## 核心技术栈
- **1:1 复刻 Web 原版两阶段开屏动画（零跳过）+ 后台异步真预热**：窗口瞬开即进入阶段一 Supercell 风 2×2 田字格纯白大字 `野 狗 / 战 争`（纯黑暗角 + 柔和冷白径向光晕 + 逐字弹性弹出 + 24° 斜向白色扫光 + 末段渐黑 + 同步校园铃音铜管旋律）与阶段二闪白切入干净全屏 `public/art/loading-splash.jpg` + `public/audio/intro/bark.mp3` + 原版文案 `正在载入竞技场` 金色高光进度条与原版战术小贴士，支持在大厅竞技场海报右上角随时点「▷ 重播开机」完整重播。
- **3D 渲染与真 3D 战报回放**：Win32 + Direct3D 11 (`d3d11.lib`, `dxgi.lib`, `d3dcompiler.lib`)，运行时编译 HLSL，能量守恒 PBR (`1/π` 漫反射 + ACES 色调映射 + 2048² 方向阴影 + 竖屏动态远距雾化，还原高饱和校园草地/红蓝塔/木桥/石板路)、全管线 **`DrawIndexedInstanced` GPU 实例化合批**、后台异步 GLB 加载、玩家可控画质（`极致`/`高`/`中`/`低`/`自定义`）、接触阴影 AO、微法线地表细节、零开销受击闪白、单位阵亡爆散退场、1×1 部署格线与 EMP 范围目标高亮；完整支持服务端流式 3D 回放（`START_REPLAY` / `REPLAY_CONTROL` / `STOP_REPLAY` / `REPLAY_STATE`，底栏播放/暂停、`1×/2×/4×` 倍速、进度条、蓝/红视角翻转与快捷键 `Space`/`1`/`2`/`4`/`V`/`Esc`）。
- **1:1 Web 皇室战争美学 UI + 离线 `ZCOOL KuaiLe` 字体**：Direct2D + DirectWrite 3 (`dwrite_3.h` 零依赖原生解压 `public/fonts/zcool-kuaile.woff2` 并与系统字体集合并回退) + WIC (`d2d1.lib`, `dwrite.lib`, `windowscodecs.lib`, `ole32.lib`) 共享 DXGI SwapChain（100% 原生 DPI 锐利渲染），标准 **9:16 皇室战争竖屏布局**（默认 `500 × 880`，自动适配小屏并限定最小 `420 × 700`）。大厅 1:1 还原深蓝网格背景、金框头像 `Lv.X`、`🏆 奖杯` + `⚙` 设置弹窗（统一收纳画质、服务器地址重连与人机无限圣水开关）、`public/art/arena-campus.png` 竞技场海报、3D 高光金橙「开始对战」主按钮 + 精简三档难度条、并排「联机快速匹配 / 好友房间」双卡片、`4×2` 出战卡组紫水滴费标与底部图标在上 4 页签导航栏；战斗 HUD 1:1 还原顶栏悬浮磨砂胶囊（圆形静音/`∞`/退出、`● 0 : 0 ●` 皇冠胶囊、竞技场名与 `ZCOOL KuaiLe` 倒计时）、底栏立体紫水滴圣水球 + 10 格光效条 + 「下一张」胶囊 + 4 张倾倒幕布手牌，以及高光红蓝防御塔血条与 `Zzz` 沉睡标。
- **联机网络与协议 v2**：WinHTTP WebSocket + HTTP (`winhttp.lib`)，完整支持 `STATE_SNAPSHOT` 静态字段水合、`STATE_DELTA` 增量同步、单次事件 VFX 衰减、`resumeToken` 断线重连、3D 流式回放协议、人机三档难度（`easy`/`normal`/`hard`）与 `/api/replays` 战报拉取。
- **音频引擎**：Windows 原生 **Media Foundation** (`mfplat.lib`, `mfreadwrite.lib`, `mfuuid.lib`) + `winmm.lib` 44.1kHz 立体声软件混音器，解码 `public/audio/intro/bark.mp3`、`public/audio/bgm/*.mp3` 与 `public/audio/sfx/towers/*.mp3` 并保留纯 PCM 合成回退（含开屏铃音铜管旋律与 BGM 平滑淡入淡出）。
- **配置持久化**：纯 Win32 读写 `%APPDATA%\QuadRoyale\settings.json`，自动持久化服务器地址、8 张卡组、人机难度、静音、画质设置与本地胜负/奖杯战绩。

## 快速构建与绿色便携打包（Visual Studio 2022 / 2026）

```powershell
# 编译 Release 并运行全量自动化自检
powershell -ExecutionPolicy Bypass -File native/windows/build.ps1 -Config Release -SmokeTest

# 输出单目录绿色便携包（native/windows/build/QuadRoyale-Portable/）
powershell -ExecutionPolicy Bypass -File native/windows/build.ps1 -Config Release -SmokeTest -Package
```

## 运行与命令行参数

```powershell
# 默认自动探测 public/ 并加载 %APPDATA%\QuadRoyale\settings.json
.\native\windows\build\QuadRoyale.exe

# 指定服务器地址与资源目录
.\native\windows\build\QuadRoyale.exe --server 192.168.1.10:3000 --assets "E:\Quad Royale\public"

# 自动化回归自检与实拍截屏（开屏两阶段 / 大厅 / 战斗 / 3D 回放）
.\native\windows\build\QuadRoyale.exe --smoke-test --splash-stage logo --screenshot native/windows/build/smoke_splash_logo.png
.\native\windows\build\QuadRoyale.exe --smoke-test --splash-stage loading --screenshot native/windows/build/smoke_splash_loading.png
.\native\windows\build\QuadRoyale.exe --smoke-test --screenshot native/windows/build/smoke_lobby.png
.\native\windows\build\QuadRoyale.exe --smoke-test --battle-view --screenshot native/windows/build/smoke_battle.png
.\native\windows\build\QuadRoyale.exe --smoke-test --replay-view --screenshot native/windows/build/smoke_replay.png
```
