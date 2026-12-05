# bili-one 缝合报告（merge-report）

主人指令（2026-12-05）：将所有 bili 插件塞入 bili-one 工具箱，去除重复代码，执行代码缝合，前端后端一致；确保路径单一性、工具全面性、实现多样性。素材基准：`E:/Workarea/dsh-bili-one reference material/`（20 仓）。

纪律：原样搬迁（零修改）进 `lib/vendor/<来源仓>/`，README 记导出面与消费方；接线一处记一处；每批 node --check + 冒烟 + 部署宿主 + commit。

## M1 — dsh-bili-watch 媒体/视觉件（2026-12-05，commit 待填）

搬迁（原样，零修改）：
- `lib/vendor/watch/exec.mjs`（22 行）— runExecFileSync/runSpawn，子进程唯一落点，node:child_process 单依赖。
- `lib/vendor/watch/scene-hsv.mjs`（163 行）— rgbToHsv/hsvGridHistogram/hsvFrameDistance/HSV_CHUNK_SEC/hsvSceneTimes，纯函数零依赖。

冒烟：CHECK_OK ×2；HSV_OK（rgbToHsv(255,0,0)=[0,1,1] / 4×4grid hist 384 bins / 同帧 distance mean=0 / chunk=60 / exec typeof function）。

接线候选（未接，避免为接而接）：
- scene-hsv → `bili_debrief` 场景切分（out.scenes，需 media 抽帧配合，M2 定）
- exec → `lib/media.mjs` spawn 落点收敛（现自研 spawn 双份，M2 对照后取优）

## M2 计划 — watch 其余 34 模块覆盖矩阵（grep 对照 bili-one lib 31 文件）

判定维度：bili-one 已有等价物（→对照取优/融合）｜缺且工具面有价值（→原样搬迁+接线）｜场景专属不适用（→记理由跳过）。
产出：本报告追加「覆盖矩阵」表 + 逐批搬迁记录。
