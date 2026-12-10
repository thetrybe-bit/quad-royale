# 开机配音素材目录（`public/audio/intro/`）

默认情况下，游戏内置 **纯 WebAudio 原创校园铃声与号角合成音**（配合本地狗叫音效 `bark.mp3`），开箱即用且无第三方商业版权风险。

如果你希望替换成自己制作的原创或 CC0 开源音效，可以通过上一级的 [`../manifest.json`](../manifest.json) 配置：

## 方式一：单条完整开屏音频
- 将原创或 CC0 音频放进本目录（例如 `/audio/intro/custom_splash.mp3`），并在 `manifest.json` 的 `intro.splashSrc` 中填入该路径即可。
- 系统会按原速原调播放，并根据音频实际时长自动匹配开屏画面停留时间。

## 方式二：分段配置（开屏号角 + 狗叫尾音）
- `intro.jingle.src`：开屏前奏音频路径（留空 `""` 时使用内置 WebAudio 原创校园号角）。
- `intro.bark.src`：结尾狗叫音效路径（默认 `/audio/intro/bark.mp3`，若留空则回退内置 WebAudio 合成狗叫）。

## 可调参数（`manifest.json`）

- `pitchSemitones`：实时变调（半音），负数降调，正数升调，`0` 为原调。
- `delayMs`：狗叫相对开屏前奏的延迟毫秒数（默认 `2150`）。
- `volume`：单条音量倍率（如 `1.0`、`1.2`）。
- `trimStart` / `trimEnd`：裁切开头或结尾的秒数（`trimEnd: null` 表示播到结尾）。

修改完成后，回到游戏大厅点击 **「重播开机」** 即可即时试听，无需重新构建。
