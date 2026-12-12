# Quad Royale — 原生 Windows C++20 3D 客户端

100% 零第三方依赖原生 Windows 桌面客户端，仅基于 **C++20 STL + Windows SDK 系统 API**（无 Electron / WebView2 / 任何外部 C++ 库）。

## 核心技术栈
- **3D 渲染**：Win32 + Direct3D 11 (`d3d11.lib`, `dxgi.lib`, `d3dcompiler.lib`)，运行时编译 HLSL（2048×2048 3×3 PCF 方向光阴影 + 半球/边缘光 + ACES 色调映射 + 4× MSAA + 棋盘格草地/石板路/流动河水/双拱木桥 `0.21~0.38` 高程贴合）。
- **2D UI / 中文排版 / 卡图解码**：Direct2D + DirectWrite + WIC (`d2d1.lib`, `dwrite.lib`, `windowscodecs.lib`, `ole32.lib`) 共享 DXGI SwapChain（`D3D11_CREATE_DEVICE_BGRA_SUPPORT`），硬件加速渲染大厅、卡组、14 实体图鉴、3D 投影血条、皇冠、拖拽幽灵卡与高清 `public/art/cards/*.png`。
- **联机网络**：WinHTTP WebSocket (`winhttp.lib`)，后台收发双线程 + 指数退避自动断线重连，完整兼容 `shared/types.ts` 全部 9 种 `ClientMessage` 与 9 种 `ServerMessage`。
- **音频引擎**：`winmm.lib`（`waveOut` 44.1kHz 纯代码 PCM 合成音效 + 后台异步 `mciSendString` 播放 `public/audio/bgm/*.mp3`，零阻塞、静音切换干净）。
- **3D 资产解析**：自研零依赖 RFC 8259 JSON 解析/序列化器 + binary glTF 2.0 (`.glb`) 加载器，完整支持全部 14 个 `public/models/*.glb` 与全部 21 个标准动画关节，内置精准敌方阵营换色（保护高金属度炮管不被误染）与程序化盒子回退。

## 快速构建（Visual Studio 2022 / 2026）

```powershell
# 在仓库根目录或 native/windows 目录下执行：
powershell -ExecutionPolicy Bypass -File native/windows/build.ps1 -Config Release -SmokeTest
```

构建产物位于 `native/windows/build/QuadRoyale.exe`（不污染仓库根目录）。

## 运行与命令行参数

先启动游戏服务端（`npm run dev` 或 `npm start`，默认端口 `3000`），然后直接双击或运行：

```powershell
# 默认自动向上探测 public/ 资源目录并连接 127.0.0.1:3000
.\native\windows\build\QuadRoyale.exe

# 指定服务器地址与自定义资源目录
.\native\windows\build\QuadRoyale.exe --server 192.168.1.10:3000 --assets "E:\Quad Royale\public"

# 自动化回归自检模式（校验 JSON、木桥高程、14 个 GLB 解析、D3D11/D2D1 渲染并可选截屏）
.\native\windows\build\QuadRoyale.exe --smoke-test --screenshot native/windows/build/smoke_lobby.png
.\native\windows\build\QuadRoyale.exe --smoke-test --battle-view --screenshot native/windows/build/smoke_battle.png
```

## 快捷键
- `1` ~ `4`：快捷选中对应手牌槽位（支持点击落点或直接拖拽出牌）
- `鼠标右键` / `Esc`：取消选牌或退出输入框焦点
- `M`：切换静音
- `滚轮`：滚动浏览图鉴页 14 个实体
