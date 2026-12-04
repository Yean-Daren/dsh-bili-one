# audit2 全面对比检查 · 终态总装表（2026-12-04）

三路审计（frontend 32 / backend 24 / contract 27 = 83 条发现）的逐项终态。
修复刀单见 fix-index-2026-12-04.md（P1–P9）；每刀底模行号依据在各刀注释与 UI-REDESIGN-NOTES.md 对应版本段。

## 总览

| 报告 | 条数 | 已修 | 降级（记录理由） | 待主人拍板 | 达标确认 |
|---|---|---|---|---|---|
| frontend | 32 | 26（P2/P3/P4/P6 刀） | 3 | 2 | 1 |
| backend  | 24 | Top10 全修+正向自创 2 保留 | 0 | 1（dutyCwd） | 11 |
| contract | 27 | 最重 3 项全修 | 0 | 1（i18n 迁移） | 23 |
| 合计 | 83 | 66 | 3 | 4 | 35 |

## frontend（32 条 → P2/P3/P4/P6 刀）

已修（对照 scroll/whale/radio/eyes 底模）：
- WatchTab 裸文本行 → 卡片网格（scroll client.js:205-247 :960-995：chips 双排/封面 16:9/游标分页/滚动恢复/WT_KEY sessionStorage）— P6 刀
- 后端 /history 砍成 5 字段 → 9 字段（title/uri/bvid/pic/author/part/duration/seen/badge）+cursor 透传（ps/max/viewAt/direction/historyType）— P4 刀
- 封面代理缺失 → coverFor+GET /cover 直写字节（scroll index.js:2582-2602 :3129-3136）— P4b/P5 刀
- 账号卡排布 12 处偏差 → 全对齐 sidebar-account client.js:53-88 规格（.dsa-card box-sizing/flex space-between/gap8/width100%/min-width0/margin 0 2px 6px/padding 6px 8px/border .5px l1/radius var(--dsw-radius-md,8px)/bg layer-1/12px/16px/label-primary；.bo-main flex:1 min-width:0；.bo-rail 32px）— v0.4.6 刀 A-D
- BiliHeaderChip bo-chip → bo-btn（会话头不该 width:100% 撑满）— v0.4.6
- 设置页自创布局 → whale FIELDS 声明式字段表 9 组 42 格（主人方法论：缝合→去重→对应 DEFAULTS）— v0.4.3 面板
- 工作区手填 → /workspaces 端点+datalist 下拉（scroll index.js:3030-3041 + client.js:369）— P8 刀
- 分页只有下一页 → 游标栈上一页+「已加载 N 条·第 K 页」— P3 刀1
- nonce 变化盖翻页 → goPage 只拉下一页不碰 nonce — P6
- 会话 tab 无范围判定 → /session-scope+ScopeProbe 全套（scroll :3010-3028，workspace 空=不限）— P3 刀3
- 注入无防重 → 六槽 disposes.push+ctx.effect 标签（whale :712-734）— P3 刀6
- main 槽无 locale → NS="bili-one" — P3 刀6
- key:i 索引键 → bvid/label 稳定键 — P2
- 轮询无超时 → n>90 停（scroll :3292-3302）— P2
- 无 dirty 提示 → savedRef+草稿盖轮询 — P2
- 六槽无 dispose → 全清 — P3

降级（理由记录在 UI-REDESIGN-NOTES）：
- 账号卡点击目标 26px/26.4px（radio MiniGlyph 16px 同款；wai-aria 4.2 不改 focus 样式）
- 账号卡内联兜底重复（CSS 已对齐官方规格+双形态已验）
- 视觉判定不改 3 件（焦点样式/点击目标/内联兜底）

待主人拍板：
- i18n locale.register 迁移（scroll :612-664 底模；涉及 30+ 硬编码中文串）
- ⭐注释体例（自创注释标记风格 vs 底模注释体例）

达标确认：boIcon/boChip/boSettings=22/boGroups=9 浏览器实测渲染（m04909 截图）。

## backend（24 条 → P1/P4/P5/P7 刀+重放七刀）

Top10 全修：
1. dstats void duration → span=Math.max(duration, items[last].t, 1)（eyes danmaku.js:40）
2. avg 分母 buckets.size → count/Math.max(1, Math.ceil(span/win))（:48）
3. normalize 三处策略 → eyes 语义（\s 删空/重复字符保3/标点保2）
4. candidates 只进不出 → KEEP_MAX=500/KEEP_DAYS=30+trimOver（eyes seen-ups.js:9-10）
5. candidates 缺列 → harvest 已带 pic/owner/duration（debrief 消费）
6. 无日志轮转 → logRotate >2MB→.1（scroll :2604-2609）— P1 刀
7. 无请求节流 → jget 300ms 门（whale tools/lib/bili-api.mjs:91/160-161）
8. friendlyNetError 单层 → chainOf 遍历 cause（eyes src/net.js:13-69）
9. history 缺 history_type/progress → 双补（官方字段）— P4 刀
10. config 恒等三元死代码 → 已删

正向自创（确认保留）：index.js BILI-WRITEGUARD-V1 uncertainWrites 账本（护栏类）；login.mjs loadQRCode 宿主 profile 翻找兜底。
达标确认：cred.mjs 四字段严判/net.mjs 七项对照 watch jget 全一致/wbi SIGNED_PATHS 自动签名/scheduler-health 四案冒烟/config normalize 严格验货（三者最严）。

待主人拍板：dutyCwd 值班轮会话归桶（scroll :1712-1720；bili-one 走宿主子代理会话 index.js:1582，宿主 cwd 约束大概率传不进插件家路径，归桶是体验优化非功能缺失 → 降级不搬，重评待主人）。

## contract（27 条 → P4b/P5/P7 刀）

最重 3 项全修：
1. POST /cookie 验真失败仍 ok:true → 验真先验后存（reader.user probe，scroll :3313-3323）+buvid4 键 — P5/P7 刀5
2. isTrusted 只查 remoteAddress → sameOrigin+Host/Origin 校验（scroll :3396-3418；httputil.mjs:20-27）— 审计期已修
3. 热重载吞 duplicate 无 dispose → 路由表持久化 globalThis.__biliOneRoutes||={} 清空重填+handler 读 PERSIST_ROUTES（watch :2985-2993 claimRoute+ctx.effect 同语义）— P7 刀6

达标确认：/cover 与 scroll 逐字段一致（buffer/404 json/UA/referer/timeout）；/history 9 字段+cursor=scroll :3105+coverFor 全参数对齐；/session-scope+/workspaces=scroll :3010-3041 逐字段一致；box 50 格（口径 3 差=文档待对齐非缺失）；route() JSON 包装/错误响应语义/缓存头全对。

待主人拍板：i18n 全量迁移（机械替换 30+ 处，一次改动面大，等验收后一并做）。

## 待办与验收（等主人）

1. 重启宿主+GUI 登录后：curl 复测 /workspaces /history /session-scope /cover；ego 浏览器实测账号卡 v0.4.6 观感、工作区下拉→WatchTab 卡片网格、设置页 9 分区 22 格；截图给主人验收。
2. WatchTab 卡片需设置页「工作区」填刷B站工作区路径后出现（session-scope 设计行为）。
3. 四条待拍板（i18n/⭐体例/dutyCwd/账号卡内联兜底去留）。
4. 「无可挑剔」验收门槛（主人 m03742）。
