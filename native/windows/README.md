# Quad Royale — 原生 Windows C++20 3D 客户端

100% 零第三方依赖原生 Windows 桌面客户端，仅基于 **C++20 STL + Windows SDK 系统 API**（无 Electron / WebView2 / 任何外部 C++ 库）。

## 核心技术栈
- **3D 渲染**：Win32 + Direct3D 11 (`d3d11.lib`, `dxgi.lib`, `d3dcompiler.lib`)，运行时编译 HLSL，全管线 **`DrawIndexedInstanced` GPU 实例化合批**、玩家可控画质（`极致`/`高`/`中`/`低`/`自定义`，阴影 `2048²/1024²/关`、渲染比例 `100%/85%/70%`、MSAA `4×/关`、粒子密度）、接触阴影 AO、微法线地表细节、零开销受击闪白、单位阵亡爆散退场、1×1 部署格线与 EMP 范围目标高亮。
- **2D UI / 中文排版 / 卡图解码**：Direct2D + DirectWrite + WIC (`d2d1.lib`, `dwrite.lib`, `windowscodecs.lib`, `ole32.lib`) 共享 DXGI SwapChain（100% 原生 DPI 锐利渲染），含大厅战绩、画质设置弹窗、卡组编组（10选8）、14 实体图鉴、`GET /api/replays` 战报浏览，以及皇室战争级 HUD（手牌圣水灌注幕布与满费微弹、1 秒圆形部署时钟、最后 10 秒中心跳动倒计时、加时金框、破塔大皇冠飞入比分栏、断线红 Wi-Fi 闪烁图标）。
- **联机网络与协议 v2**：WinHTTP WebSocket + HTTP (`winhttp.lib`)，完整支持 `STATE_SNAPSHOT` 静态字段水合、`STATE_DELTA` 增量同步、单次事件 VFX 衰减、`resumeToken` 断线重连、人机三档难度（`easy`/`normal`/`hard`）与 `/api/replays` 战报拉取。
- **音频引擎**：Windows 原生 **Media Foundation** (`mfplat.lib`, `mfreadwrite.lib`, `mfuuid.lib`) + `winmm.lib` 44.1kHz 立体声软件混音器，解码 `public/audio/bgm/*.mp3` 与 `public/audio/sfx/towers/*.mp3` 并保留纯 PCM 合成回退，实现 BGM 平滑淡入淡出（大厅/战斗/加时）、真实塔炮采样与按战场左右坐标立体声像定位。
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

# 自动化回归自检与实拍截屏
.\native\windows\build\QuadRoyale.exe --smoke-test --screenshot native/windows/build/smoke_lobby.png
.\native\windows\build\QuadRoyale.exe --smoke-test --battle-view --screenshot native/windows/build/smoke_battle.png
```
