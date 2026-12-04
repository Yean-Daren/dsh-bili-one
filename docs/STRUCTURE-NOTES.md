# bili-one 后端结构审计（v0.4.1 · 2026-12-03）

## 现状分层

```
index.js（2063 行）= 组装层
  ├─ :248  工具箱        tool() 注册（MCP 工具面）
  ├─ :275  记性层        humanism 吸收（账本/手账/人格札记）
  ├─ :499  第三批        whale/scroll 吸收
  ├─ :622  看·第四面墙   watch 编排（实现在 lib/watch.mjs）
  ├─ :834  榜 / :915 信  站级答案 / 消息通知
  ├─ :1682 tick 状态区    meCache/tickTimer/busy
  ├─ :1763 调度器 effect  60s interval（唯一调度器，四原则②）
  └─ :1785 HTTP 区        9 个业务端点（routes 对象）

lib/（24+1 模块）= 实现层
  ├─ httputil.mjs（v0.4.1 新增）json/isTrusted/readBody/route 四件
  ├─ wbi.mjs  B站 API + reader（user: mid/name/sign/face/level）
  ├─ traffic.mjs  流量守卫（bindAccount/status/explainCode）
  ├─ watch.mjs  看片（ffmpeg/storyboard）
  └─ …（config/paths/state/login/mcp/humanity/candidates/history/journal/source/debrief/notify/bili/budget/uvfetch/hostdeps/personality/humanism-errors/token-gate/platform-runtime）
```

## v0.4.1 变更（本次）

1. **GET /me 端点**（index.js:1887）：账号卡数据源，复用 `reader.user`（lib/wbi.mjs:320）。
   5min 内存缓存 `meCache`（index.js:1685）；两处 loginPoll ok 分支换号即失效（MCP :1471 + HTTP :1912）。
2. **HTTP 通用件下沉 lib/httputil.mjs**（57 行）：`json/isTrusted/readBody/route` 从
   index.js:1789-1833 原样搬迁、零语义改动；index.js 只留 `import`（:58）+ 两行注释。
   业务路由 9 端点留在 index.js——编排谁调谁，通用件谁要开 HTTP 都得用。
3. **前端账号卡**（client.js，useBiliMe hook + BiliFooterChip 重写 + .bo-avatar/.bo-lv 样式）。

## 刻意不动的（及原因）

- **调度器 tick 不下沉**：闭包引用 cfg/paths/state/busy/svc/runSubagent/buildScanPrompt
  七个外层状态，整体抽 lib/scheduler.mjs 需 8 参数注入，收益不抵风险，且它是
  「唯一调度器」心脏（四原则②）——保持原样。
- **watch/traffic 与路由解耦已达标**：业务实现在 lib/watch.mjs / lib/traffic.mjs，
  HTTP 路由只做编排调用，无业务逻辑内嵌。

## 后续建议（未排期）

- POST /run 与 tick 共用同一资格检查逻辑（enabled/autoMode/valley/perDay/gapMin/retryAfter），
  可抽一个 `shouldTick(cfg, state)` 纯函数供两处调用，消掉双份判断。
- 路由表 9 端点可拆 `lib/routes.mjs`（参数注入 ctx），index.js 再瘦 ~270 行——
  等 /me 之后的下一个端点出现时一起做，避免单为搬迁而搬迁。
