# bili-one 吸收对比 · 本地四仓 + 联网两仓 vs 47 格

> 2026-11-30 体检产出。结论先行：**bili-one 对已核对素材（四本地仓+两联网仓+ZerolanLiveRobot+dsh-bili-danmaku-lite，共八源）的核心机制吸收度已很高**（故事板抽帧/投递退避/不确定重试授权/WBI 签名/谷时作息全在），真正的缺口集中在**动态流与互动完整性**（P0-P1），投稿与直播留在 P2-P3。

## 一、六源能力定位

| 源 | 范式 | 与 bili-one 的关系 |
|---|---|---|
| HaireXe-dsh-bili-whale（fork Alterssss 0.4.6） | 养鱼宠物：按作息醒来刷视频、写两本日记、@主人 + 聊天/主动/记忆三层 + 多入口共享记忆 | 作息曲线→已有（valley 窗口）；日记产物→缺（见 P2-1）；多入口共享记忆→info-one/persona-one 层职责 |
| dsh-bili-scroll（c1overzz 0.1.x） | 日报流水线：搜关键词→逐条读字幕判断→out/日期.md→评论@ | 字幕判断→已覆盖（subtitle+debrief）；故事板抽帧兜底→已有（watch 走 findStoryboard）；markdown 日报→缺（P2-1） |
| dsh-bili-subagent（scroll fork 0.1.10） | 伙伴派子代理看→内部报告→伙伴自己口吻转述 | 理念已被 info-one 管道（小工具箱→info-one→persona-one）覆盖；本地转写 Whisper 已移除不吸收 |
| dsh-bili-humanism（InariNGT v1.11.5） | 学习回路：取稿(WBI /x/player/wbi/v2)→手账→人格积累 | WBI 签名→已有（lib/wbi.mjs）；手账→已有（note/journal）；人格积累→persona-one 层职责（已桥） |
| [kukemc/bili-cli](https://github.com/kukemc/bili-cli)（420★） | AI Agent CLI：JSON 输出+细错误码+投稿全家桶 | 错误码体系→见 P1-4；投稿→P2-2；本地限流透明化→已有（quota 格同族） |
| [nuko777/bilibili-mcp](https://github.com/nuko777/bilibili-mcp)（DSH stdio MCP） | MCP 工具面 40 格 | 逐格对照出缺口清单（下表） |

## 二、缺口清单（按 AGI 价值排）

### P0 · 刷 B 站核心场景缺
- **dynfeed 读动态流**：关注的人发了什么动态（kukemc `feed timeline`、nuko `dynamic_feed/dynamic_feed`）——刷 B 站不止视频还有动态；bili-one 现在只能发动态（send_dynamic）不能读流。

### P1 · 互动完整性
- **like_video / like_comment 独立点赞**：现在只有 triple 三连（赞+投币+收藏绑定）；点赞他人评论是评论区高频互动（nuko `like_comment/like_video`）。
- **coin 独立投币**：triple 覆盖三连但无单独投币（nuko `coin_video`）。
- **user_info 用户资料卡**：认识一个人（nuko `user_info`；kukemc `user info --sections` 主页总览）——bili-one uservideos 只有投稿列表。
- **toview 稍后再看**：囤片与列表管理（nuko `toview/toview_video`）。
- **related_videos 相关视频**：看完一个延伸下一个（nuko `related_videos`）。
- **错误码细化**：kukemc 的 `risk_control/captcha_required/rate_limited`（B 站风控三件套）——bili-one mapError 现把风控类归并到通用错误；对齐命名并带 retryAfter 语义，模型遇风控能自己判断「等多久」而非反复撞墙。

### P2 · 管理与产物
- **日记/日报聚合产物**：whale 两本日记、scroll 的 `out/<日期>.md`（BV号段首）——bili-one journal 在 SQLite 里但无「昨日聚合」可读产物；候选格 `daily`（读昨日聚合报告）。
- **投稿**：kukemc 投稿全家桶（自动分区预测/封面/定时发布/AI 声明/改稿/换源/合集/联合投稿/预约）——重操作，AGI 关卡外，按需再议。

### P3 · 远期
- 直播（开播状态/直播弹幕/授权发弹幕/可选 ASR/可选抽帧）：**素材充足（2026-11-30 npm 通道补侦）**——
  - **dsh-bili-danmaku-lite** v0.5.1-vision.1（MIT，同生态 DSH 插件，已克隆 ref-repos）：看弹幕/授权发弹幕/挂机听/AI 陪聊/语音转写+视觉改造版（抽帧+HSV 筛选+时间标注拼图）；Python 子进程承载协议（live_chat_worker.py），零 npm 依赖；安全模型与 bili-one 同构（进房间/发弹幕都在人手里，模型只申请、设置页放行+发弹幕日志）。**优先路线：直接安装该插件负责直播侧，bili-one 不重复建设直播格**（大工具箱分层：bili-one=视频侧+P0 dynfeed，danmaku-lite=直播侧）。
  - 协议层参考：bilibili-live-danmaku@0.7.16（Node WS 客户端，MIT）/ @tsuk1ko/bilibili-danmaku-client@2.1.3（MIT）/ 本地 ZerolanLiveRobot services/live_stream/bilibili.py（bilibili_api LiveDanmaku 薄封装 112 行）。
  - 弹幕质量侧件：@laplace.live/rinnegan-sdk（MIT，独轮车检测，可作陪聊过滤参考；主包 AGPL 不引入）。
- 发弹幕/撤回弹幕（nuko `send_danmaku/recall_danmaku`）——写侧低优先。
- update_profile 改资料——低优先。

## 三、已有且不必重复吸收的（防重复建设）

| 机制 | bili-one 落点 | 对应源 |
|---|---|---|
| 故事板抽帧兜底 | lib/watch.mjs findStoryboard + watch 格（依赖宿主 dsh-video-storyboard） | scroll |
| 投递退避+同话去重 | index.js:1686-1727（retryAfter 30min/10min，同话只说一次） | whale |
| 不确定结果授权重试 | index.js:1208-1300（allowUncertainRetry grant 文件） | whale「评论被吞不记账」 |
| WBI 签名接口 | lib/wbi.mjs createApi/createReader | humanism |
| 谷时作息调度 | lib/state.mjs valleyWindows + scan/autoMode=manual\|valley\|always | whale |
| 额度闸门 | quota 格 writeDayMax 30/writeHourMax 12 | whale 私信额度独立 |
| 私信/评论/动态三渠道 | reply/send_message/send_dynamic | whale/subagent |

## 四、素材落位

- 克隆入库：E:/Workarea/ref-repos/bili-cli（kukemc）、E:/Workarea/ref-repos/dsh-nuko-bilibili-mcp（nuko777）。
- 源引用规范：与 computer-one ACKNOWLEDGEMENTS 同纪律——借鉴思想注明来源，逐行复用需 LICENSE 兼容（nuko/kukemc 待查 license 后再决定是否逐行复用；先只做能力对照）。

## 功能面对照表（v0.2.2 · 零静默丢弃纪律）

主人令：吸收不得丢原插件功能面（「青出于蓝但弱于蓝」= 项目废弃教训）。对照基准：dsh-bili-scroll v2.0（4664 行）。

| scroll 原功能 | bili-one 状态 | 处置 |
| --- | --- | --- |
| 「刷过的视频」conversation.view 栏目 | ✗ 曾丢弃 | **v0.2.2 找回**（client.js WatchTab + index.js GET /history 路由） |
| 谷时段 noon/night 写死 | 部分（state.mjs valleyWindows 同款） | **优化后保留**（v0.2.3 计划：用户可增删自定义时段列表，设置面表格化） |
| conversation.view ScopeProbe 会话作用域探针 | — | 精简版已含（scope:session；ScopeProbe 缓存节流属性能优化，暂缓） |
| 私信双向（dm.mjs） | ✗ | 暂缓（写操作面，等主人定安全边界） |
| 本地转写无字幕视频（asr.py） | ✗ | 暂缓（重依赖 whisper，单独立项） |
| 收藏操作（favops.py） | 部分（bili_favlists/favcontent 只读） | 写操作暂缓 |
| 日报分区（report-sect.mjs） | ✓ debrief 格已覆盖 | 已吸收 |
| MCP 桥（mcp.mjs） | — | 暂缓（DSH 原生工具面已等价） |
| 自动评论@你/回复楼中楼 | ✓ reply/check/del 格 | 已吸收 |
| 模型选择（model-select.mjs） | ✓（宿主 agent-default-model） | 已吸收（由宿主统一管理） |

**纪律**：今后每个 -one 吸收前先列原插件功能面清单，逐项标注「已吸收 / 优化后保留 / 暂缓（写明原因）」，禁静默丢弃。
