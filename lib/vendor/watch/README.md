# lib/vendor/watch — 素材原样搬迁区

来源：`E:/Workarea/dsh-bili-one reference material/dsh-bili-watch/lib/`（2026-12-05 M1 缝合首刀）。

纪律：**文件原样搬迁、零修改**（主人 2026-12-05 缝合总令：实现的多样性=保留各仓最优实现）。
本目录内文件的语义、注释、导出面与素材仓完全一致；接线点与消费方记录在 docs/merge-report.md。

| 文件 | 行数 | 导出 | 依赖 | bili-one 消费方 |
| --- | --- | --- | --- | --- |
| exec.mjs | 22 | runExecFileSync/runSpawn | node:child_process | 待接（候选：lib/media.mjs 的 spawn 落点收敛） |
| scene-hsv.mjs | 163 | rgbToHsv/hsvGridHistogram/hsvFrameDistance/HSV_CHUNK_SEC/hsvSceneTimes | 无（纯函数） | 待接（候选：bili_debrief 场景切分 out.scenes） |
