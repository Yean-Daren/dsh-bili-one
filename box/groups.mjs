/**
 * box/groups.mjs —— 工具箱的「抽屉标签」
 * ============================================================================
 * 这个文件只干一件事：说清楚每个 op 属于哪一栏、一句话是干什么的。
 *
 * 想加新能力？两个地方，二选一：
 *   · 能力跟现有 op 同一栏   → 只在 OP_INFO 里加一行，别的都不用动
 *   · 能力自成一栏           → GROUPS 里加一栏 + OP_INFO 里指向它
 *
 * 没写进 OP_INFO 的 op 不会丢 —— registry 会把它收进「其它」栏并打一条日志，
 * 工具箱必须做到「加了看不见的东西比加了坏的更糟」这件事不成立。
 *
 * 2026-11-17 第二批：从 18 格扩到 38 格。新开两栏：
 *   【榜】B站给你的现成答案（热榜、热词、分区排行、推荐流）
 *   【信】别人对你做的事（未读、私信、回复、@和赞）
 * 这两栏跟【看】的区别是：看的对象不是某个 BV 号，而是「整个站」或「你自己」。
 * ============================================================================
 */

/** 抽屉顺序 = 这里的顺序。toolbox 说明里就按这个排。 */
export const GROUPS = [
  { key: 'read',  title: '看',   hint: '围绕一个视频/一个人，不写任何东西' },
  { key: 'rank',  title: '榜',   hint: '站级榜单和推荐流，不用给 BV 号' },
  { key: 'feed',  title: '信',   hint: '别人对你做的事：未读、私信、回复、@' },
  { key: 'live',  title: '播',   hint: '直播间：发弹幕（写，双闸）+ 看状态/弹幕快照（只读）' },
  { key: 'write', title: '发',   hint: '会真的发出去，有闸' },
  { key: 'mind',  title: '记',   hint: '留下痕迹：手账 / 记忆 / 人格' },
  { key: 'run',   title: '跑',   hint: '让调度器动起来' },
  { key: 'sys',   title: '账号', hint: '登录、状态、设置' },
]

/**
 * op → [抽屉, 一句话, 关键参数提示]
 * 第三项会出现在门面 description 里，帮模型判断「这个 op 我该给什么」。
 */
export const OP_INFO = {
  // ── 看 ────────────────────────────────────────────────────────────────
  debrief:       ['read',  '一条龙看懂一条视频', 'bvid（概要+字幕+弹幕热区+热评一次拿全）'],
  search:        ['read',  '搜视频',        'keyword / order / limit'],
  subtitle:      ['read',  '取字幕',        'bvid / page'],
  ai_summary:    ['read',  '官方AI总结',     'bvid'],
  comments:      ['read',  '读评论区',      'bvid / sort / limit'],
  audio:         ['read',  '取视频音轨直链',  'bvid / quality'],
  thread:        ['read',  '看楼中楼',      'bvid / rpid（不给就取热评第一条当根）'],
  danmaku:       ['read',  '读弹幕',        'bvid / num'],
  watch:         ['read',  '抽帧看画面',    'bvid / frames / detail'],
  cover:         ['read',  '看封面',        'bvid（返回落盘的缩略图路径）'],
  zones:         ['read',  '看分区',        '（无参数）'],
  uservideos:    ['read',  '看某人投过什么', 'uid / page / order'],
  dynamics:      ['read',  '看某人的动态流', 'uid / offset'],
  article:       ['read',  '看专栏文章全文/列表', 'id / mid / pn'],
  followings:    ['read',  '看关注/粉丝列表', 'mid / kind / pn'],
  favlists:      ['read',  '看我的收藏夹',  'uid'],
  favcontent:    ['read',  '看收藏夹里有什么', 'media_id / page'],
  fav_create:    ['write', '新建收藏夹',      'title / privacy'],
  history:       ['read',  '看观看历史', 'num / direction / max / viewAt'],
  source:        ['read',  '拉一条源材料原样详情', 'source_kind=bvid/dynamic/comment / id（comment 另带 bvid）'],
  crawl:         ['read',  '按关键词批量抓', 'keyword / max_videos / with_subtitles'],

  // ── 榜 ────────────────────────────────────────────────────────────────
  hot:           ['rank',  '热门视频',      'page'],
  recommend:     ['rank',  '首页推荐流',    'size（按你自己的画像推的）'],
  buzzwords:     ['rank',  '热门搜索词',    'page'],
  weekly:        ['rank',  '每周必看',      'week（0=最新）'],
  rank:          ['rank',  '分区排行',      'category / day'],

  // ── 播（底模 danmaku-lite 只读面；挂机/陪聊降级不搬，见 absorb-ledger）──
  live_status:   ['live',  '看直播间状态',   'room（房间号，长号短号都行）'],
  live:          ['live',  '给直播间发弹幕', 'room / msg / dryRun（默认 true 只预览）/ force（真发）——写操作双闸'],
  live_history:  ['live',  '弹幕快照',      'room / limit（最近一批弹幕，无监听）'],

  // ── 信 ────────────────────────────────────────────────────────────────
  inbox:         ['feed',  '未读消息总数',  '（无参数）'],
  dms:           ['feed',  '私信会话列表',  '（无参数）'],
  dmlog:         ['feed',  '某个会话的最近私信', 'uid / limit'],
  replies:       ['feed',  '谁回复了我',    '（无参数）'],
  atme:          ['feed',  '@ 我的和赞我的', '（无参数）'],
  guard:         ['feed',  '守护：筛出值得回的@/评论（水评广告滤掉）', 'bvid / scope / limit / whitelist'],
  circle_scan:   ['feed',  '圈地自萌：找 UP 主邀请大肥鱼的一级评论', 'bvid / num / order'],

  // ── 发 ────────────────────────────────────────────────────────────────
  reply:         ['write', '发评论',        'bvid / text / dryRun（只存草稿不发）/ draftId（发草稿）'],
  reply_draft:   ['write', '待审评论草稿',   'action=list/show/drop / draftId（只在本机，不碰 B 站）'],
  del:           ['write', '撤回自己的评论', 'bvid / rpid（只能删自己的）'],
  like_comment:  ['write', '给评论点赞/取消', 'bvid / rpid / action=like|unlike'],
  user_follow:   ['write', '关注/取关用户', 'uid / action=follow|unfollow'],
  triple:        ['write', '三连',          'bvid / mode'],
  favorite:      ['write', '收藏到收藏夹',  'bvid / folder（不给就用默认收藏夹）'],
  send_message:  ['write', '发私信',        'uid / text'],
  send_dynamic:  ['write', '发动态',        'text / images'],
  check:         ['write', '写前核实',      'kind=comment|dynamic / bvid / text（发之前先查一遍有没有发过）'],

  // ── 记 ────────────────────────────────────────────────────────────────
  note:          ['mind',  '看片手账',      'action=write|list / text（每天最多 2 篇）'],
  journal:       ['mind',  '手账读写（同源表）', 'read默认 / write / list（每天最多 2 篇）'],
  memory:        ['mind',  '长期记忆',      'action=list|set|delete / id / text'],
  persona:       ['mind',  '人格札记',      'action=read|revise|delete|rebuild / date'],
  import:        ['mind',  '把视频收进候选池', 'bvid / why（进 candidates，不进收藏夹）'],
  candidates:    ['mind',  '候选池（被动沉淀+主动收）', 'action=list|consume|stats / limit / bvid'],
  probe:         ['mind',  '探针问答（confirm/reject/defer/chat）→ 画像 overlay → 推荐重排', 'action=list|next|ask|answer / id / topic / question / verdict / note'],

  // ── 跑 ────────────────────────────────────────────────────────────────
  scan:          ['run',   '立刻刷一轮',    '（无参数）'],
  quota:         ['run',   '看还能写几次',  '（无参数，返回剩余额度与下次可写倒计时）'],
  notify:        ['run',   '推一句话出去',  'text / channel / level（通道在设置页选）'],
  upload:        ['run',   '投稿一个视频',  'biliupPath / videoPath / title / tag / tid / onlySelf / dryRun（dryRun 默认 true，真传要 force）'],

  // ── 账号 ──────────────────────────────────────────────────────────────
  whoami:        ['sys',   '看登录的是谁 / UID 解析成昵称',  'uid / mid（都省略 = 查登录账号；给 uid = 解析昵称）'],
  status:        ['sys',   '看当前状态',    '（无参数）'],
  login_start:   ['sys',   '开始扫码登录',  '（无参数，出二维码）'],
  login_poll:    ['sys',   '轮询扫码结果',  'key'],
  cookie_refresh: ['sys',  'Cookie 续期（refresh_token 换新凭证）', 'reason'],
  setup:         ['sys',   '装 Python 环境', '（无参数）'],
  config:        ['sys',   '读写设置',      'patch'],

  // ── 转写与读画面（2026-12-08 R-16/R-17 新增，此前漏登记）────────────────
  asr:           ['read',  '转成文字',      'bvid / lang（字幕空时兜底：远程 ASR 或本地 whisper）'],
  asr_ready:     ['sys',   '转写环境就绪没', '（无参数）'],
  ocr:           ['read',  '读画面里的字',  'bvid / at / timestamps / frames / strategy'],
  ocr_ready:     ['sys',   'OCR 环境就绪没', '（无参数）'],
  feedback:      ['write', '记一条反馈',    'bvid / action（like|dislike|skip|none）'],
  feedback_state:['read',  '看反馈状态',    'days（无感窗口天数，默认 14）'],

  // ── 播·直播 MCP（2026-12-08 R-19：vendor/bili-live/live_mcp.py 16 工具 + doctor）──
  // 旧 live_status/live/live_history 是 REST 直读面；这批走 live_mcp.py（放行名单+双闸）。
  live_info:      ['live', '看直播间状态+弹幕快照', 'room_id / history_size'],
  live_shot:      ['live', '抓直播间当前画面（落盘图片）', 'room_id'],
  live_feed:      ['live', '坐进直播间听一会儿',   'room_id / seconds(1~60) / max_items'],
  live_send:      ['live', '发直播间弹幕（写，reason+双闸）', 'reason / room_id / text / confirm'],
  live_log:       ['live', '读弹幕落盘日志',       'num / room_id'],
  live_allow:     ['live', '管放行名单（门禁）',   'action=list/add/remove / room_id / anchor'],
  live_request:   ['live', '向人申请进房间',       'room_id / reason / until_offline'],
  live_watching:  ['live', '我此刻在看的房间',     '（无参数）'],
  live_watch_start:   ['live', '给房间装「眼睛」收事件流', 'room_id / webhook / wake_cooldown'],
  live_watch_status:  ['live', '看「眼睛」状态',   'room_id（不填=全部）'],
  live_watch_stop:    ['live', '摘「眼睛」',       'room_id（不填=全部停）'],
  live_audio_start:   ['live', '给房间装「耳朵」转语音', 'room_id / model / device / window'],
  live_audio_stop:    ['live', '摘「耳朵」',       'room_id（不填=全部停）'],
  live_audio_status:  ['live', '看「耳朵」状态',   'room_id（不填=全部）'],
  live_transcript:['live', '读最近的语音转写',     'room_id / last'],
  highlights:     ['live', '查直播高光时间点',     'room_id / date / keyword / limit'],
  live_asr_probe: ['live', '语音环境体检',         '（无参数）'],
  live_doctor:    ['sys',  '直播链路体检',         '（无参数：脚本/凭证/16 工具注册数）'],
}

/** 兜底栏：没登记过的 op 落这儿。 */
export const FALLBACK_GROUP = { key: 'misc', title: '其它', hint: '还没归类的新能力' }

export function groupOf(op) {
  const info = OP_INFO[op]
  if (!info) return FALLBACK_GROUP.key
  return info[0]
}

export function briefOf(op) {
  const info = OP_INFO[op]
  return info ? info[1] : ''
}

export function needsOf(op) {
  const info = OP_INFO[op]
  return info ? info[2] : ''
}
