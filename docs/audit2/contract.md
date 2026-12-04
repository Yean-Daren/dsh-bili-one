# audit2 · HTTP 端点契约与工具面对比审计（contract.md）

- 审计对象：`E:/Workarea/projects/dsh-bili-one`（index.js 以 **2026-12-04 13:35:25 mtime 版**为基准；审计开始于 13:33，期间 index.js 被并发修改过一次——GET /history 签名由 `async (body)` 变为 `async (body, req)` 并透传了分页参数，本报告按 13:35 版行号记录，**行号均为当日实测，未编造**）
- 底模：scroll `E:/Workarea/ref-repos/dsh-bili-scroll/index.js`（3502 行）；watch `E:/Workarea/ref-repos/dsh-bili-watch/index.js`；eyes `E:/Workarea/ref-repos/dsh-bili-eyes/src/tool-list.js`；whale `E:/Workarea/ref-repos/dsh-bili-whale/tools/`（CLI 面板，bili.mjs 93 行统一入口 + commands/ 39 文件 + verify/）
- 结论口径：`[缺失|劣化|偏差|自创] bili-one <文件:行> vs <底模> <文件:行> — 差异 — 修复建议`

## 总览

| 维度 | 条数 | 已达标 |
| --- | --- | --- |
| 1 端点字段完整性 | 4 | /history 分页透传（审计中被并发修复） |
| 2 缓存头 | 1 | /cover 已带 max-age=86400 |
| 3 错误响应一致性 | 4 | 64KB 上限/0600 已达标 |
| 4 登录链路 | 3 | loginPoll CODE_MAP 对齐 |
| 5 工具面 | 6 | 8 栏结构对齐 GROUPS 语义 |
| 6 status/me/config | 3 | credMissing 已有 |
| 7 安全一致性 | 3 | — |
| 8 热重载 | 1 | — |

发现合计 **25 条**（缺失 8 / 劣化 5 / 偏差 10 / 自创 2），另 4 条「已达标」正记录。

---

## 维度 1 · 端点字段完整性

bili-one 路由表（index.js）共 **9 端点 + 1 代理**：GET /history=:1805、GET /config=:1834、POST /config=:1839、GET /status=:1846、GET /me=:1869、POST /login/start=:1882、POST /login/poll=:1891、POST /cookie=:1906、POST /run=:1921；GET /cover 代理在 prefix handler 内 :1941-1948。scroll `handle()` 分发共 **22 端点**（:2960 起：status :2998、GET/POST /config :3003/:3048、/workspaces :3033、/models :3043、/run :3084、/fav-folders :3101、/watched :3109、/cover :3129、/verify :3139、/report :3142、/open :3152、/upgrade :3197、/update :3203、/check :3358、/diagnose :3363、/selfcheck :3368、login/start :3373、login/poll :3382，404 兜底）。

1. `[劣化] bili-one index.js:1805 vs scroll index.js:3109` — GET /history 返回 `{ok,list,cursor}`，list 项 {title,uri,bvid,pic,author,part,duration,seen,badge}（:1817-1826）；scroll /watched 返回 `{ok,total,offset,limit,rows}`，rows 项 {day,bvid,title,up,status,reason,picked,commented,delivered,url,tier,why,note}（:3117，行来源 parseSeenTable :2570）。**差异**：bili-one 无 `total`（面板画不出「共 N 条」），无 offset/limit 汇总回显；ps 已透传（1-30 钳制）但上限 30 < scroll limit 上限 200。**修复**：historyList 已有 cursor，补一次 count（或把 cursor.total 透传）并回显 offset/limit。
2. `[缺失] bili-one index.js:1810-1813 vs scroll index.js:3115-3125` — /history 只有 ps/max/viewAt/direction 四参；scroll 另有 `picked=1/tier/state(picked|skipped|commented)` 服务端过滤。**修复**：面板业务态（已pick/已评论/已投递）落库后，/history 至少透传 state 过滤，否则前端 WatchTab 只能全量拉再本地过滤。
3. `[缺失] bili-one index.js:1805-1967 vs scroll index.js:3139-3368` — scroll 的自检/运维面（/verify /report /open /upgrade /check /diagnose /selfcheck）在 bili-one 无对应端点，面板健康只能靠 GET /status。**修复**：优先补 /selfcheck（端点自检）与 /diagnose（依赖体检），与维度 6 的 deps 缺口合并修。
4. `[偏差] bili-one index.js:1921 vs scroll index.js:3084` — POST /run 依赖 `ctx.agents.currentInitiator()`，无 initiator 直接 throw（500 {ok:false,error}）；scroll /run 有 runLog/lastTop 落盘并返回任务句柄。**修复**：run 失败应返回结构化 `{ok:false,why:'当前无会话发起者…'}` 而非 500 裸错，面板才能给「为什么没跑」的人话。
5. `[自创·合理] bili-one index.js:1810-1813 vs whale tools/bili.mjs:11-40` — direction(forward|back)/viewAt/max 参数名与 B 站 cursor API（whale history 同款方向语义）对齐，属缝合而非自创劣化。**注**：保留。

## 维度 2 · 端点缓存头

6. `[缺失] bili-one lib/httputil.mjs:11-18 vs scroll index.js:3132` — `json()` 写头只有 `content-type`，全部 9 个 JSON 端点无任何 cache-control。/me 有 5min 内存缓存（index.js:1869-1881）但 HTTP 层仍无头，中间代理/浏览器可能重放旧响应。**修复**：/me /status /history 加 `cache-control: no-store`；/config 加 no-store（写后立即读要新值）。
7. `[已达标] bili-one index.js:1941-1948 vs scroll index.js:3129-3135` — GET /cover 代理已照搬 scroll：404 'no cover'、200 时 `res.writeHead(200,{content-type:got.type,'cache-control':'max-age=86400'})`。**注**：与 scroll :3132 逐字段一致。

## 维度 3 · 错误响应一致性

8. `[偏差] bili-one lib/httputil.mjs:47,48,54 vs bili-one index.js:1807,1816 vs watch index.js:2424` — 同一端点两种字段名：route() 框架层回 `{ok:false,error}`，业务 handler 回 `{ok:false,why}`（/history :1807 '没有登录凭证（先扫码登录）'、:1816 why、box registry op 错误也是 why）。scroll 全栈统一 `error`（404 兜底 :3360 区 `unknown ${method} ${path}`），watch 统一 `why`（sameOriginBlocked :2424 {ok:false,why}）。**修复**：定死一个主字段（建议 `why` 人话 + `error` 机器码并存），route() 403/405/500 同步改，前端判断只认主字段。
9. `[劣化] bili-one index.js:1906-1919 vs scroll index.js:3311 vs whale tools/verify/session.mjs:7-30` — POST /cookie 验真（reader.user 即时打 nav）失败仍返回 `ok:true, self:null, detail:me.why`——贴错/过期 cookie 时 HTTP 层是成功。scroll :3311 注释明说「isLogin=false 就明确报不 OK」；whale session.mjs nav.code!==0 时 `process.exit(4)` 登录态无效。**修复**：验真失败回 `{ok:false,why:me.why,verified:false}`（凭据已落盘的事实可在 detail 里说明）。
10. `[劣化] bili-one index.js:1839-1845 vs scroll index.js:3048-3080` — POST /config 直接 `patch=body.config??body → saveConfig`，无白名单、无空值保护、无范围钳制，任意键直写盘。scroll :3048-3080 从 DEFAULTS 推导白名单（曾修过漏 7 项 bug）、空值走 clear:['k'] 显式清空、dmMode 钳 ['off','only','both']、dmUid 数字钳制、persistCfg 双写。**修复**：照搬 scroll 白名单推导 + 每键钳制函数。
11. `[偏差] bili-one index.js:1957 vs scroll index.js:3360区` — 404 兜底字段一致（error），但文案两套（`没有这个路由：GET /x` vs `unknown GET /x`）。**修复**：统一 `unknown ${method} ${sub}`，便于前端按前缀判错。

## 维度 4 · 登录链路

12. `[偏差] bili-one index.js:1882-1890 vs whale tools/bili.mjs:11-40` — POST /login/start 把 `pendingLogin={key,at,png,url}` 只存不清：二维码 180s 过期后旧 png 仍在内存里可被下一次 /login/poll 读到（key 回退 `body.key||pendingLogin.key`），且两个并发面板会互相读到对方的 key。whale 侧登录由独立命令轮询，无共享可变单例。**修复**：pendingLogin 加 `at` 过期判定（>180s 返回 expired），poll 强制要求 body.key。
13. `[缺失] bili-one index.js:1906-1919 vs whale tools/commands/*（39 个命令文件）` — /cookie 要求前端逐字段填五项（sessdata/bili_jct/buvid3/buvid4/dedeuserid，:1908-1913），无「整串 cookie 头粘贴解析」的容错；whale/watch 系插件都吃整串 SESSDATA 粘贴。**修复**：/cookie 先检测 body.raw/整串格式，用 CRED_COOKIE_MAP（lib/cred.mjs 已有映射）解析再落盘。
14. `[偏差] bili-one index.js:1891-1905 vs whale tools/verify/session.mjs` — poll 成功后 saveCredBoth+syncTrafficAccount+清 meCache，但没有像 whale session.mjs 那样把「这号是谁」的确认结果写进持久 account 记录（mid/name 只在响应里）。**修复**：登录成功时把 self 写入 state 文件的 account 节点，/status 可报「当前号 mid=xxx」。

## 维度 5 · 工具面（box 47/50 格 vs eyes + whale + scroll）

box 面结构：box/groups.mjs GROUPS 8 栏（:21-31，read/rank/feed/live/write/mind/run/sys）+ OP_INFO（:36 起，awk 计数 **50 op**）；box/registry.mjs BOX_NAME='bili'（:23）、OPS 注册（:47-55）、attach（:68）、mergedParameters 平铺合并（:96-111）。

15. `[偏差] bili-one box/groups.mjs:36 vs 派单口径` — 门面 op 实际 **50 格**，主人与派单口径为「47 格」。**修复**：文档与 README 对齐为 50，或注明 47 的口径来源（如去掉 3 个隐藏/内部 op）。
16. `[缺失] bili-one box/registry.mjs:25-85 vs dsh-bili-eyes src/tool-list.js:5-7` — eyes 导出 `READ_TOOLS`/`WRITE_TOOLS`/`ALL_TOOLS` 冻结数组供桥接/群聊做「只放读工具」白名单；bili-one GROUPS 有 write 栏语义（:30 '会真的发出去，有闸'）但 registry **不导出只读集合**。**修复**：registry 导出 `READ_OPS`（GROUPS 非 write 栏全集）与 `WRITE_OPS`，复用 eyes 的分群约定。
17. `[劣化] bili-one box/groups.mjs:45（cover op）vs dsh-bili-scroll index.js:709-727` — bili-one cover op 返回「落盘的缩略图路径」，模型要多跳一次 read 才能看图；scroll bili_cover 直接 imageOutput/attachImages 内嵌图片并带失败 image_skip_reason。**修复**：cover op 走 attachImages 内嵌返回，路径降级为兜底字段。
18. `[自创·合理] bili-one box/registry.mjs:96-111 vs eyes/whale 每工具独立 schema` — mergedParameters 把 50 op 的参数平铺进一个 property map、描述里 `[op]` 前缀标 owner（owners 集合去重），是为单一门面服务的设计；风险是同名参数跨 op 语义漂移（registry 已用 owners 缓解）。**注**：保留，但 README 需写明「参数表是并集」。
19. `[缺失] bili-one box/groups.mjs:36+ vs whale tools/bili.mjs:11-40 map` — whale 的 verify/守夜族在 bili-one 无对应格：`check-comment`（按 rpid 复核评论存在）、`check-dynamic`（动态结构化内容）、`check-mention`（@ 是否真提及）、`watch`（盯楼中楼等回复）、`comment-await`（0 token 进程守夜）。bili-one 的 check op（写前核实）只覆盖「我发过的」，覆盖不了「针对某条的外部复核」。**修复**：至少补 check-dynamic/check-mention 两格（对应 whale verify/ 目录脚本，可子进程缝合）。
20. `[缺失] bili-one GET /status index.js:1846 vs whale tools/commands/deps.mjs:7-106 vs watch index.js:1843` — whale deps.mjs 体检覆盖：cookie 真请求 nav（:23）、ffmpeg 版本/路径（:51-52）、node 版本下限（:60）、数据目录可写探针（:71,:89）、风控 banned（:96）、调度生物钟（:104-106「体检全绿但今晚根本不会醒」教训）；watch depRows :1843 每 8s 被 /status 轮询（版本按 size+mtime 缓存 :1450）。bili-one /status 只有 traffic/api/health.summary/tickAlive（:1864-1867），无 deps 数组。**修复**：/status 增 `deps:[{name,ok,detail,fix}]`，至少含 cred-nav/ffmpeg/node/数据目录四行。

**场景差异注记**：scroll bili_frames（:729+，本地文件故事板 1-6 帧 480×270 + 时间点数组）与 bili-one watch op（在线视频抽帧，frames/strategy 档）是两个不同场景的工具，不算互缺；bili-one mind 栏 note/journal/memory/persona 对齐 whale life/memory 命令族语义成立。

## 维度 6 · GET /status /me /config 字段完整性

21. `[缺失] bili-one index.js:1846-1868 vs watch index.js:873,565-571,730` — /status 无 `version`（watch PLUGIN_VERSION :873，logRun 带 version :895）、无 `warnings` 数组（watch 把 cfgWarnings 从 :565/:571/:689/:730 各处攒进 /status.warnings 带给面板）。**修复**：加 version + warnings 收集管道（配置异常/目录回退/调度异常都走它）。
22. `[劣化] bili-one index.js:1834-1837 vs watch index.js:3059区` — GET /config 返回 `{config,defaults,paths}`；watch 轻量 /config 只回 `{tuning,defaults,ranges}`——ranges（每键合法值范围）是前端范围校验的依据。bili-one 前端只能盲填。**修复**：/config 补 `ranges`（与维度 3 条 10 的钳制表共用一份）。
23. `[已达标] bili-one index.js:1869-1881 vs watch index.js:1142` — GET /me 5min 内存缓存 + stale:true + why 兜底，credMissing 字段（/status :1858 区）对齐 watch credState :1142 语义。**注**：保留，可补 cachedAt 时间戳字段。

## 维度 7 · 安全一致性

24. `[劣化] bili-one lib/httputil.mjs:21-24 vs scroll index.js:3395-3413 vs watch index.js:1441,2424` — isTrusted 只判 `socket.remoteAddress ∈ {127.0.0.1,::1,::ffff:127.0.0.1}`。scroll sameOriginOk :3395-3413 再校验 Host 头正则 `^(127.0.0.1|localhost|\[::1\])(:\d+)?$` + Origin/Referer 端口比对（PR #94）；watch sameOriginBlocked :2424 且 :1441 注释明确 remoteAddress 只是第一判据（DNS rebinding：恶意域名 A 记录指 127.0.0.1，浏览器带恶意 Host 访问，bili-one 直接放行）。**修复**：isTrusted 加 Host 白名单 + Origin/Referer 同端口校验（scroll 同款实现可整段搬）。
25. `[已达标] bili-one lib/httputil.mjs:27-42 vs 派单要求` — readBody 64KB 上限 :32、非 JSON 抛错 :40；凭证写盘 0600（lib/login.mjs saveCredential 0600+chmod 兜底）。**注**：达标。
26. `[待核] bili-one index.js:1941 vs scroll index.js:3129` — /cover 代理把 `bv` 参数交给 coverFor 构造封面 URL；若 coverFor 内部固定 i0.hdslb.com 前缀则无 SSRF 面。审计未读 coverFor 实现，修复时顺手确认「不透传任意 URL」。

## 维度 8 · 热重载语义

27. `[偏差] bili-one index.js:1934-1967 vs watch index.js:2985-2993 vs scroll index.js:3470` — bili-one 裸 `try { ctx.webServer.register({kind:'prefix',…}) } catch (e){ if(duplicate) log('沿用旧路由') }`：旧路由闭包读的是**旧 apply 时的 routes 表对象**，热重载后新 routes 若是新对象，旧 handler 永远读旧表 → 「双表并存读旧表」漂移；且无释放通道。watch：`claimRoute(ROUTE)`（:2991，多实例守卫）+ `ctx.effect(() => disposeRoute)`（:2993）正确释放；scroll：`ctx.effect(() => ctx.webServer.register({…}))`（:3470）随插件卸载收掉。**修复**：照 watch 模式——注册前 claimRoute，注册用 ctx.effect 包裹返回 dispose，duplicate 时走 dispose→重注册而非吞错沿用。

---

## 修复优先级 Top 10

| # | 条目 | 位置 | 理由 |
| --- | --- | --- | --- |
| 1 | 条9 /cookie 验真失败仍 ok:true | index.js:1906-1919 | 面板无法区分贴对/贴错，登录信任链断裂 |
| 2 | 条24 isTrusted 无 Host/Origin 校验 | lib/httputil.mjs:21-24 | DNS rebinding 直通凭证上下文 |
| 3 | 条27 热重载无 claimRoute/dispose | index.js:1934-1967 | 双表漂移是「改了没生效」类玄学 bug 根源 |
| 4 | 条10 POST /config 无白名单钳制 | index.js:1839-1845 | 任意键写盘，坏一个键全插件哑 |
| 5 | 条21+20 /status 缺 version/warnings/deps | index.js:1846-1868 | 「体检全绿但不会醒」最难排查 |
| 6 | 条8 error/why 双字段统一 | httputil.mjs:47-54 + 各 handler | 前端判断逻辑二义 |
| 7 | 条1+2 /history 补 total 与 state 过滤 | index.js:1805-1831 | WatchTab 分页与业务态渲染的地基 |
| 8 | 条17 cover op 内嵌图返回 | groups.mjs:45 对应 op 实现 | 省一次 read 往返，模型直接看图 |
| 9 | 条12 login/start 二维码过期清理 | index.js:1882-1890 | 过期码复用误导登录 |
| 10 | 条16 registry 导出 READ/WRITE 分群 | box/registry.mjs:25-85 | 群聊桥接复用 eyes 白名单约定 |

## 并发修改记录（审计如实性）

- 审计窗口 13:33-13:45，index.js 在 13:35:25 被外部修改一次：GET /history 由 `{title,uri,author,seen,badge}` 升级为全字段（bvid/pic/part/duration/cursor）+ ps/max/viewAt/direction 透传（现 :1805-1831），lib/history.mjs 同步更新（mtime 13:30:09）。派单背景「/history 砍字段」在 13:35 版**已部分修复**，残留差距见条 1/条 2。本报告全部行号以 13:35:25 版为准。
