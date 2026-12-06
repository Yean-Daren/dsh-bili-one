# bili-one 素材吸收账目（absorb-ledger）

## 协议边界（主人裁决 2026-12-03，最高优先）
1. **吸收范围仅限 bili 系列插件**。sidebar-account、Balance-Whale-Widget 等非 bili 系列插件无权吸收，不得作为规格基准来源。
2. 同类素材效果相似但实现路径不同：分类讨论 / 融合 / 降级 / 取优，不允许跳过不列。
3. 已落地的 v0.4.1 账号卡规格虽源自宿主 sidebar-account 对照，处置：功能保留，**规格基准改以 bili 系素材（dsh-bilibili-radio 左栏面板）为唯一对照**，后续调优不再引用非 bili 插件。

## 14 仓账目（对照现有 47 工具/七组）

### 已吸收（血统）
| 仓 | 判定 |
|---|---|
| dsh-bili-watch | watch 链血统。补动作：防字幕诱饵（语速异常→抽帧OCR比对）进 watch |
| dsh-bili-subagent | 谷时子代理流程血统（注入文案/伙伴口吻汇报） |
| dsh-bili-humanism | personality.mjs 585 行血统（证据信笺/人格札记/授权写入） |

### dsh-bili-scroll（已吸收，前端主蓝本，单独成段）

血统核账（2026-12-05 M4-② 补）：client.js 几个月大改的蓝本，此前台账漏记（大肥鱼 r4-gaps 纠错）。刀单↔源对照：

| bili-one 刀 | scroll 源（client.js / index.js） |
| --- | --- |
| P6 前端对齐（组件姿势/aria/主题变量） | client.js 组件结构+CSS 语义 |
| P10 五刀（workspace 字段+volatile） | index.js:106 workspace z.string().default('').extra('volatile') |
| SessionScope 全套（ScopeProbe/session-scope/workspaces 端点） | index.js:3010-3028 session-scope（workspace 空=不限）/ :3030-3041 workspaces {id,path,title}+current |
| WatchTab 重写（chips 徽章 tab/封面卡片网格/游标分页/滚动恢复） | client.js :205-247 chips+CSS、:67-130 主题变量（.bo-* 避免直接抄类名）、:960-995 卡片、:988-992 分页、:239-247 WT_KEY 持久化 |
| coverFor 封面代理（BV 正则→view pic→fetch 字节+?u= 直代理） | index.js:2582-2602 coverFor、:3129-3136 /cover 直写分发 |
| 设置面板 patch 通道+workspace 格+敏感字段 | client.js :276-400 Panel（optim+本地草稿+say 镜像）、index.js:3267 SENSITIVE、:414 NATIVE_FIRST_KEYS |
| 入口分工（侧栏「刷B站」=控制台，顶部 tab=看历史） | index.js:132 语义 |
| bumpScope 15s 兜底注册 | scroll 生命周期绑定（ViewOff 挂载 register）的适配版——bili-one 无组件树钩子用 15s 定时器兜 |

未搬（记理由）：值班轮 cwd=工作区（dutyCwd index.js:1708-1718，等主人拍板）、评论长度/搜索排序等值班参数（bili-one 无自动评论循环）。

### 补账 4 仓（2026-12-05 M4-②）
| 仓 | 状态 | 理由 |
| --- | --- | --- |
| dsh-bili-pond | 同源分支，部分吸收 | lib/ 6 同名文件全 DIFF（history 383/135、mcp 119/275、login 103/176、state 151/198）；uvfetch.mjs 我们删过 pond 原样在（候选池等价已覆盖）；asr.py/likes.mjs/verify.mjs 已判，见下 §M4 裁决（2026-12-05 段）；血统关系此前未记 |
| dsh-bili-whale-upstream | 降级不搬 | whale 的上游模板仓，能力面被 dsh-bili-whale 覆盖（已吸收行），无独立实现可搬 |
| dsh-nuko-bilibili-mcp | 降级不搬 | nuko 系 MCP 桥，bili-one Python MCP 桥（lib/mcp.mjs）已覆盖同能力面；桥实现两套并存=路径并行，主人最恨 |
| dsh-openbiliclaw | 降级不搬 | 抓手类工具（CLI 语义），与 box 工具面重叠，无独有能力 |

### 未吸收 → 有明确动作
| 仓 | 判定 | 动作 |
|---|---|---|
| dsh-bilibili-radio | 融合 | **侧栏 panellist 规格/布局/交互改抄 radio 实物**（bili-one 两处侧栏槽原为从零做，违规） |
| dsh-bili-danmaku-lite | ✅ 已吸收（2026-12-03，只读面） | 新「live」第八组：lib/live.mjs liveInfo（Room/get_info，短号→room_id 解析）+ liveHistory（dM/gethistory 尾取≤100）；box live/live_history 两格；真冒烟：房间6 BLG夺冠直播间 online 88102。send/挂机/放行名单降级不搬——写闸人工触发（与 interactor 裁决同款），bili_live_send 另刀已落（whale danmaku.mjs send 底模：msg/send POST 十二键表单+reply 三键+错误码人话，dryRun/force 双闸，五案冒烟含真房 dry 预览 room 6→7734200） |
| dsh-bilibili-upload | ✅ 已吸收（2026-12-03） | lib/up.mjs：runBiliup spawn（windowsHide/超时 kill）+normalizePublishAt 三死线+normalizeTags/missionId/copyright+buildUploadArgs+parseUploadResult（BV/aid 正则）；box run 组 bili_upload 格子（冒烟 ARGS_OK/PARSE_OK/两 PAST 案/CHK_OK 全绿）；安全双闸：dryRun 默认 true + force 必填（比底模 onlySelf 兜底再严一档）；edit_archive/showArchive 降级不搬（改稿低频，走 biliup 原生命令更稳） |
| dsh-bilibili | 已吸收 | 匿名模式（Anonymous by default）：无凭证降级匿名搜索。落地两刀——①匿名 headers 姿势（批次1 换血已铺，lib/bili.mjs:27 三元跳过 Cookie）②-101/-111 人话指引（lib/net.mjs biliCodeReason：公开数据匿名可取、写操作指引 bili_login）。guarded/ASR 属 CLI 工具结构不强搬 |
| bilibili-subtitles | 已吸收 | 章节切分素材：仓库克隆不全（目录缺失），切分语义以 dstats.mjs 固定窗分桶实现；台词修顺待 debrief 链后续吸收 |
| dsh-bilibili-video-summary | 无实底 | 仓库为空壳（index.js 0 字节，仅 CHANGELOG/LICENSE），关键帧互校方法论无从提取，挂起待实底 |
| dsh-bili-interactor | ✅ 已吸收（2026-12-03） | SCAN_PROMPT 补「避开候选池已有/宁少勿滥」纪律句（index.js:1393）；seen 去重=候选池 bvid PRIMARY KEY 天然等价；互斥 12014/replyBackMax 降级不搬——写组全人工触发无自动回评循环，风险面不存在 |
| dsh-bili-jar | 已吸收 | 挑片信号「赞币藏/播放占比」落地：lib/bili.mjs engagementPct（pool.mjs:1190 公式）+ engagementScore（index.js:1171 权重 coin×2+fav×2+like×1）+ debrief 报告带 pct 字段。真片冒烟 {like:4.38,coin:0.78,fav:8.09} score 22.12。jar 的分位数闸/轴位人设库属其专属挑选管线，不强搬 |
| dsh-bili-eyes | 已吸收 | 弹幕三件套（parseDanmaku/normalizeDanmaku/danmakuStats→lib/dstats.mjs）+aiSummary（conclusion 签名接口→wbi/debrief）+SURF_NOTE 素材纪律句进 SCAN_PROMPT；P15 补 BRIEF_NOTE 半句（look.js:21「只看了简介别说得像看过一样」→index.js SCAN_PROMPT）；HSV 筛选随 danmaku-lite 已进；gate/auto-surf/QQ桥/inbox/seen-ups 降级不搬（人工触发闸覆盖/无挂机场景/宿主层/候选池等价）。P15 14 未盘模块终判：act(588 行自动行为台账)/engine(308 行 QQ 客服分类)/interact(368 行自动回评去重)/sticker(QQ 表情)/device(设备指纹)/update(自动更新)/url/feed(guard/inbox 守护)/origin(CLI 解析)/ffmpeg-fetch/asr-config/audience(isFriend 依赖其 friends 配置面) 全降级不搬——挂机/QQ桥/自动行为场景专属，bili-one 人工触发+候选池已覆盖 |
| dsh-bili-whale | 已吸收 | 调度底模（批次4 health.note）；P15 接口面终判：/x/dynamic/feed/=发动态（draw/upload_bfs+create/dyn，写组人工触发覆盖不发）；/x/msgfeed/reply 信箱聚合=能力面已被 MCP 桥 bili_replies/bili_atme 覆盖，降级不搬代码但**三条踩坑经验记档**（弃用 MCP 桥自研时的实现备忘）：①item.title 不总是新回复正文（多条同 title，正文在 source_content），须回读楼层 resolveLatestReply（parentRpid 匹配优先、退路取最后一条）②at 条目 root_id 恒 0，楼根要从 native_uri 的 comment_root_id 解析 ③翻页 cursor 回重叠数据（每条两遍）按 id 去重。/x/player/wbi/playurl 签名版更稳，bili-one 用非签名版记档待观察是否 412 |

### 降级不吸收
| 仓 | 理由 |
|---|---|
| bili-cli | CLI 面与 DSH 内置工具箱定位重叠 |
| dsh-bili-widget | 独立悬浮看片体验件，不属于分层工具箱；需要时做独立 companion 插件 |

### 非吸收来源（主人裁决）
sidebar-account、Balance-Whale-Widget：非 bili 系列，无权吸收。仅可作宿主环境「一致性」参照物提及，不作规格基准。

## 执行顺序（主人未反对则按此推）
① radio 规格实测对照修侧栏 → ② 匿名模式降级 → ③ jar 占比信号+interactor 三纪律 → ④ live 直播组（danmaku-lite 整套参考） → ⑤ upload（依赖 biliup 二进制）

底账时间：2026-12-03 · 依据：14 仓 README 实底核对 + 主人三点质疑（m02656/m02692）


## M4-③④ 裁决落账（2026-12-05，大肥鱼复核通过）

- **③ video-material.mjs（1520 行）不搬**：抽帧能力互补非缺位（storyboard=镜头切点智能帧已在跑 SB_HIT glm；extractFrames=定间隔全景格是另一种观看策略）；重复 4 项（yt-dlp/ffmpeg 定位、下载、doctor）各有现役等价；整仓搬拖 run/cleanup/scratchDir 闭包=并行链路。抽帧双轨（定间隔全景格）要不要加=主人拍板。
- **④ faster_whisper_asr.py（57 行）不搬**：ASR=独立 CLI 子进程面（vad_filter=False 本机坑注释在），与 lib/mcp.mjs 长驻 MCP 桥协议分叉=第二条 Python 协议面；模型数百 MB+CPU int8 推理分钟级超 bili_debrief maxMediaSeconds 预算；「无字幕视频语音内容」的正确位置=宿主层 ASR（storyboard 外挂先例同款）。pond 独有 asr.py 归 ④ 同结论。
- **⚠️ 媒体回收缺口（记死，与 lib/media.mjs 去留一并裁决）**：lib/watch.mjs:150 落点 `DSH_HOME/bili-one/media` 只进不出无回收策略（video-material cleanup:572 是等价实现，bilibili-subtitles 同款裁剪）；现状 glm 目录只有 128K 日志（链路没跑过几回），跑量上来会堆。主人拍板项。
- **likes.mjs（84 行）降级不搬**：写记账面（点赞/收藏事件 jsonl+2MB 轮转+countToday 额度防刷+撤销不返还额度）——自动互动场景专属；bili-one 写闸人工触发+uncertainWrites 账本（BILI-WRITEGUARD-V1）已覆盖等价安全语义。与 jar engagementPct 不重复（jar=读面占比挑片，likes=写面额度记账）。
- **verify.mjs（179 行）降级记档**：发评后公开性复核（/x/v2/reply/main+reply/reply 两只读接口查 rpid；✗ detail -400）——防「仅自己可见风控静默折叠+通知不推」。人工触发场景主人自判可见性，价值低；**「没查到≠没发出」措辞尺子已吸收**（错误文案一律「没查到」不写「没发出」，入 humanism 风格库同款纪律）。


## 裁决记录（2026-12-05 大肥鱼拍板，授权：主人「制作期拍板由 deepseek 进行」）

| # | 事项 | 裁决 | 依据 |
|---|------|------|------|
| 1 | media 归档+回收 | 不建归档；接回收；**lib/media.mjs 已删除** | 分析工具非收藏夹，下完看一次就走；DASH+ffmpeg 第二链与 yt-dlp 重复；回收落点唯一=vendor/watch/recycle.mjs 接 bili_watch 收尾（deleteMode 三档配置新增） |
| 2 | vendor 剩余 5 件 | 全留；只接 recycle（已接）；其余四件标「候选，未接」 | vendor 价值=与素材仓逐字节一致的血统凭证，删一件写一次偏离记录越删越乱；scene-hsv 不接 debrief（已走 storyboard 外挂，接了是第三条路） |
| 3 | 抽帧双轨 | 单轨只留 storyboard | extractFrames 定间隔只在画面几乎不动的素材有意义，那类本就没什么可看；storyboard --threshold 调低可近似 |
| 4 | 宿主层 ASR | 彻底搁置，不写提案 | bili_subtitle 覆盖大多数；faster-whisper 几百 MB+分钟级推理与「快」冲突。**需要时再议** |
| 5 | i18n 迁移 | 做，排最后一批 | 架构正确但非用户痛点；30+ 处散改易引回归；等功能收口冒烟有覆盖再动 |
| 6 | 注释体例 | 只统一文件头三行（是什么/为什么存在/谁调它） | 全 lib 统一是形式主义（40 文件无意义 diff）；头三行有真导航价值——lib 30 模块已补 12 个缺失头 |
| 7 | dutyCwd | 不吸收 | watch 长驻定时刷站架构需要；bili-one 按需调用无常驻会话；子代理 cwd 归 DSH 管，插件不伸手 |
| 8 | 账号卡内联兜底 | 无此物 | grep style= client.js = 0（BiliFooterChip 全 token 零内联）；提议方（我）旧记忆作废，确认于 2026-12-05 |

她三类不独自拍（先问主人）：删数据（退役归档/清历史）/对外发送（发 B 站的东西）/改 profile 或重启 3082（含部署副本退役 link 切换）。

### op 级冒烟（2026-12-06，验收线 1）——经 bili_* 真实调 handler 的实际返回
姿势：`.bak/20261206/op-smoke.mjs`（最小 ctx stub 跑 apply → 捕获 ctx.tools.register 的 boxSpec → 直接调 toolSpec().execute({op,...})，与宿主同一条 dispatch 路径；effect 不执行防定时器启动；NODE_OPTIONS= 前缀）。九 op 实际返回（全绿）：
- status (1ms)：谷时窗口内/ranToday 0/perDay 5/loggedIn true/mcp 已铺好/traffic 全字段（writeDayMax 30/writeHourMax 12/coolingFor 0）
- whoami (558ms)：{loggedIn:true, mid:1082891594, name:叶谙大人, level:6}——B 站账号真通
- live_status (99ms)：room 6→roomId 7734200「【预告】6号15点WRB vs WEG」开播/online 55297/attention 18142515（liveInfo 真通，刷新 12-03 模块级记录 online 88102）
- live_history (251ms)：{ok:true, room:'6', count:0, messages:[]}——房间未播返回空数组（已确认非缺陷：getJson 在 j.code!==0 时已返 ok:false，ok:true+count:0 只可能是 data 真空数组；房间 6 测时未开播）
- check (1ms)：{ok:false, why:'缺 text（要核实的正文）'}——参数校验路径（传了 kind+bvid 没传 text，命中 if 分支；功能面未测）
- upload (0ms)：{ok:false, error:'缺 biliupPath / videoPath / title'}——参数校验路径（传 E:/nonexistent.mp4 命中前置校验；功能面未测）
- watch (25.9s)：**全链真跑通**——yt-dlp bundle 下载 BV1PUWX69EDC.mp4→storyboard 24 剪切 8 帧 1 图 sheet；**cleanup:{mode:'recycle', removed:1, recycled:1, direct:0, failed:0}——P23b 回收接线（默认 recycle）真实生效实证**
- hot (10.8s)：20 条真榜单全字段（bvid/title/author/play/like/danmaku/reply/desc/duration/tname）
- danmaku (241ms)：5 条真弹幕（含「挺烧钱」等，命中正确视频）
- wiring-check（大肥鱼 12-06 新基线）：说明书声明 51|全树注册 51|[A][B][C][F][G]=0|[D] 0 待决+2 已知保留（locks/scene-hsv，裁决#2）|PASS exit=0
