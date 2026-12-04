# bili-one 换血记录 · 2026-12-03

> 主人指令（m02745）：以小块为单位循序渐进重写，优先换血；降级为准（上位明确不可用才用下位）；双核/多核允许并存；仅下位功能有严重漏洞（财产/信息泄露）才改取优。

## 底模选型（结构检查结论）

| 层 | 底模 | 理由 |
| --- | --- | --- |
| 凭据层 | dsh-bili-watch/lib/cred.mjs | CRED_FIELDS 判据单源 + missingCredFields + 结构化 readCred |
| HTTP 层 | dsh-bili-watch/lib/bili-api.mjs | 注入式 get/headers、wbi 单点、401 也有 key、友好错误翻译 |
| 错误层 | dsh-bili-watch（humanism-errors 命名沿用现状） | bili-one 现名 humanism-errors，watch 同名，无需改名 |
| 调度层 | dsh-bilibili-whale lib/scheduler.js + scheduler-health.js | 定时器/健康度分离、health.note 闭环 |
| 测试层 | dsh-bilibili（唯一有 test/ 的仓） | 生态孤例测试实践 |

## 批次表

| # | 批次 | 状态 |
| --- | --- | --- |
| 1 | 凭据层单点 lib/cred.mjs | ✅ 完成（本文档下节） |
| 2 | HTTP 层注入式改造（watch bili-api.mjs 底模） | ✅ 完成（本文档批次2 节） |
| 3 | 错误翻译统一 | ✅ 并入批次2（net.mjs biliCodeReason/friendlyNetError） |
| 4 | 调度层 health.note（whale 底模） | ⏳ 待做 |
| 5 | index.js（2063 行）瘦身 | ⏳ 最后做，分小块，最大风险 |

## 批次1 · 凭据层单点 ✅

**新建 lib/cred.mjs**（照 watch 纪律：lib 只做行为并返回结构化结果，文案归调用方）：

- `CRED_REQUIRED = ['sessdata','bili_jct','buvid3','buvid4']`（判据单源）
- `CRED_COOKIE_MAP`：SESSDATA/bili_jct/DedeUserID/buvid3/buvid4 → jar 键（Set-Cookie 解析与 buildCookie 共用一张表）
- `missingCredFields(obj)`：返回缺失判据字段数组
- `readCred(path)` → `{ok,value}` | `{ok:false,why:'enoent'|'unreadable'|'bad-json'|'incomplete',missing?,message?}`
- `pickLoginCookies(list)`：Set-Cookie 数组 → jar（五键，含 buvid4）
- `buildCookie(cred)` → Cookie 头字符串（`SESSDATA=..; bili_jct=..` 形态）

**改造两处**：

1. `lib/bili.mjs`：原 buildCookie 本地实现（字段硬编码）删除 → `import { buildCookie, readCred } from './cred.mjs'` + `export { buildCookie }`（门面 API 不断）；`loadCred()` 裸 JSON.parse 改 readCred——enoent 静默返回 null（未登录是正常态），坏 JSON/缺字段打一行 console.error 后按匿名继续；`existsSync` import 删（失去使用点）。
2. `lib/login.mjs`：原 pickCookies 本地 want 映射（四键缺 buvid4）删除 → `import { pickLoginCookies as pickCookies } from './cred.mjs'`，调用点 `:93` 无需改动。

**契约核对**：`lib/bili.mjs:24` 是全仓唯一消费点 `Cookie: buildCookie(cred)`——cred.mjs 返回字符串正好是 HTTP 头形态；旧行为（jar 对象）进 headers 本就错，本次换血顺带修正语义。

**校验证据**：

- `node --check` × 4（cred.mjs / bili.mjs / login.mjs / index.js）全过
- 冒烟：pickLoginCookies 五键全收；readCred 四分支（good ok:true / bad-json / incomplete missing:['bili_jct','buvid3','buvid4'] / enoent）全对；missingCredFields 正常
- 整链 `import('./lib/bili.mjs')` OK，导出面完整（ALLOWED_TOOLS/buildCookie/createBili/getJson/myDynamics/searchVideos/userInfo/videoInfo），buildCookie 输出 `SESSDATA=s1; bili_jct=j1; buvid3=b1; buvid4=b4; DedeUserID=1...`

**净变化**：+lib/cred.mjs（~90 行），bili.mjs -14 行，login.mjs -12 行；凭据解析从 3 处散装 → 1 个单点。

## 批次2 · 网络底座 + 错误翻译 ✅（批次3 并入）

**新建 lib/net.mjs**（底模 dsh-bili-watch/lib/bili-api.mjs 四件搬语义）：

- `netCauseCode(e)` / `friendlyNetError(e, url)`：DNS/refused/timeout/network 四类中文，err.netKind 分类
- `biliCodeReason(code, message)`：-404/-403/-10403/-22007/转码审核 人话
- `jget(url, {headers, timeoutMs, onDiag})`：注入式核心——headers 调用方给全（模块不知道 Cookie 从哪来）；网络层抖动重试一次（5xx/fetch 抛错，sleep 300+rand400，业务码不重试）；412 与 200+HTML 抛中文风控（W-36 护栏）；-352 翻人话；非 JSON 返回伪业务码 `{code:-999, message:…}`；`onDiag` 失败现场回调
- 不搬：headersFor/commentsHeaders（Cookie 构建已单点 cred.mjs buildCookie；评论头无消费方，YAGNI）
- DEFAULT_HEADERS 刻意不空（watch 教训：headers={} 裸奔 = Node 默认 UA = 必 412）

**改造 lib/bili.mjs getJson**（签名不变，唯一消费方契约保持 `{ok,data}|{ok,why,raw?}` 不抛错）：

- 本体换 jget；j.code!==0 → biliCodeReason 翻译进 why（raw 照旧带上）；catch 兜一层未知异常
- 四个能力函数（videoInfo/userInfo/myDynamics/searchVideos）零改动——门面稳
- 新增能力：5xx/ECONNRESET 自动重试一次、412/200+HTML 中文风控、-352 风控翻译、业务码人话

**校验证据**：

- `node --check` net.mjs/bili.mjs 过
- 真接口冒烟：`videoInfo('BV1PUWX69EDC')` ok:true title=「DeepSeek Harness 省 token 终极指南！」（匿名）
- 坏域名：`getJson('https://nonexistent-host-zzz.invalid/…')` → why=「网络错误：域名解析失败（DNS 不通）：检查网络连接后重试（请求：…）」
- 业务码单元：-404/-403 两案人话正确
- CHAIN2_OK

**净变化**：+lib/net.mjs（~120 行），bili.mjs getJson -8 行（净）；错误文案从裸 `HTTP 412`/`code -403` 升级为全中文归因。

## 批次4 · 调度健康记账 ✅

**新建 lib/scheduler-health.mjs**（底模 whale/lib/scheduler-health.js）：

- **降级裁决**（主人纪律「降级为准」）：whale 的 note 节流（300s）+ recent 环形（5→缩 3）+ tick 心跳三件搬语义；落盘 dshHome JSON 砍掉——whale 落盘是多实例调度器跨进程读的，bili-one 单 tick 消费方只有本插件 /status，落盘无消费方
- API：`started() / tick()（心跳+清连续失败）/ tickError(reason, e)（心跳照记+连续失败++）/ note(kind, reason, e, {throttleMs})（事件记账，节流防刷屏）/ summary()（starting|ok|degraded 三态 + 一句话）`
- summary 判级：无 tick→starting；连续失败 ≥3→degraded（报次数+最近原因，心跳仍在）；否则 ok（报最近 tick 秒数）

**接线 index.js 四处**：

- import + 实例化（变量块，log 延迟解引 `log: (m) => { try { log(m) } catch {} }`）
- tick 内 catch 加 `health.note('round-error', 'runScheduledRound', e, {throttleMs: 300_000})`，finally 加 `health.tick()`（轮次失败也算活着）
- §8 定时器 catch 改 `health.tickError('uncaught'/'boot', e)`（三纪律：catch 进 health + 心跳 + cleanup 全清）
- /status 返回加 `health: health.summary()`

**校验证据**：node --check ×2 过；四案冒烟 starting/ok/degraded（连续 4 次报数+原因）/节流（5min 内同 reason 拦截）全对，HEALTH_OK。

**净变化**：+lib/scheduler-health.mjs（~80 行），index.js +6 行；AGI 三关「闭环反馈」补上——/status 现在能自报调度健康度。

## 批次5：index.js 瘦身下沉（watch 注入式底模）

**§4 榜单五格** → `lib/ops/discover.mjs`（registerDiscover({tool,mcpReady,call,harvest,cfgGet,trimArrays})）：hot/recommend/buzzwords/weekly/rank 原文搬运语义零改；index.js §4 80 行 → 一行调用（cfg 是 let，getter 保活）。锚：index.js:837。

**§5 信箱五格** → `lib/ops/mailbox.mjs`（registerMailbox({tool,mcpReady,call,simpleCall,trimArrays})）：inbox/dms/dmlog/replies/atme 原文搬运；atme likes 切片、dms≤30、dmlog≤50 等夹值逐格复验。锚：index.js:841。

**三大块（§3 450 行/§6 412 行/§7 362 行）保留不沉**：异构重闭包块，每块依赖 10+ applyInner 闭包（pendingLogin/meCache/reader/saveCredBoth/refreshCfg…），下沉需传 10+ 注入参数，复杂度反增，违背「小块渐进、防失效」纪律。判定：同构 handler 块才值得下沉；瘦身净收益 -151 行（2071→1920）。

**校验**：node --check index.js/client.js 过；整链 import OK（exports: Config,apply,inject,name）；mailbox 冒烟 6 案全过（顺序/dms 30 夹/dmlog clamp/replies 50/atme likes 切片/includeLikes 反例/inbox simpleCall）。

**备份**：.bak/20261203/index.js.pre-ops5（§4 前）、index.js.pre-ops6（§5 前）。

**行数账**：index.js 2071→1920；client.js 788；新 lib/ops/discover.mjs 86 + mailbox.mjs 80；批次1-4 累计 cred 91 + net 109 + scheduler-health 57。lib/ 目录 26→30 模块，index.js 占比从 ~47% 降至 ~44%。
