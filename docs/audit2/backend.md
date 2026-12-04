# dsh-bili-one 后端逐模块审计（audit2）

- 审计对象：`E:/Workarea/projects/dsh-bili-one/index.js`（实测 2100 行）+ `lib/*.mjs`（28 件）
- 对照底模：watch（`ref-repos/dsh-bili-watch/lib/`）、eyes（`ref-repos/dsh-bili-eyes/src/`）、whale（`ref-repos/dsh-bili-whale/lib|tools/`）、scroll（`ref-repos/dsh-bili-scroll/index.js`）
- 行号全部经 grep/实读核验（2026-12-04，插件当前版本 v0.4.3，今日刚提交的修复以实读为准）
- 任务书给的锚点纠错：①「watch bili-api.mjs :161-244 有 cacheKey/rawGet 缓存层」为幻觉锚——watch 该文件 grep `cache` 零命中；真实缓存层在 **bili-one 自己的 wbi.mjs:86-218**。②「bili-one 无 /cover 端点」已过时——v0.4.3 今日已补。③ history 5 字段砍损已修复。下文按实况记录。

格式：`[标签] bili-one <文件:行> vs <底模> <文件:行> — 差异 — 修复建议`

---

## 1. history 链路

**[已修复·记录] bili-one lib/history.mjs:103-118 + index.js:1805-1828 vs scroll index.js:3109-3127** — 任务实锤的「5 字段砍损」已在 v0.4.3 修复：historyList 现映射 9 字段（title/url/bvid/part/author/watched_at/duration_text/pic/badge），路由透传 ps(1-30)/max/viewAt/direction 游标，index.js:1803 注释自证。修复质量与 scroll watched 路由对齐。Z。

**[缺失] bili-one lib/history.mjs:75 vs 官方 API / eyes history** — `history_type: 0` 写死，未暴露按类型筛选（archive/直播/收藏单等官方参数）— 建议 `historyList` 增 `type` 参数并在路由透传 query.type。

**[缺失] bili-one lib/history.mjs:103-118 vs 底模字段集** — 映射表无 `progress`（观看进度秒数，官方 API 返回）与 `progress_text`；底模 watched/eyes history 均保留进度类字段 — 补两字段即可，零风险。

**[偏差·可接受] bili-one index.js:1819-1828 vs scroll index.js:3109-3127** — scroll watched 是本地 seen.md 表（limit/offset + picked/tier/state 筛选 + total 计数 + why/note 附注）；bili-one 是 B 站 API 直连 + cursor 游标（无 total，官方 cursor API 无总数）。形态差异属数据源不同，非砍损；如需 total 语义只能本地计数缓存，建议不做、在响应里注明 cursor 分页语义即可。

**[偏差·低] bili-one lib/history.mjs:82-86 vs watch bili-api.mjs:96-134** — 兼容层透传 `max_ai_id/cloud_update_tm`（API 实测忽略，:82-86 已注释说明）。无害的自创兼容层，保留可，勿再扩散同类参数。

## 2. HTTP 网络层

**[对齐·良好] bili-one lib/net.mjs:77-109 vs watch lib/bili-api.mjs:96-134** — jget 逐语义同款：AbortSignal.timeout（:82 有）、网络层抖动重试 1 次（:80-88）、412/-352 中文翻译（:92-105）、伪业务码（200+HTML :97-99、-999 非 JSON :109）。无劣化。

**[缺失] bili-one lib/net.mjs（全文无节流）vs whale tools/lib/bili-api.mjs:91/160-161** — whale 每次请求强制 `await throttle()` ≥300ms（注释：「贴脸连打正是被限流的典型特征 ✗」）；bili-one net.mjs 只有抖动重试、无全局请求间隔 — 建议 createApi（wbi.mjs:86）层加 lastRequestAt 300ms 间隔门，成本一行。

**[劣化] bili-one lib/net.mjs:32-50 vs eyes src/net.js:13-69** — friendlyNetError 只查单层 `e.cause.code`、4 类原因；eyes `chainOf` 遍历 cause + `AggregateError.errors` 链（:13）、`hostOf` 提取主机（:25）、`explain` 给 [原因,建议] 二元组（:36）、代理/VPN 提示（:10）— 建议搬 eyes 的链式归因进 friendlyNetError， diagnosing fetch 失败时能省一轮人工排查。

**[记录·三方皆无] 并发去重（inflight Map）** — bili-one wbi.mjs / watch bili-api.mjs / eyes bili-api.js 三方 grep 均无命中。不算缺失；若未来并发场景出现再补。

**[记录·缓存层归属] bili-one lib/wbi.mjs:86/145-153/159/173-175/210-218/276-277** — nav 缓存（NAV_TTL）、风控降级缓存（banLeft>0 时回缓存）、LRU 清理+写盘都在 wbi.mjs，不输 watch 语义；任务书要求确认的「缓存层有无」结论为**有**。

## 3. 凭据层

**[对齐·良好] bili-one lib/cred.mjs:20-91 vs watch lib/cred.mjs:25-51** — CRED_REQUIRED 四字段、readCred 四分支（enoent/unreadable/bad-json/incomplete+missing 列表）、pickLoginCookies/buildCookie 同构。0600 落盘：login.mjs:112 `writeFileSync(..., {mode: 0o600})` + :115 chmodSync 兜底（Windows catch），state.mjs:94 atomicWriteJson 默认 0600 + tmp/rename——与 watch cred.mjs:91-95 writeJsonAtomic(0600) 等级一致。无劣化。

**[偏差·低] bili-one（无）vs watch lib/cred.mjs:84 adoptLegacyCred + :38 credPaths** — watch 做 shared/legacy 双位置凭证迁移；bili-one 无迁移逻辑，但其凭证体系是 index.js:159-169 多账号 `credentials/<名>.json` 自管（activeCredFile），watch 的跨目录迁移场景在此不存在。判偏差而非缺失；若未来引入共享凭证目录再补 adopt 逻辑。

**[缺失·低] bili-one（无）vs eyes src/credential.js:30 writeCookiesTxt** — eyes 导出 Netscape cookies.txt 供 yt-dlp 登录态下载；bili-one debrief/watch 抽帧链路若走 yt-dlp 带登录（AI 字幕/高画质）会缺登录态。确认 debrief 是否传 cookie 给 yt-dlp，需要则补 cookies.txt 导出。

**[偏差·低] bili-one lib/cred.mjs:23 CRED_COOKIE_MAP（5 键）vs eyes credential.js:10 KEEP（7 键）** — eyes 多收 `DedeUserID__ckMd5`/`sid`。影响面小（主四键已齐）；扫码登录函数顺手多存两键即可。

## 4. 封面代理

**[已补·良好] bili-one index.js:1776-1800 + :1945-1952 vs scroll index.js:2582-2602 + :3129-3135** — coverFor 照搬 scroll 逐字实现（BV 正则 → view API 取 pic → fetch Buffer → content-type 默认 image/jpeg），路由 `GET /cover` 返回 `cache-control: max-age=86400`（:1952）与 scroll :3135 一致。v0.4.3 已闭环，无残留缺口。

## 5. 上传 / 直播 / 弹幕统计

**[对齐·良好] bili-one lib/up.mjs:13-143 vs 底模 dsh-bilibili-upload args.mjs/upload.mjs**（底模不在四清单内，任务书补充参考）— runBiliup（spawn shell:false + timeout kill :26）、normalizePublishAt 三死线（10 位/未来/≥4h :33-47）、normalizeTags 去重（:50-63）、parseUploadResult 正则（:108-116）、uploadCheck（:119-127）均按底模语义搬运且加 dryRun 默认闸；index.js:1473-1475 force+dryRun 双闸成立。

**[对齐·良好] bili-one lib/live.mjs:85-152 vs whale（gate 闸模式 tools/commands/dynamic.mjs:113/198、comment-del.mjs:18-21）** — sendLiveDm 保留 whale 十二键表单/reply 三键/错误码表（:99-146），真实房间号经 liveInfo 解析（:95）；whale 的 isDry/isGo 互斥转译为 index.js:885 `const dry = args.force !== true` + lib 内 :91-93 need-force 双闸，语义等价且更强。

**[偏差·已裁决] bili-one lib/live.mjs:75-76 vs whale danmaku send（60s 节流）** — bili-one 不自建 60s 节流，注释明写裁决（写组全人工触发 + B 站 10031 报错中文翻译 :144 兜底，与 interactor 降级裁决一致）。裁决自洽，接受；若未来接自动化挂机再补节流。

**[劣化] bili-one lib/dstats.mjs:28-35 vs eyes src/danmaku.js:18-24** — normalizeDanmaku 三处策略偏差：①空白处理 eyes 删除（`\s+`→''），bili-one 保留单空格（→' '）→「好 看」与「好看」计成两键，词频不归一；②重复字符 eyes 压 3 个（`$1$1$1`），bili-one 压 1 个（`$1`）→ top 词失去原味（「哈哈哈哈」→「哈」）；③标点集不同（bili-one 扩集但压 1 个）— 回对 eyes 三条策略。

**[劣化] bili-one lib/dstats.mjs:68/:95 vs eyes src/danmaku.js:40** — bili-one `span` 只用弹幕时间跨度且 `void duration` 显式丢弃参数；eyes `span = max(duration, 最后弹幕.t, 1)` 按视频时长自适应窗口。长视频（如 60min）弹幕集中前段时，bili-one 窗口被压小、peaks 失真 — 恢复 duration 参与 span 计算。

**[劣化] bili-one lib/dstats.mjs:77 vs eyes src/danmaku.js:48** — 密度均值分母：bili-one 用 `buckets.size`（只有弹幕的桶），eyes 用 `Math.ceil(span/win)`（全时段桶）→ bili-one 均值系统性偏高，1.8× 峰值阈值更难触发、peaks 偏少 — 分母改全时段桶数。

**[缺失] bili-one lib/dstats.mjs:89-93 vs eyes src/danmaku.js:54-56** — peaks 无 `sample` 字段（eyes 每个峰带 top3 规整词，「高能时段在说什么」一眼可读）— 补 sample。

## 6. 候选池

**[对齐·良好] bili-one lib/candidates.mjs:41/52/61/68 vs scroll seen.md 判重语义** — bvid 主键 + harvest 500 上限（:52）+ INSERT OR IGNORE（:61）+ 全吞错保护（:68），判重与 scroll seen.md 一致且更强（事务 tx :54）。

**[缺失] bili-one lib/candidates.mjs:41（表结构）vs eyes seen-ups / scroll seen.md** — 表只有 bvid/title/why/source/views/added/consumed，无 `pic`（封面）/`owner`（UP主+mid）/`duration` 列；harvest :47-72 只捞三字段 — 建表语句与 harvest 补三列（SQLite 无迁移负担时用 ALTER 或版本号重建）。

**[缺失] bili-one lib/candidates.mjs（无清理）vs eyes src/seen-ups.js:9-10 KEEP_DAYS=30/KEEP_MAX=500（rememberUp :23 filter+sort+slice）与 scroll seen.md 月度归档** — 候选池只进不出（consume 仅标记不删，:105），无 MAX_KEEP/过期清理，长期无限膨胀 — 建议加 `MAX_KEEP=500`（list 时惰性清理最旧已消费项）。

## 7. 调度健康

**[偏差·已裁决] bili-one lib/scheduler-health.mjs:1-6/8-15 vs whale lib/scheduler-health.js:8-53** — 裁决（:1-6 注释）：whale 落盘是给多实例跨进程读的，bili-one 单 60s tick 消费方只有 /status，落盘无消费方砍掉。验证结果：砍得干净（内存版 recent 3 条 + consecFail + throttle 300s :17/:40，无半吊子写盘残留），与 whale note 的 throttle 机制（scheduler-health.js:35-40，同 300_000ms）同构。代价：「崩溃后可查」价值确实丢失——进程崩溃/宿主重启后 tick-error 轨迹无法事后取证（whale 有 whale-scheduler.json 持久层 :16-25）。建议折中：仅 `tickError` 且 `consecFail≥3` 时写一次状态文件（低频、有消费场景），不必恢复全量落盘。

## 8. 日志纪律

**[缺失·确认] bili-one（无轮转）vs scroll index.js:2604-2612 rotateLogIfBig** — scroll 落 log 前 2MB 检查、超限 rename `.1` 轮转、失败不影响跑轮；bili-one grep `rotate|轮转|.log.1` 零命中，插件长期运行 log 无限增长 — 照搬 scroll rotateLogIfBig（十几行，落点在 bili-one 的 log 写入处）。

## 9. config

**[对齐·良好] bili-one lib/config.mjs:18-103/208-248 vs whale client.js:47-106 + eyes src/config.js:18-80/280/402-411** — DEFAULTS 56 字段唯一定义处 + makeConfig Schemastery 声明 + normalize 严格类型验货（:213-217 防 Schemastery 空对象 `{}` 把 boolean 闸变 truthy 的坑，与 eyes config.js:280 `typeof v === typeof DEFAULTS[k]` 同语义）、clampInt 区间（:220-240）、枚举校验（:241-244）、parseWindow 校验（:246-247）。三者中 bili-one 校验最严，无缺省值偏差。

**[自创·死代码] bili-one lib/config.mjs:267** — `const clean = normalize(patch) === undefined ? patch : patch`：三元两侧恒等（都是 patch），normalize 的返回值被丢弃，等价于 `const clean = patch`。笔误残留（本意应是 `normalize(patch)`）— 改为 `const clean = normalize(patch)` 或删掉调用；saveConfig 语义不变（normalize 只做钳制不产生 undefined）。

**[记录·按需取舍] bili-one config.mjs:89-92 vs eyes config.js:18-80** — eyes 40+ 运行参数，bili-one 只吸收 5 项看片预算（注释自证 humanism 吸收裁决），其余未搬属范围裁决而非砍损。

## 额外发现（超出九模块、与纪律相关）

**[自创·良好] bili-one index.js:1122-1222 BILI-WRITEGUARD-V1** — uncertainWrites 不确定结果账本（「硬币可能已经花掉」不自动重试、force 不越权、需主人在授权文件签字才重发 :1141/:1222）。四底模均无此层，是正向自创（比底模更严），符合「限制自创」精神的自创=护栏类，保留。

**[自创·合理] bili-one lib/login.mjs:131-148 loadQRCode** — link: 安装下裸 import('qrcode') 找不到 node_modules 的宿主 profile 翻找兜底，带踩坑注释。合理自创，保留。

---

## 修复优先级 Top10

| # | 条目 | 类型 | 代价 | 理由 |
|---|------|------|------|------|
| 1 | dstats.mjs:68/:95 duration 丢弃 | 劣化 | 1 行 | 弹幕统计核心语义错误，长视频 peaks 全失真 |
| 2 | dstats.mjs:77 avg 分母用 buckets.size | 劣化 | 1 行 | 峰值阈值系统性偏严，与 #1 同一函数一起修 |
| 3 | dstats.mjs:28-35 normalize 三处策略 | 劣化 | 5 行 | top 词可读性与归一性直接偏差（回对 eyes） |
| 4 | candidates.mjs 无保留策略 | 缺失 | ~15 行 | 只进不出无限膨胀（对齐 eyes KEEP_MAX） |
| 5 | candidates.mjs 缺 pic/owner/duration 列 | 缺失 | ~20 行 | 池子信息完整性（对齐 seen.md 列集） |
| 6 | 日志无轮转（对照 scroll :2604） | 缺失 | ~12 行 | 长跑磁盘风险，照搬 rotateLogIfBig |
| 7 | net.mjs 无 300ms 请求节流 | 缺失 | 1 行 | whale 实证防限流，一行门 |
| 8 | net.mjs friendlyNetError 单层 cause | 劣化 | ~30 行 | 诊断效率（搬 eyes chainOf/explain） |
| 9 | history.mjs 缺 history_type 透传 + progress 字段 | 缺失 | ~6 行 | history 链路最后两块补齐 |
| 10 | config.mjs:267 恒等三元死代码 | 自创 | 1 行 | 笔误残留，顺手清理 |

总发现 24 条：劣化 6 / 缺失 7 / 偏差 6（含 4 条已裁决/可接受记录）/ 自创 3（2 条为正向护栏）/ 已修复确认 2。最严重三项：dstats duration 丢弃（统计语义错误）、候选池无保留策略（无限膨胀）、无日志轮转（长跑磁盘）。
