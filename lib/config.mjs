/**
 * lib/config.mjs —— 设置：一份真源 + 一层归一化
 * ============================================================================
 * 老实现最痛的地方：同时维护「apply 收到的 config 对象」「config.json」
 * 「DSH 设置页」三份真值，于是长出 loadCfg / clampPatch / 配置探针 / 迁移老配置
 * 一堆补丁。这里只留一条规矩：
 *
 *   framework settings 是唯一真源；config.json 只是它的快照缓存。
 *   读：settings → fallback config.json → defaults
 *   写：settings.update() 成功就不写文件；失败才落 config.json 兜底
 *
 * 字段全部 volatile：DSH 的 settings.update() 只认 volatile。
 * ============================================================================
 */
import { readJson, atomicWriteJson, parseWindow } from './state.mjs'

/** 默认值：所有字段的唯一定义处 */
export const DEFAULTS = {
  enabled: true,

  // --- 刷站 ---
  perDay: 5, // 每天最多刷几轮
  inboxWatchOn: false, // R-19：守评论区——每 inboxGapMin 分钟看一眼未读总数，比上次多就通知（不碰 tick 的 busy 闸）
  inboxGapMin: 30, // 守评论区检查间隔分钟
  perScan: 1, // 每轮挑几条
  gapMin: 180, // 两轮之间至少隔几分钟
  autoMode: 'valley', // manual / valley / always
  noon: true, // 中午窗口开关(时刻见 noonWindow)
  night: true, // 夜间窗口开关(时刻见 nightWindow)
  noonWindow: '12:00-14:00', // 中午谷时窗口 'HH:mm-HH:mm'，end<=start 视为跨零点
  nightWindow: '18:00-09:00', // 夜间谷时窗口，同上（旧两槽，兼容保留）
  windows: [], // 谷时时段列表 [{label,start,end,off}]；非空时接管 noon/night 两槽，空=走旧逻辑
  activeAccount: '', // 当前账号名；留空=旧行为直读 bili_credential.json
  minViews: 0,
  candMinViews: 10000,
  minAgeDays: 0,

  // --- 互动闸 ---
  autoComment: false, // 刷到后自动评论（含楼中楼回复）；「@ 主人」描述已删——本仓无 bili_comment，@ 逻辑从未实现（R23-4 顺带核查）
  mentionName: '', // 评论里 @ 谁
  commentPerRound: 1,
  commentStyles: '', // 评论口吻轮盘（每行一句；空=内置七句，矩阵 :123）
  guardWhitelist: '', // 守护筛选默认白名单（uid 空白/逗号分隔；空=不限）
  deepTalkLimit: 10, // 深聊审查：同人同视频来回聊满这么多轮就审一次（0 = 关）
  shownRounds: 5, // 重复抑制：推荐给过的片子，最近几轮内不再原样给（0 = 关）
  promptOverrides: '', // 六个提示词模板覆盖（JSON 文本 {scan,watch,guard,review,batchReply,duty}；空=全部内置）
  tripleMode: 'off', // off / like / coin / fav / like_fav / triple
  tripleCoin: 1,
  favAuto: false, // 刷完自动收藏本轮「值得看」的（走 runTriple 同一套写回闸）
  favAutoPerDay: 3, // 自动收藏每天最多几条（0=关）

  // --- 私信 ---
  dmMode: 'off', // off / only / both
  dmUid: 0,
  dmWatchOn: false, // 私信双向（矩阵 :103）：自动收私信并代回（默认关）
  dmPerDay: 2, // 私信代回每天最多几条
  dmGapMin: 5, // 两次私信轮询至少隔几分钟
  dmReplyStyle: '', // 私信代回说话风格
  draftWorkerOn: false, // 草稿队列 worker（矩阵 :356）：模型只产草稿、worker 定时代发（默认关）
  draftPerDay: 5, // 草稿 worker 每天最多代发几条
  draftGapMin: 5, // 两次草稿代发至少隔几分钟

  // --- 随叫随到 ---
  watchOn: false,
  watchDm: true,
  watchAt: true,
  watchInterval: 120,

  // --- 发动态 ---
  dynamicOn: false,
  dynamicPerDay: 3,
  dynamicGapMin: 10,
  dynamicAutoOn: false,
  dynamicTime: '20:00',

  // --- @ 我和回复 ---
  inboxOn: true,
  inboxOnceOnly: true,
  inboxMaxRemind: 2,
  inboxPerDay: 5,

  // --- 记忆 / 日记 ---
  memoryOn: true,
  memoryRefreshMin: 10,
  diaryOn: true,
  // 记性层（手账 / 记忆 / 人格札记）。关掉只是不再新增，已有的照样能读。
  humanityOn: true,
  diaryPrivateOn: true,
  shareOn: false,
  shareTimes: '07:00,11:00,13:00,15:00,17:00,19:00,21:00,23:00',
  shareGroups: [],

  // --- 报告 ---
  reportLevel: 'full', // full / brief / off

  // --- 看片回收 ---
  deleteMode: 'recycle', // permanent / recycle / smart（bili_watch 看完视频后的文件处置）——P23b（大肥鱼复核③）：默认 recycle，media/BVxxx.mp4 是用户明确点一次 debrief 的产物（用户产物语境，非中间产物）；permanent 留给人显式选

  // --- 子代理 ---
  subProvider: '',
  subModel: '',
  ownerName: '你',

  // --- 运行时 ---
  pythonPath: '', // 空 = 用本包 .venv
  ytdlpPath: '', // 空 = 自动找（~/.dsh/bin/yt-dlp.exe → PATH）
  watchFrames: 8, // 看片分镜抽几帧（越少越便宜，8 帧 ≈ 1 张图）
  watchDetail: 'low', // low / med / high —— 每格附多少字的文字索引
  dataDir: '', // 空 = ~/.dsh/bili-one
  asrPerDay: 10, // 本地 whisper 每日转写上限（0 = 不限；熔断只拦本地 B 路，参考 dsh-bili-pond transcribePerDay）

  /* ── 看片预算（从 dsh-bili-humanism 吸收，2026-11-17） ──────────────────
     那边有 21 项设置，去掉与这里同义的、去掉 legacy 别名，能落地的是这 5 项。 */
  maxMediaSeconds: 0, // 0 = 不限；>0 时超过这个时长的片子只看前 N 秒
  maxReadTokens: 600000, // 单条片子最多读多少字（humanism 同名同默认值）

  /* 写回开关：默认全关。关着时对应动作只能由本人当场喊、带 force 才发。 */
  enableFavoriteWrites: false,
  enableLikeWrites: false,
  enableCoinWrites: false,
  enableHistoryWrites: false,
  // 人类授权写入双层门控（矩阵 :359）：第二层授权书 JSON 的路径；留空 = 这层未启用（老行为不变）
  writePolicyPath: '',

  // 兴趣方向（吸收自 dsh-bili-jar 的兴趣轴，2026-12-08）
  // 今日页按这些关键词过滤推荐流；留空 = 不过滤（默认全看）
  interests: [],

  // 通知通道（吸收自 dsh-bili-whale 的 notify，2026-11-17）
  // 「看过的视频」tab 只在配了这个工作区路径的会话里显示（bili-scroll index.js:3010 session-scope 同款语义；留空=全部会话显示）
  workspace: '',
  notifyType: 'off',
  notifyUrl: '',
  notifyCmd: '',

  // 推荐理由（矩阵 :268 / :269）：直连 DeepSeek API 写「为什么推这条」；apiKey 留空回落宿主 llm
  explainOn: true,
  reasonStyle: '',
  apiKey: '',
  apiBase: 'https://api.deepseek.com',
  apiModel: 'deepseek-chat',
  dutyProfile: '',
  dutyModelProvider: '',
  dutyModelName: '',
  dutyMcpScript: '',
  dutyDshCli: '',
  // —— 值班自动调度（矩阵 :210，lib/duty-schedule.mjs）：默认关；开了以后 60s tick 过闸自动起一轮 ——
  dutyAuto: false,
  dutyPerDayMax: 0, // 今日已挑满这么多条就不再自动派值班（0 = 不看这条）
  dutyRunsPerDay: 0, // 每天最多自动值班几轮（0 = 不限）
  dutyGapMin: 60, // 两轮值班之间至少隔几分钟（最小 15）
  dutyValleyOnly: false, // 只在谷时窗口内自动值班
  dutyNoon: true, // 中午窗口（12:00-14:00，一天只排一轮）
  dutyNight: true, // 夜间窗口（18:00-09:00）
  // 心情半衰（矩阵 :319）
  moodHalfLifeHours: 6,
  moodTrigger: 70,
  moodRearm: 40,

  // 大肥鱼面板 XP（陪伴账本；原 lib/pond.mjs 写死，2026-12-22 参数化）
  xpStep: 200, // 升一级所需的 XP 步长（≥1，防除零）
  xpWatch: 10, // 看过一个视频的 XP
  xpReply: 5, // 回复一条评论的 XP
  xpDay: 20, // 跑过一天的 XP

  // 后台心跳 / 调度（原 index.js 与 lib/deadline.mjs 写死，2026-12-22 参数化）
  tickSec: 60, // 调度器 tick 间隔（秒，最小 5）
  tickBootSec: 8, // 启动后首跳延迟（秒，0 = 立刻）
  heartbeatMs: 250, // deadline 看门狗心跳间隔（毫秒）
  heartbeatLagFactor: 4, // 心跳间隔超过多少倍算卡
}

/**
 * 造 schema。为什么是函数不是常量：
 * schemastery 在桌面版 profile 里是 optional peer（autoInstallPeers:false ⇒ 永远不装），
 * 裸 import 会让整条插件不激活。所以由 index.js 从宿主要到 z，再传进来造。
 * z 拿不到时 Config 是 undefined —— 插件照常跑，只是设置页降级。
 */
export function makeConfig(Schemastery) {
  return Schemastery.object({
  enabled: Schemastery.boolean().default(DEFAULTS.enabled).description('启用这个插件').extra('volatile', true),

  perDay: Schemastery.natural().default(DEFAULTS.perDay).description('每天最多刷几轮').extra('volatile', true),
  perScan: Schemastery.natural().default(DEFAULTS.perScan).description('每轮挑几条').extra('volatile', true),
  gapMin: Schemastery.natural().default(DEFAULTS.gapMin).description('两轮之间至少隔几分钟').extra('volatile', true),
  autoMode: Schemastery.union(['manual', 'valley', 'always'])
    .default(DEFAULTS.autoMode)
    .description('manual 只手动 / valley 只在谷时 / always 全天')
    .extra('volatile', true),
  noon: Schemastery.boolean().default(DEFAULTS.noon).description('中午窗口开关（时刻见 noonWindow）').extra('volatile', true),
  night: Schemastery.boolean().default(DEFAULTS.night).description('夜间窗口开关（时刻见 nightWindow）').extra('volatile', true),
  noonWindow: Schemastery.string().default(DEFAULTS.noonWindow).description('中午谷时窗口 HH:mm-HH:mm（结束≤开始视为跨零点）').extra('volatile', true),
  nightWindow: Schemastery.string().default(DEFAULTS.nightWindow).description('夜间谷时窗口 HH:mm-HH:mm（结束≤开始视为跨零点）').extra('volatile', true),
  windows: Schemastery.array(Schemastery.object({
    label: Schemastery.string().default(''),
    start: Schemastery.string().default('12:00'),
    end: Schemastery.string().default('14:00'),
    off: Schemastery.boolean().default(false),
  })).default([]).description('谷时时段列表；非空时接管 noon/night，off=true 关闭该段，空数组=走旧两槽').extra('volatile', true),
  activeAccount: Schemastery.string().default(DEFAULTS.activeAccount).description('当前账号名（credentials/<名>.json；留空=旧行为直读 bili_credential.json）').extra('volatile', true),
  minViews: Schemastery.natural().default(DEFAULTS.minViews).description('播放量门槛').extra('volatile', true),
  candMinViews: Schemastery.natural().default(DEFAULTS.candMinViews).description('候选池被动沉淀的播放门槛').extra('volatile', true),
  minAgeDays: Schemastery.natural().default(DEFAULTS.minAgeDays).description('至少发布几天').extra('volatile', true),

  autoComment: Schemastery.boolean().default(DEFAULTS.autoComment).description('刷到后自动评论（含楼中楼回复）').extra('volatile', true),
  mentionName: Schemastery.string().default(DEFAULTS.mentionName).description('评论里 @ 谁').extra('volatile', true),
  guardWhitelist: Schemastery.string().default(DEFAULTS.guardWhitelist).description('守护筛选默认白名单（uid 空格/逗号分隔，空=不限）').extra('volatile', true),
  deepTalkLimit: Schemastery.natural().default(DEFAULTS.deepTalkLimit).description('深聊审查：同一个人同一视频来回聊满这么多轮就审一次（0=关）').extra('volatile', true),
  shownRounds: Schemastery.natural().default(DEFAULTS.shownRounds).description('重复抑制：最近几轮推荐给过的片子不再原样再给（0=关）').extra('volatile', true),
  promptOverrides: Schemastery.string().default(DEFAULTS.promptOverrides).description('六个提示词模板覆盖（JSON：scan/watch/guard/review/batchReply/duty；{{name}} 占位）').extra('volatile', true),
  commentPerRound: Schemastery.natural().default(DEFAULTS.commentPerRound).description('每轮评论几条').extra('volatile', true),
  commentStyles: Schemastery.string().default(DEFAULTS.commentStyles).description('评论口吻轮盘（每行一句；空=内置七句）').extra('volatile', true),
  tripleMode: Schemastery.union(['off', 'like', 'coin', 'fav', 'like_fav', 'triple'])
    .default(DEFAULTS.tripleMode)
    .description('三连模式').extra('volatile', true),
  tripleCoin: Schemastery.natural().default(DEFAULTS.tripleCoin).description('投币枚数 1–2').extra('volatile', true),
  favAuto: Schemastery.boolean().default(DEFAULTS.favAuto).description('刷完自动收藏本轮挑中的').extra('volatile', true),
  favAutoPerDay: Schemastery.natural().default(DEFAULTS.favAutoPerDay).description('自动收藏每天最多几条（0=关）').extra('volatile', true),

  dmMode: Schemastery.union(['off', 'only', 'both'])
    .default(DEFAULTS.dmMode)
    .description('私信投递：off 不发 / only 只私信 / both 评论+私信').extra('volatile', true),
  dmUid: Schemastery.natural().default(DEFAULTS.dmUid).description('私信发给谁').extra('volatile', true),
  dmWatchOn: Schemastery.boolean().default(DEFAULTS.dmWatchOn).description('私信双向：自动收私信并代回（默认关）').extra('volatile', true),
  dmPerDay: Schemastery.natural().default(DEFAULTS.dmPerDay).description('私信代回每天最多几条（0=关）').extra('volatile', true),
  dmGapMin: Schemastery.natural().default(DEFAULTS.dmGapMin).description('两次私信轮询至少隔几分钟（1–120）').extra('volatile', true),
  dmReplyStyle: Schemastery.string().default(DEFAULTS.dmReplyStyle).description('私信代回说话风格（空=默认短句）').extra('volatile', true),
  draftWorkerOn: Schemastery.boolean().default(DEFAULTS.draftWorkerOn).description('草稿队列 worker：模型只产草稿，worker 过双层节流代发（默认关）').extra('volatile', true),
  draftPerDay: Schemastery.natural().default(DEFAULTS.draftPerDay).description('草稿 worker 每天最多代发几条（0=关）').extra('volatile', true),
  draftGapMin: Schemastery.natural().default(DEFAULTS.draftGapMin).description('两次草稿代发至少隔几分钟（1–120）').extra('volatile', true),

  watchOn: Schemastery.boolean().default(DEFAULTS.watchOn).description('有人找我就马上说').extra('volatile', true),
  watchDm: Schemastery.boolean().default(DEFAULTS.watchDm).description('看私信').extra('volatile', true),
  watchAt: Schemastery.boolean().default(DEFAULTS.watchAt).description('看 @ 和回复').extra('volatile', true),
  watchInterval: Schemastery.natural().default(DEFAULTS.watchInterval).description('巡查间隔（秒，60–1800）').extra('volatile', true),
  asrPerDay: Schemastery.natural().default(DEFAULTS.asrPerDay).description('本地 ASR 每日转写上限（0 = 不限；到上限自动熔断）').extra('volatile', true),

  dynamicOn: Schemastery.boolean().default(DEFAULTS.dynamicOn).description('允许发公开动态').extra('volatile', true),
  dynamicPerDay: Schemastery.natural().default(DEFAULTS.dynamicPerDay).description('每天几条动态（1–10）').extra('volatile', true),
  dynamicGapMin: Schemastery.natural().default(DEFAULTS.dynamicGapMin).description('两条动态隔几分钟（1–720）').extra('volatile', true),
  dynamicAutoOn: Schemastery.boolean().default(DEFAULTS.dynamicAutoOn).description('到点自动发动态（3 小时窗，一天一次）').extra('volatile', true),
  dynamicTime: Schemastery.string().default(DEFAULTS.dynamicTime).description('发动态的起点 HH:MM（之后 3 小时窗内派一次）').extra('volatile', true),

  inboxOn: Schemastery.boolean().default(DEFAULTS.inboxOn).description('看 @ 和回复').extra('volatile', true),
  inboxOnceOnly: Schemastery.boolean().default(DEFAULTS.inboxOnceOnly).description('同一人只提醒一次').extra('volatile', true),
  inboxMaxRemind: Schemastery.natural().default(DEFAULTS.inboxMaxRemind).description('同一人最多提醒几次').extra('volatile', true),
  inboxPerDay: Schemastery.natural().default(DEFAULTS.inboxPerDay).description('每天看几次').extra('volatile', true),

  memoryOn: Schemastery.boolean().default(DEFAULTS.memoryOn).description('记 B站 记忆（兴趣画像 + 检索）').extra('volatile', true),
  memoryRefreshMin: Schemastery.natural().default(DEFAULTS.memoryRefreshMin).description('记忆刷新的分钟间隔').extra('volatile', true),
  diaryOn: Schemastery.boolean().default(DEFAULTS.diaryOn).description('写公开日记').extra('volatile', true),
  humanityOn: Schemastery.boolean().default(DEFAULTS.humanityOn).description('记性层：手账 / 记忆 / 人格札记（关掉只是不再新增）').extra('volatile', true),
  diaryPrivateOn: Schemastery.boolean().default(DEFAULTS.diaryPrivateOn).description('写私密日记').extra('volatile', true),
  shareOn: Schemastery.boolean().default(DEFAULTS.shareOn).description('定时分享（需要记忆里有素材）').extra('volatile', true),
  shareTimes: Schemastery.string().default(DEFAULTS.shareTimes).description('定时分享的时间点，逗号分隔').extra('volatile', true),
  shareGroups: Schemastery.array(Schemastery.natural()).default(DEFAULTS.shareGroups).description('定时分享发给哪些群').extra('volatile', true),
  // 兴趣方向：不给 .max() —— pond 的教训是 schema 校验不过会让 cordis 拒收整条插件，
  // 上限交给 normalize 里 slice(0, 20) 钳，设置页不做硬限制。
  interests: Schemastery.array(Schemastery.string()).default([]).description('兴趣方向（今日页按这些关键词过滤推荐流，留空=不过滤）').extra('volatile', true),

  reportLevel: Schemastery.union(['full', 'brief', 'off'])
    .default(DEFAULTS.reportLevel)
    .description('报告详细程度').extra('volatile', true),

  deleteMode: Schemastery.union(['permanent', 'recycle', 'smart'])
    .default(DEFAULTS.deleteMode)
    .description('看片后视频文件处置：permanent 直删 / recycle 进回收站 / smart 重要文件进回收站其余直删').extra('volatile', true),

  subProvider: Schemastery.string().default(DEFAULTS.subProvider).description('刷站子代理的 provider（空 = 跟随当前）').extra('volatile', true),
  subModel: Schemastery.string().default(DEFAULTS.subModel).description('刷站子代理的模型（空 = 跟随当前）').extra('volatile', true),
  ownerName: Schemastery.string().default(DEFAULTS.ownerName).description('称呼主人什么').extra('volatile', true),

  pythonPath: Schemastery.string().default(DEFAULTS.pythonPath).description('Python 路径（空 = 用包内 .venv）').extra('volatile', true),
  ytdlpPath: Schemastery.string().default(DEFAULTS.ytdlpPath).description('yt-dlp 路径（空 = 自动找 ~/.dsh/bin 或 PATH）').extra('volatile', true),
  watchFrames: Schemastery.number().default(DEFAULTS.watchFrames).description('看片分镜抽几帧（8 帧 ≈ 1 张图）').extra('volatile', true),
  watchDetail: Schemastery.string().default(DEFAULTS.watchDetail).description('分镜文字索引密度：low / med / high').extra('volatile', true),
  dataDir: Schemastery.string().default(DEFAULTS.dataDir).description('数据目录（空 = ~/.dsh/bili-one）').extra('volatile', true),

  maxMediaSeconds: Schemastery.natural().default(DEFAULTS.maxMediaSeconds).description('看片时长上限（秒，0 = 不限）').extra('volatile', true),
  maxReadTokens: Schemastery.natural().default(DEFAULTS.maxReadTokens).description('单条片子最多读多少字').extra('volatile', true),
  enableFavoriteWrites: Schemastery.boolean().default(DEFAULTS.enableFavoriteWrites).description('允许自动收藏（关着时只能手动带 force）').extra('volatile', true),
  enableLikeWrites: Schemastery.boolean().default(DEFAULTS.enableLikeWrites).description('允许自动点赞').extra('volatile', true),
  enableCoinWrites: Schemastery.boolean().default(DEFAULTS.enableCoinWrites).description('允许自动投币（会真花硬币）').extra('volatile', true),
  enableHistoryWrites: Schemastery.boolean().default(DEFAULTS.enableHistoryWrites).description('允许自动写观看历史').extra('volatile', true),
  writePolicyPath: Schemastery.string().default(DEFAULTS.writePolicyPath).description('人类授权写入：授权书 JSON 路径（留空 = 不启用第二层门控）').extra('volatile', true),

  workspace: Schemastery.string().default('').description('「看过的视频」tab 限定工作区：填工作区路径（如 E:/Workarea/labs）后，tab 只在该工作区的会话里显示；留空=所有会话都显示').extra('volatile', true),
  notifyType: Schemastery.union([
    Schemastery.const('off'),
    Schemastery.const('stdout'),
    Schemastery.const('file'),
    Schemastery.const('webhook'),
    Schemastery.const('command'),
  ]).default(DEFAULTS.notifyType).description('通知往哪送：off 不发 / stdout 写日志 / file 落 notify.log / webhook 发 URL / command 跑命令').extra('volatile', true),
  notifyUrl: Schemastery.string().default(DEFAULTS.notifyUrl).description('webhook 地址').extra('volatile', true),
  notifyCmd: Schemastery.string().default(DEFAULTS.notifyCmd).description('本地命令，正文会从 stdin 进去；写 {text} 就原地替换').extra('volatile', true),
  explainOn: Schemastery.boolean().default(DEFAULTS.explainOn).description('给推荐片单写「为什么推这条」的理由（/explain）').extra('volatile', true),
  reasonStyle: Schemastery.string().default(DEFAULTS.reasonStyle).description('推荐理由的语气与风格（留空 = 默认）').extra('volatile', true),
  apiKey: Schemastery.string().default(DEFAULTS.apiKey).description('DeepSeek API key（留空 = 回落宿主当前模型）').extra('volatile', true),
  apiBase: Schemastery.string().default(DEFAULTS.apiBase).description('DeepSeek API 地址（OpenAI 兼容）').extra('volatile', true),
  apiModel: Schemastery.string().default(DEFAULTS.apiModel).description('DeepSeek 模型名').extra('volatile', true),
  dutyProfile: Schemastery.string().default(DEFAULTS.dutyProfile).description('值班子进程用的 DSH profile（留空 = 值班专用 bili-duty）').extra('volatile', true),
  dutyModelProvider: Schemastery.string().default(DEFAULTS.dutyModelProvider).description('值班模型 provider（与 dutyModelName 同时填才生效）').extra('volatile', true),
  dutyModelName: Schemastery.string().default(DEFAULTS.dutyModelName).description('值班模型名').extra('volatile', true),
  dutyMcpScript: Schemastery.string().default(DEFAULTS.dutyMcpScript).description('值班 MCP 脚本路径（留空不挂 MCP）').extra('volatile', true),
  dutyDshCli: Schemastery.string().default(DEFAULTS.dutyDshCli).description('DSH CLI 的 lib/bin.js 路径（留空自动找）').extra('volatile', true),
  dutyAuto: Schemastery.boolean().default(DEFAULTS.dutyAuto).description('自动值班总开关（60s tick 过闸后自动起一轮）').extra('volatile', true),
  dutyPerDayMax: Schemastery.natural().default(DEFAULTS.dutyPerDayMax).description('今日已挑满这么多条就不再自动派值班（0 = 不看这条）').extra('volatile', true),
  dutyRunsPerDay: Schemastery.natural().default(DEFAULTS.dutyRunsPerDay).description('每天最多自动值班几轮（0 = 不限）').extra('volatile', true),
  dutyGapMin: Schemastery.natural().default(DEFAULTS.dutyGapMin).description('两轮值班之间至少隔几分钟（最小 15，默认 60）').extra('volatile', true),
  dutyValleyOnly: Schemastery.boolean().default(DEFAULTS.dutyValleyOnly).description('只在谷时窗口内自动值班').extra('volatile', true),
  dutyNoon: Schemastery.boolean().default(DEFAULTS.dutyNoon).description('中午窗口开（12:00-14:00，一天只排一轮）').extra('volatile', true),
  dutyNight: Schemastery.boolean().default(DEFAULTS.dutyNight).description('夜间窗口开（18:00-09:00）').extra('volatile', true),
  moodHalfLifeHours: Schemastery.number().default(DEFAULTS.moodHalfLifeHours).description('心情半衰小时数（矩阵 :319）').extra('volatile', true),
  moodTrigger: Schemastery.number().default(DEFAULTS.moodTrigger).description('心情有效值触发阈值 0-100').extra('volatile', true),
  moodRearm: Schemastery.number().default(DEFAULTS.moodRearm).description('触发后掉回该值以下重新上膛').extra('volatile', true),
  xpStep: Schemastery.natural().default(DEFAULTS.xpStep).description('大肥鱼面板 XP：每升一级所需步长（≥1）').extra('volatile', true),
  xpWatch: Schemastery.natural().default(DEFAULTS.xpWatch).description('大肥鱼面板 XP：看过一个视频加多少').extra('volatile', true),
  xpReply: Schemastery.natural().default(DEFAULTS.xpReply).description('大肥鱼面板 XP：回复一条评论加多少').extra('volatile', true),
  xpDay: Schemastery.natural().default(DEFAULTS.xpDay).description('大肥鱼面板 XP：跑过一天加多少').extra('volatile', true),
  tickSec: Schemastery.natural().default(DEFAULTS.tickSec).description('调度器 tick 间隔秒（默认 60，最小 5）').extra('volatile', true),
  tickBootSec: Schemastery.natural().default(DEFAULTS.tickBootSec).description('启动后首跳延迟秒（默认 8，0=立刻）').extra('volatile', true),
  heartbeatMs: Schemastery.natural().default(DEFAULTS.heartbeatMs).description('deadline 看门狗心跳间隔毫秒（默认 250）').extra('volatile', true),
  heartbeatLagFactor: Schemastery.natural().default(DEFAULTS.heartbeatLagFactor).description('心跳间隔超过多少倍算卡（默认 4）').extra('volatile', true),
  })
}

// ---------------------------------------------------------------------------
// 钳制：把越界的值拉回来（老 clampPatch 的等价物，但集中一处、只在读时做）
// ---------------------------------------------------------------------------
function clampInt(v, lo, hi, dflt) {
  const n = Math.trunc(Number(v))
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, n))
}

export function normalize(raw = {}) {
  const c = { ...DEFAULTS }
  for (const k of Object.keys(DEFAULTS)) {
    const v = raw[k]
    if (v === undefined || v === null || v === '') continue
    // ⚠️ 宿主传进来的 config 里，没填的字段是**空对象 {}**（Schemastery 的空默认值）。
    //    它既不是 undefined 也不是 ''，一路穿下来会把 boolean 开关全部变成 truthy ——
    //    自动评论、发动态这些安全闸就是这么失效的。所以按默认值的类型严格验货。
    const def = DEFAULTS[k]
    if (Array.isArray(def) ? !Array.isArray(v) : typeof v !== typeof def) continue
    c[k] = v
  }
  c.perDay = clampInt(c.perDay, 0, 50, DEFAULTS.perDay)
  c.perScan = clampInt(c.perScan, 1, 10, DEFAULTS.perScan)
  c.gapMin = clampInt(c.gapMin, 5, 720, DEFAULTS.gapMin)
  c.minViews = clampInt(c.minViews, 0, 10_000_000, 0)
  c.candMinViews = clampInt(c.candMinViews, 0, 10_000_000, 10000)
  c.minAgeDays = clampInt(c.minAgeDays, 0, 3650, 0)
  c.commentPerRound = clampInt(c.commentPerRound, 0, 20, DEFAULTS.commentPerRound)
  c.commentStyles = String(c.commentStyles ?? '').trim().slice(0, 2000)
  c.guardWhitelist = String(c.guardWhitelist ?? '').trim().slice(0, 500)
  c.deepTalkLimit = clampInt(c.deepTalkLimit, 0, 100, DEFAULTS.deepTalkLimit)
  c.shownRounds = clampInt(c.shownRounds, 0, 50, DEFAULTS.shownRounds)
  c.writePolicyPath = String(c.writePolicyPath ?? '').trim().slice(0, 500)
  c.reasonStyle = String(c.reasonStyle ?? '').trim().slice(0, 1500)
  c.apiKey = String(c.apiKey ?? '').trim().slice(0, 500)
  c.apiBase = String(c.apiBase ?? '').trim().slice(0, 500) || DEFAULTS.apiBase
  c.apiModel = String(c.apiModel ?? '').trim().slice(0, 200) || DEFAULTS.apiModel
  c.dutyProfile = String(c.dutyProfile ?? '').trim().slice(0, 120)
  c.dutyModelProvider = String(c.dutyModelProvider ?? '').trim().slice(0, 120)
  c.dutyModelName = String(c.dutyModelName ?? '').trim().slice(0, 200)
  c.dutyMcpScript = String(c.dutyMcpScript ?? '').trim().slice(0, 500)
  c.dutyDshCli = String(c.dutyDshCli ?? '').trim().slice(0, 500)
  c.tripleCoin = clampInt(c.tripleCoin, 1, 2, 1)
  c.dmUid = clampInt(c.dmUid, 0, Number.MAX_SAFE_INTEGER, 0)
  c.watchInterval = clampInt(c.watchInterval, 60, 1800, DEFAULTS.watchInterval)
  c.asrPerDay = clampInt(c.asrPerDay, 0, 100, DEFAULTS.asrPerDay)
  c.dynamicPerDay = clampInt(c.dynamicPerDay, 1, 10, DEFAULTS.dynamicPerDay)
  c.dynamicGapMin = clampInt(c.dynamicGapMin, 1, 720, DEFAULTS.dynamicGapMin)
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(c.dynamicTime ?? '').trim())) c.dynamicTime = DEFAULTS.dynamicTime
  else c.dynamicTime = String(c.dynamicTime).trim()
  c.inboxMaxRemind = clampInt(c.inboxMaxRemind, 1, 20, DEFAULTS.inboxMaxRemind)
  c.inboxPerDay = clampInt(c.inboxPerDay, 0, 50, DEFAULTS.inboxPerDay)
  c.memoryRefreshMin = clampInt(c.memoryRefreshMin, 1, 60, DEFAULTS.memoryRefreshMin)
  if (!Array.isArray(c.shareGroups)) {
    c.shareGroups = String(c.shareGroups || '')
      .split(/[,\s]+/)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n > 0)
  }
  c.autoMode = ['manual', 'valley', 'always'].includes(c.autoMode) ? c.autoMode : 'valley'
  c.dmMode = ['off', 'only', 'both'].includes(c.dmMode) ? c.dmMode : 'off'
  c.dmPerDay = clampInt(c.dmPerDay, 0, 50, DEFAULTS.dmPerDay)
  c.dmGapMin = clampInt(c.dmGapMin, 1, 120, DEFAULTS.dmGapMin)
  c.dmReplyStyle = String(c.dmReplyStyle ?? '').trim().slice(0, 200)
  c.dmWatchOn = !!c.dmWatchOn
  c.draftWorkerOn = !!c.draftWorkerOn
  c.draftPerDay = clampInt(c.draftPerDay, 0, 50, DEFAULTS.draftPerDay)
  c.draftGapMin = clampInt(c.draftGapMin, 1, 120, DEFAULTS.draftGapMin)
  c.reportLevel = ['full', 'brief', 'off'].includes(c.reportLevel) ? c.reportLevel : 'full'
  if (!['off', 'like', 'coin', 'fav', 'like_fav', 'triple'].includes(c.tripleMode)) c.tripleMode = 'off'
  c.favAutoPerDay = clampInt(c.favAutoPerDay, 0, 50, DEFAULTS.favAutoPerDay)
  // 谷时窗口串：不合法就回退默认（state.mjs valleyWindows 里还有一层兜底，这里是第一道）
  c.noonWindow = parseWindow(c.noonWindow) ? c.noonWindow : DEFAULTS.noonWindow
  c.nightWindow = parseWindow(c.nightWindow) ? c.nightWindow : DEFAULTS.nightWindow
  // 谷时时段列表：非法行丢弃，时间串不合法回退该行默认，最多 12 段
  if (Array.isArray(c.windows)) {
    c.windows = c.windows
      .filter((x) => x && typeof x === 'object')
      .slice(0, 12)
      .map((x, i) => {
        const p = parseWindow(`${x.start ?? ''}-${x.end ?? ''}`)
        return {
          label: String(x.label ?? '').trim().slice(0, 20) || `时段 ${i + 1}`,
          start: p ? p.start : '12:00',
          end: p ? p.end : '14:00',
          // R23-2：file-fallback 路径不走宿主 schema，前端字符串 'true' 会判 false。
          // 只放行 true/'true'/1 三形态；Boolean('false')===true 是更坏的坑，不用。
          off: x.off === true || x.off === 'true' || x.off === 1,
        }
      })
  } else c.windows = []

  // 兴趣方向：非数组回退空；每条 trim、去空、去重、单条 ≤ 12 字、最多 20 条。
  // 上限只在这里钳，schema 里不写 .max() —— 见上面 interests 那行注释。
  if (Array.isArray(c.interests)) {
    c.interests = Array.from(
      new Set(
        c.interests
          .filter((x) => typeof x === 'string')
          .map((x) => x.trim().slice(0, 12))
          .filter(Boolean),
      ),
    ).slice(0, 20)
  } else c.interests = []
  c.dutyPerDayMax = clampInt(c.dutyPerDayMax, 0, 1000, DEFAULTS.dutyPerDayMax)
  c.dutyRunsPerDay = clampInt(c.dutyRunsPerDay, 0, 200, DEFAULTS.dutyRunsPerDay)
  c.dutyGapMin = clampInt(c.dutyGapMin, 15, 1440, DEFAULTS.dutyGapMin)
  // 大肥鱼面板 XP：step 最小 1（防除零），其余 0 表示该项不计分，上限防刷爆
  c.xpStep = clampInt(c.xpStep, 1, 100000, DEFAULTS.xpStep)
  c.xpWatch = clampInt(c.xpWatch, 0, 10000, DEFAULTS.xpWatch)
  c.xpReply = clampInt(c.xpReply, 0, 10000, DEFAULTS.xpReply)
  c.xpDay = clampInt(c.xpDay, 0, 10000, DEFAULTS.xpDay)
  c.tickSec = clampInt(c.tickSec, 5, 3600, DEFAULTS.tickSec)
  c.tickBootSec = clampInt(c.tickBootSec, 0, 300, DEFAULTS.tickBootSec)
  c.heartbeatMs = clampInt(c.heartbeatMs, 50, 5000, DEFAULTS.heartbeatMs)
  c.heartbeatLagFactor = clampInt(c.heartbeatLagFactor, 2, 50, DEFAULTS.heartbeatLagFactor)
  return c
}

/**
 * 读配置：settings（真源）→ config.json（快照）→ DEFAULTS
 * @param {object} settings  DSH 的 ctx.settings 包装（可能为 undefined）
 * @param {string} configFile
 */
export function loadConfig(settings, configFile) {
  const snapshot = readJson(configFile, {}) || {}
  const fromSettings = settings?.get?.() ?? {}
  return normalize({ ...snapshot, ...fromSettings })
}

/**
 * 写配置：先试 settings.update，失败才落文件兜底。
 * @returns {{ ok: boolean, persistedTo: 'settings'|'file', error?: string }}
 */
export async function saveConfig(settings, configFile, patch) {
  const clean = patch // 只存 patch，不存全量（v0.4.3 审计#10：原恒等三元 normalize 结果被丢弃，纯死代码）
  try {
    if (settings?.update) {
      await settings.update(clean)
      // 顺手把快照也刷一遍，方便排查时直接看文件
      try {
        atomicWriteJson(configFile, loadConfig(settings, configFile))
      } catch {
        /* 快照写失败不影响真源 */
      }
      return { ok: true, persistedTo: 'settings' }
    }
  } catch (e) {
    const err = e?.message ?? String(e)
    try {
      atomicWriteJson(configFile, { ...(readJson(configFile, {}) || {}), ...clean, _本地优先: Object.keys(clean) })
    } catch {
      /* ignore */
    }
    return { ok: false, persistedTo: 'file', error: err }
  }
  try {
    atomicWriteJson(configFile, { ...(readJson(configFile, {}) || {}), ...clean, _本地优先: Object.keys(clean) })
    return { ok: true, persistedTo: 'file' }
  } catch (e) {
    return { ok: false, persistedTo: 'file', error: e?.message ?? String(e) }
  }
}
