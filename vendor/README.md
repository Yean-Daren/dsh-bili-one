# vendor/

第三方插件源码，原样收录，保证 clone 下来就能用、不依赖任何外部下载。

| 目录 | 来源 | 版本 | 许可 | 用途 |
|---|---|---|---|---|
| `dsh-video-storyboard/` | https://github.com/SAOS-3624/dsh-video-storyboard | 0.4.4 | MIT | 分镜图 / 抽帧 OCR / ASR 字幕（bili-one 的阅读增强能力取自这里） |

## 为什么不写进 package.json 的 dependencies

`dsh-video-storyboard` 是一个**独立的 DSH 插件**（自带 `dsh.plugin.json`），不是可 require 的库。
装进 profile 会让工具列表里多一个 `storyboard` 工具 —— 那是它自己的入口，不该由 bili-one 代装。

它的真正价值是 `src/` 里的实现：`src/asr.js`（faster-whisper 封装）、`src/ocr.js` +
`src/ocr_bridge.py`、`src/sheet.js` / `src/segments.js`（镜头切分与时间轴）。bili-one 需要时
读这里的代码自己实现，或者 `spawn` 它的 `bin/storyboard.mjs` 拿 JSON 输出。

## 原样收录，不做改动

`LICENSE` / `NOTICE` / `CREDITS.md` 均保留，遵循 MIT。
