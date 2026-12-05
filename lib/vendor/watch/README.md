# lib/vendor/watch — 素材原样搬迁区

来源：`E:/Workarea/dsh-bili-one reference material/dsh-bili-watch/lib/`（2026-12-05 M1 缝合首刀）。

纪律：**文件原样搬迁、零修改**（主人 2026-12-05 缝合总令：实现的多样性=保留各仓最优实现）。
本目录内文件的语义、注释、导出面与素材仓一致，偏离仅一处且记录在文末「偏离记录」（recycle.mjs 两行 import 路径因 P20 归位同步）；接线点与消费方记录在 docs/merge-report.md。

| 文件 | 行数 | 导出 | 依赖 | bili-one 消费方 |
| --- | --- | --- | --- | --- |
| consts.mjs | watch | M2 | 84 | 清洗常量+bv 正则+卷根+删除模式枚举（LOCKS/KEYS/RECYCLE 依赖） | bili-one 未做（等价缺位，原样搬迁） |
| platform.mjs（已归位 `lib/platform.mjs`，P20；源仓原样，未改本体） | watch | M2 | 116 | 平台探测/路径工具（locks 依赖闭包） | 原样搬迁 |
| locks.mjs | watch | M2 | 345 | 跨进程文件锁（8 导出，依赖 consts+platform） | 原样搬迁，接线程面待 M3 |
| keys.mjs | watch | M2 | 204 | 智能文件名清洗/去重键（7 导出，依赖 consts） | 原样搬迁 |
| recycle.mjs | watch | M2 | 245 | 回收站式删除（11 导出 DELETE_MODES，依赖 exec+platform） | 原样搬迁，删除路径接线待 M3 |
| exec.mjs（已归位 `lib/exec.mjs`，P20；源仓原样，未改本体） | 22 | runExecFileSync/runSpawn | node:child_process | 已接：watch/mcp/notify/up/index.js venv（P20） |
| scene-hsv.mjs | 163 | rgbToHsv/hsvGridHistogram/hsvFrameDistance/HSV_CHUNK_SEC/hsvSceneTimes | 无（纯函数） | 待接（候选：bili_debrief 场景切分 out.scenes） |

> P20 归位说明：exec.mjs / platform.mjs 已归位 lib/ 顶层（本体零修改）；consts / keys / locks / scene-hsv 四文件与素材仓一致（md5 已核）。

### 偏离记录
- `recycle.mjs` — `:18/:19` import 路径由 `./exec.mjs` `./platform.mjs` 改为 `../../exec.mjs` `../../platform.mjs`（P20 归位同步），其余未动。
