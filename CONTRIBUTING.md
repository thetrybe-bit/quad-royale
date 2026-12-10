# 协作者指南（卡牌设计 & 3D 建模投稿规范）

欢迎一起优化 **Quad Royale** 的卡牌建模与新卡牌创意！为了保证核心战斗逻辑、3D 校园地图和联机服务稳定不被改乱，本仓库采用 **Fork → 分支 → Pull Request（PR）** 协作流，所有改动必须由仓库维护者 `@thetrybe-bit` 审核同意（Approve & Merge）后才能进入 `main`。

---

## 一、权限与可修改目录范围

### ✅ 允许协作者提交修改的区域
PR 自动门禁 (`card-scope-guard`) 只放行以下路径的改动：
- **`tools/model-studio/`**：3D 建模构建脚本与本地预览工具（推荐使用 `tools/model-studio/preview.html` 本地预览效果与关节）
- **`public/models/`**：线上 `.glb` 模型文件（构建脚本直接输出到此处，不保留重复副本）
- **`public/art/cards/`**：卡牌 2D 头像立绘（`.png` / `.jpg`）
- **`public/audio/`**：卡牌或角色专属音效素材
- **`shared/cards.ts`**：现有卡牌的数值平衡、描述文案，或基于已有机制的新卡牌数值定义
- **`card-ideas/`**：新卡牌创意文档、技能草图或数值设计稿
- **`models/README.md`**：模型说明补充

### 🔒 核心机制禁区（禁止直接修改）
以下文件由维护者 `@thetrybe-bit` 锁定管理；如果协作者的 PR 修改了这些路径，GitHub Actions 会直接标红拦截：
- `server/`（20Hz 权威引擎 `gameEngine.ts`、房间联机 `roomManager.ts`、Bot AI）
- `client/`（3D 地图 `campusMap.ts`、渲染器、UI 主控、输入逻辑）
- `shared/constants.ts`、`shared/types.ts`、`index.html`、`tests/`、`.github/`

> **💡 如果你想做一张「带有全新引擎技能机制」的新卡牌怎么办？**
> 1. 先在 GitHub **Issues** 点 **「新卡牌创意提案」** 模板提交你的想法；
> 2. 维护者点头确认后，你负责做好 **`.glb` 3D 模型 + 卡面立绘 + 提案文档** 并提 PR；
> 3. 核心引擎里对应的几行新技能逻辑与类型定义，由维护者在审核后统一补充。

---

## 二、3D `.glb` 模型对接规范

1. **比例与朝向**
   - 场景比例为 **1 单位 = 1 格竞技场地面格子**（参考 `shared/cards.ts` 中的 `radius`）。
   - 地面单位与建筑底部请贴地放置在 **`minY ≈ 0`**，正面朝向 **`+Z`**。
   - **禁止使用负缩放（negative scale）** 做镜像，避免法线反转。
2. **标准 21 个关节节点命名**（导出 `.glb` 时保留节点 `name`，客户端 `modelLoader.ts` 会自动绑定动画）：
   - 通用：`Body`
   - 塔 / 防御建筑 / 无人机云台：`Turret`、`Barrel`
   - 人形兵种：`Head`、`Arm_L`、`Arm_R`、`Leg_L`、`Leg_R`
   - 四足动物（如野狗）：`Head`、`Jaw`、`Leg_FL`、`Leg_FR`、`Leg_BL`、`Leg_BR`、`Tail`
   - 飞行器（四旋翼）：`Rotor_FL`、`Rotor_FR`、`Rotor_BL`、`Rotor_BR`、`Turret`
   - 陷阱：`Spikes`（隐藏态下沉、触发时沿 `+Y` 弹出）
   - 法术投射物：`Ring_A`、`Ring_B`
3. **文件大小**：单个 `.glb` 请控制在几百 KB ～ 5MB 内（不要超过 10MB）。

---

## 三、完整投稿步骤

1. 点击仓库右上角 **Fork**，将仓库克隆到你自己的 GitHub 账号下并 `git clone` 到本地。
2. 新建一个专属开发分支（例如 `git checkout -b art/new-ice-dog`），**不要直接在 `main` 上改**。
3. 在 `tools/model-studio/` 调试并执行构建脚本直接输出 `.glb` 到 `public/models/`，更新卡面/文档后在本地运行验证：
   ```bash
   npm install
   npm run typecheck
   npm test
   ```
4. 推送到你的 Fork 仓库，并在 GitHub 上向 `thetrybe-bit/quad-royale` 的 `main` 分支发起 **Pull Request**。
5. 等待 `build-and-test` 与 `card-scope-guard` 两项自动检查变绿 ✅，经 `@thetrybe-bit` 审核同意后即可合并上线！
