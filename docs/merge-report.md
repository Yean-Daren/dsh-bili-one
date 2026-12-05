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


## M2 覆盖矩阵（2026-12-05）

watch lib 36 模块逐个 grep 对照 bili-one lib 31 文件，三分判定：

- **取优保持（4）**：config.mjs/cred.mjs/media.mjs（DASH+ffmpeg+HEVC 252 行 vs watch media 闭包 269 行同面）/路由持久化（index.js PERSIST_ROUTES vs watch :2985 claimRoute）——bili-one 现版已等价或更贴场景。
- **搬迁原样（5+依赖闭包 2）**：lib/vendor/watch/ 新增 consts.mjs/platform.mjs/locks.mjs/keys.mjs/recycle.mjs（+M1 的 exec.mjs/scene-hsv.mjs 共 7 文件，零修改）。冲突面（文件名清洗/回收站删除/跨进程锁）是 watch 真实生产语义，bili-one 空缺。
- **跳过（~20）**：consts-跨进程常量（单进程）/plugin-paths↔paths 等价/runs↔ledger 等价/frames↔media 抽帧重叠/sheet×3+text×3+model-integrity+asr-coverage+login-check+cost-line+default-out+deps-lock+command-json+params+written-path+tuning+cache-own+cache-path+video-meta=watch CLI/转写场景专属（bili-one 工具箱无 CLI 面）。
- **融合（1）**：doctor.mjs DOCTOR_IDS 七项 probe 注入式设计 → depsSummary() 重建（四 probe+写探测+10min 缓存，asr/model 两项不适用砍掉）；index.js /status 两分支加 deps 字段接回 client.js bo-deps 横条。

冒烟：M2_OK（cleanKey/bvOf/normalizeDeleteMode/volumeRoot/platform）+PROBE 全 true。教训：冒烟前先 grep ^export 真名（deletePath 编造被 SyntaxError 拦截，真名 deletePaths/normalizeDeleteMode）。
