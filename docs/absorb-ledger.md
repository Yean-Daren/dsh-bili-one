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
