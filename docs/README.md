# bili-one · B站工具箱

一个入口，用 op 选动作：`bili({ op: "search", keyword: "..." })`。47 格，选不到先 `bili({op:"help"})` 拿全量说明书。

## 文档地图

| 文件 | 内容 |
|---|---|
| [ABSORPTION-BILI.md](ABSORPTION-BILI.md) | 吸收对比（本地四仓+联网两仓 vs 47 格）与缺口清单 P0-P3 |
| [SELF-GUIDE.md](SELF-GUIDE.md) | 模型视角使用本能（零指导接地文档） |

## 代码地图（index.js 分区标头）

| § | 内容 |
|---|---|
| §1 | applyInner · 激活流程总装（凭证→工具→定时器→HTTP→门面） |
| §2 | 手账与人格记忆：note/memory/persona（journal 在 §3） |
| §3 | 看与读：search/subtitle/watch/comments/debrief/thread/cover/danmaku/crawl/zones/uservideos/favlists/favcontent/journal/source/history/import/candidates |
| §4 | 榜单与发现：hot/recommend/buzzwords/weekly/rank |
| §5 | 信箱：inbox/dms/dmlog/replies/atme |
| §6 | 写操作与安全门：reply/del/check/favorite/triple/send_message/send_dynamic |
| §7 | 跑与账号：status/login_start/login_poll/setup/config/scan/quota/notify |
| §8 | 谷时定时器（valley 窗口内才自动跑） |
| §9 | 门面挂出：box.toolSpec() → 一只 bili 工具 47 格 |

模块：`lib/wbi.mjs`（WBI 签名接口）/ `lib/watch.mjs`（抽帧+故事板）/ `lib/state.mjs`（谷时窗口+原子写）/ `box/registry.mjs`（47 格登记+说明书+参数摊平）。

## 红线（改动前必读）

1. **门面参数是平铺 property map**（key→value schema，required 用条目 `required:true` 注解）——勿包 `{type:'object', properties:…}` JSON-Schema 外壳，宿主 defineTool 会把 `type:'object'` 字符串当成名叫 type 的参数条目校验而炸（2026-11-29 挂出失败四连的根因）。
2. 写侧动作必须先过 **check 格**（写前核实）与 **quota 格**（额度闸门 writeDayMax 30/writeHourMax 12）；评论被吞走 `allowUncertainRetry` 授权文件，勿绕过。
3. 投递退避已内建（同话 30 分钟内不重说）；改退避参数先看 index.js §6 的 retryAfter 逻辑。
4. 谷时定时器只在 `autoMode: valley` 且窗口内自动跑；`manual` 永不自动——别把定时器改成无条件轮。
5. 未归类 op 不丢：新格子 `box.attach()` 会自动进说明书与路由（selftest 有断言）。

## 测试

```bash
node box/selftest.mjs   # 13 断言：路由/说明书/参数摊平/attach
node test/smoke.mjs     # mock 宿主：门面挂出/只读动作/HTTP
```
