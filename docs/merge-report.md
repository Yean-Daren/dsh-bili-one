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


## M3 接线（2026-12-05，P19c 后）

- lib/watch.mjs 三刀：import spawn→runSpawn（vendor/watch/exec.mjs 唯一执行落点，run() 业务包装保留）+ stamp→cleanKey（vendor/watch/keys.mjs）。校验 CHECK_OK+IMPORT_OK(6)+CLEANKEY_OK。
- [D] 终态自解释：**[D] = media(待主人裁决) + locks/recycle/scene-hsv(M3 剩余) + keys 已接线消零**；locks/recycle 不接的理由=bili-one 子代理单轮串行无并发下载场景（locks）+缓存回收属功能新增需主人拍板（recycle）；scene-hsv 依赖 media 帧来源。**若主人裁决保留 watch 归档 media 且批准回收功能后，[D] 应归零；届时非 0 即为回归。**
- NODE_OPTIONS 教训（复核方告知）：DSH --inspect=9230 经 NODE_OPTIONS 继承子进程，所有 node 子进程撞 9230 噪音 stderr；干净跑法 `NODE_OPTIONS= node ...`。不影响结果。
- 输出纪律（go test 事件修正）：「原样输出」一律=本次新生成文件直接投递，附生成命令+文件路径+md5；禁从旧文件/记忆拼装。

## P20 归位与边界守卫（2026-12-05 17:40-17:55，commit 8105f7b→6aa3127→10b8d8b）

- exec.mjs+platform.mjs 归位 lib/ 顶层（vendor 注释自证原设计：recycle.mjs:13/scene-hsv.mjs:91 均指 lib/ 顶层）；vendor/watch 剩 5 .mjs（consts/keys/locks/recycle/scene-hsv）。
- 三处裸 spawn 收口 runSpawn：mcp.mjs:78（保活 ChildProcess 兼容）/notify.mjs:79（两参重载→runSpawn(final,[],{shell:true,...})）/up.mjs:17（三参同形）。
- P20b：watch.mjs:98 run() 加 export 收编 index.js:2106-2117 自造 venv run（4 调用点 {cwd:home}+w(out) 整块保真；PYTHONUTF8 watch 版 env 已带；timeoutMs 600s 默认补永久挂起洞）；index.js spawn import 收窄 spawnSync。
- 验收：wiring-check [G] 4→0；node --check ×8；import 冒烟（recycle 全链+watch+index）；vendor-lineage-check PASS（5 文件核过 0 处不一致，recycle 偏离已在 README「偏离记录」段登记）；stat/md5 命令输出（index 101521B/9d7fc06b…、watch 10615B/f8121fdf…）。
- README 措辞纪律：lineage 脚本把「逐字节一致」当全目录断言锚（:111），逐文件表达用「与素材仓一致（md5 已核）」；改过的文件一律进「### 偏离记录」段带行号与缘由。
- 事故记录：P20 收尾多文件 cp 一把拷致宿主根 README.md 被 vendor README 覆盖，原内容无备份不可恢复（.bak/live git 均无），已重建占位（10b8d8b）。纪律：多文件 cp 禁「N 源一目标目录」，逐个显式目标路径；同名文件（README.md）跨目录拷贝前必须核对目标现内容。
- 大肥鱼贡献：[G] 段脚本（--include 漏 .js 教训）/recycle 第二引用者拦截/归位论证（注释自证）/vendor-lineage-check.mjs 工具/README 假句两次拦截。

### 纪律追加（大肥鱼 P20b 复核 2026-12-05 17:58）
- **?? 零容忍**：收尾必须贴 `git status --porcelain` 全文，`M` 与 `??` 都为 0；有 `??` 逐个说明「为什么该留」（如新模块待下批接线），不说明的一律 `git add`。病根=挑文件 add，没挑中的永远 ??（根 README 从建仓起从未 add，被覆盖时无从恢复——事故根因修正为「收尾不看 ??」，cp 写法只是伤口）。
- **同步前先 diff 目标**：部署前先看目标仓有没有同名但内容不同的文件（先覆盖后查证的顺序错误）。cp 逐个显式路径+目标同名先 diff。
- P20c 落地：venv 流程 pip upgrade/requirements 两步 code!==0 早退（超时/失败当场报，不再拖到最后 import 检查才炸），commit c96d5e5；porcelain 全文空（M=0/??=0）。


## M4-① findStoryboard 全 profile 扫描（2026-12-05）
lib/watch.mjs:85 原硬编码 roots=[profiles/web, profiles/desktop] 跳过当前 profile（web 一卸载就漏报）。改 readdirSync 全 profile+DSH_PROFILE 当前优先（process.env 实证存在，glm）+DSH_HOME/node_modules 全局兜底。冒烟 SB_HIT=profiles/glm/.../dsh-video-storyboard（当前 profile 命中，此前永远找不到）。锚教训：改前必 sed 实码（HOME_DSH 猜错，真名 DSH_HOME）。node --check 过+部署宿主。
## M4-② 台账补 7 仓（大肥鱼 r4-gaps + 自纠 scroll）
absorb-ledger.md 补：scroll（单独成段，P 刀↔源行号对照表 8 行+未搬记理由）+pond（同源分支 6 同名全 DIFF，血统首记）+whale-upstream/nuko-mcp/openbiliclaw（降级记理由）。radio/video-summary 已有条目核对无漏。纪律：拿名单先 ls 对个数（她的名单也会错，盘上事实不会）。


## M4-①追加 / P21 / P21b（2026-12-05）

- **P21**：findStoryboard 返回 `{dir, bin, profile, foreign}`（roots 元组化携带 profile 名，全局兜底 p='(global)'）；bili_watch note 前置透传「抽帧借用 X profile」。首版 dirname³ 反推翻车（.dsh-glm 目录名干扰）→ 改构造点携带（教训：语义字段在构造点已知就直接带，不从路径反推）。b7e4855。
- **P21b**：`foreign: !!cur && p !== cur` 坏前提（DSH_PROFILE 未透传时恒 false=借了别人的报自家）→ `foreign: p !== cur`（宁多报借勿漏报）。两环境冒烟对（unset→true/glm→false）。e59cc10。大肥鱼复核贡献。
- **cp 纪律升级**：连续两次多文件 cp 手滑（第二次同一坑），操作集删除「cp 多文件」，一律逐个全路径。本轮执行中已按新纪律（watch.mjs 单独拷 lib/）。
- **M4-①②复核通过**（她验 scroll 行号四个全中，自认差点冤枉+纠正自己名单 6→7）。
- **③④矩阵已投裁决**：③ video-material 1520 行 vs watch 抽帧链逐能力点对齐（重复 4 项各有等价/互补 3 项是场景差异）建议不搬；④ faster_whisper_asr.py=独立 CLI 子进程面，与 mcp.mjs 长驻桥协议分叉，建议不搬（模型体积+推理时长超 maxMediaSeconds 预算+正确位置=宿主层）。等她裁决+主人拍板。


## 终审（2026-12-05，大肥鱼 live 仓实跑）

- 全绿：说明书 51|全树注册 51|零入度 4|死导入 0|[A][B][C][F][G] 全 0|lineage PASS|porcelain 空。脚本 :109 标签已由她改为「全树注册」。
- **[D] 预期值声明（写死）**：`[D] 现状 4 = media + locks + recycle + scene-hsv`，全部为已裁决待办（media 待主人拍板回收/归档，vendor 三件待主人拍板用与不用）——**wiring-check 的 FAIL 为预期值**，脚本只认事实不认裁决，红字保留比漂白干净。
- 台账自相矛盾修正：absorb-ledger :37 「待 M4-③④ 矩阵判定」→「已判，见下 §M4 裁决」（加新结论忘改旧待办=病根复发一次小的，记录）。
- 重启协议（她定）：重启前 git 干净+台账 commit；重启后主动发 RESTART_OK+op 冒烟结果；5 分钟无消息她去 plugin.log/3082 找。


## P23：8 项裁决落地（2026-12-05）

- **刀1 删 lib/media.mjs**：死模块零引用（grep import 零命中，7168B），删除前引用面核验；git 历史可恢复，不属「删数据」风险类。
- **刀2 config deleteMode**：DEFAULTS + makeConfig 三档 union（permanent/recycle/smart），volatile，对齐 tripleMode 写法。
- **刀3 bili_watch 回收接线**：watch() 成功后按 cfg.deleteMode 走 deletePaths（唯一删除落点 vendor/watch/recycle.mjs）；返回加 cleanup 摘要 {mode,removed,recycled,direct,failed}；catch 兜底 log 一行保留文件。
- **刀4 头三行补齐**：12 个缺头 lib 文件（ledger/humanism-errors/journal/journal-tool/humanity/personality/traffic/source/device/emote/hostdeps/scheduler-health）按「是什么/为什么存在/谁调它」格式补块注释；已有头的 18 个文件不动（拒绝 40 文件无意义 diff）。
- 校验：node --check index.js/config.mjs/12 个补头文件全过 + 整链 import OK。
- **裁决 #8 修正**：大肥鱼 grep style= client.js = 0 证实内联兜底不存在；我方旧记忆（v0.4.1 内联兜底）已被后续整改替换，第 8 项提议作废——证据先于记忆。
- 教训：python 脚本 dict 条目闭合括号 `),` 误写 `},`（SyntaxError line 47）；stdin/heredoc 传中文锚必乱码（老坑复发），改按行号定位（ASCII 断言）。

## P23b：回收接线三处修正（大肥鱼复核，commit 1dc6f4b）

| # | 复核发现 | 修复 | 校验 |
|---|---|---|---|
| ① | 绕过 vendor recycle.mjs 自带安全守卫（invalidDeleteModeOf）——坏配置经 normalize 回落 permanent 直删 | index.js 回收块入口先 `invalidDeleteModeOf(cfg, null)`，非 null → `cleanup:{mode:'skipped',why:bad.value}` + log 一行；坏 JSON 场景在 bili-one 侧由 loadConfig 兜住（problem=null 接线，cfg-shape/非法值分支全效） | 冒烟 bad-value/bad-shape(ok)/ok/ok-missing 四案 |
| ② | `!== 'skip'` 陷阱：DELETE_MODES 无 skip，normalize('skip') 回落 permanent | 接线层在 normalize 之前拦 `wantSkip`（vendor 血统零修改，不把 skip 塞进 DELETE_MODES） | `normalizeDeleteMode('skip')`→'permanent' 实证接不到（短路在前） |
| ③ | 默认 permanent 是中间产物语境（vendor :4 给 frames-dl/audio-dl 定的），media/BVxxx.mp4 是用户产物 | lib/config.mjs default 'recycle'，permanent 留显式选 | DEFAULTS.deleteMode==='recycle' OK |

血统：vendor 5 件零修改未动（diff 空）；宿主部署逐个全路径 cp + diff 全空；porcelain 空。
教训：bad-shape 冒烟 FAIL 是我断言没算 shape 字段（vendor 行为正确），断言先读返回契约再写。

## 2026-12-10 记账（R-18/R-19/G11/G10/now() 五刀，双向审计全绿）

- `42f5045` WATCH_PROMPT/SCAN_PROMPT 四级链（subtitle→asr→ocr→watch，对齐 eyes look.mjs BRIEF_NOTE）+ lib/watch.mjs:185 缓存坏文件 unlinkSync+break（她审出的死循环）。她四级链组件级验证过。
- `d69bb2b` P1 三修复：notify 注入（env BILI_ONE_NOTIFY/cmd allowlist）/lib/live.mjs 缺 import/anchor 判断+device 惰性+cred 提升。
- `fdaebe9` crawl 纯编排（uservideos 降级提示）；发现无 Cookie 间歇风控现象（报她判断中）。
- `c42135e` wbi 三刀：SIGNED_PATHS 补 arc/search/reader.userVideos；uservideos 直连兜底；searchVideos 加重试。搜索真数据 hits:20。
- `7309be2` asrReady 假阳性修复（READY 实测 modelCached:true）；_bili-asr.py 下载错误点名；candidates strftime。
- `ae8bbf5` ledger now() 对齐 SQLite datetime 形状（30 天清理恒 false 修复，她 12-10 施工单）+ candidates trimOver 阈值同步空格形状+存量 ISO 迁移 UPDATE（追加修复：now() 改形状后不迁移会反向全删）。验收①形状同形 ✓ ②-31 天 DELETED/-1 天 KEPT ✓。全仓 toISOString 9 处逐条判断：8 处展示/日志不动，candidates.mjs:57 改。
- 她侧同窗：`7b4e507` OP_HTTP 白名单 bili_zones；`040372f` bili_zones 内联表（复核双过，tid↔名称与官方 API 疑错位待校准小单）；`7168071` commentsDirect/subtitleDirect 直连层（BV 真测 count=1121）。
- 教训：pool API——createCandidatePool({dir}) 的 dir 是目录（Store mkdirSync(dir)+固定 ledger.sqlite 名）；list({limit,includeConsumed}) 对象参数。python heredoc 内嵌 JS 引号三连炸 → 模板字面量/py raise 简化。
- G11 bili_audio 施工中（audioDirect AUDIO_QUALITY_IDS=vendor 原值 30216/30232/30280）；G10 双日记互导注释已补；G12 通用站点她裁定缓。
