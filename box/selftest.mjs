/**
 * box/selftest.mjs —— 箱子的自检
 * 跑法：node box/selftest.mjs
 * 干什么：不连宿主、不碰网络，只验证「登记 → 说明书 → 路由」这条链是通的。
 * 每次往箱子里加东西之后跑一遍，比等重启看日志快。
 */
import { createBox, BOX_NAME } from './registry.mjs'

const logs = []
const box = createBox({ log: (m) => logs.push(m) })

// 真实存在的 18 格，参数照着原工具粗略给一份，够验说明书生成
const REAL = [
  ['bili_note', '手账', { action: { type: 'string', description: 'write|list' }, text: { type: 'string', description: '正文' } }],
  ['bili_memory', '记忆', { action: { type: 'string', description: 'list|set|delete' }, id: { type: 'string', description: '条目标识' } }],
  ['bili_persona', '人格札记', { action: { type: 'string', description: 'read|revise|delete|rebuild' }, date: { type: 'string', description: '哪一天' } }],
  ['bili_whoami', '是谁', {}],
  ['bili_search', '搜视频', { keyword: { type: 'string', description: '关键词' }, limit: { type: 'number', description: '几条' } }],
  ['bili_subtitle', '字幕', { bvid: { type: 'string', description: 'BV号' }, page: { type: 'number', description: '第几P' } }],
  ['bili_watch', '看画面', { bvid: { type: 'string', description: 'BV号' }, frames: { type: 'number', description: '抽几帧' } }],
  ['bili_comments', '评论', { bvid: { type: 'string', description: 'BV号' }, sort: { type: 'string', description: '排序' } }],
  ['bili_reply', '发评论', { bvid: { type: 'string', description: 'BV号' }, text: { type: 'string', description: '评论正文' }, force: { type: 'boolean', description: '当场放行' } }],
  ['bili_triple', '三连', { bvid: { type: 'string', description: 'BV号' }, mode: { type: 'string', description: '三连方式' } }],
  ['bili_send_message', '私信', { uid: { type: 'string', description: '收件人' }, text: { type: 'string', description: '内容' } }],
  ['bili_send_dynamic', '发动态', { text: { type: 'string', description: '内容' } }],
  ['bili_status', '状态', {}],
  ['bili_login_start', '扫码', {}],
  ['bili_login_poll', '轮询', { key: { type: 'string', description: '扫码 key' } }],
  ['bili_setup', '装环境', {}],
  ['bili_config', '设置', { patch: { type: 'object', description: '要改的字段' } }],
  ['bili_check', '写前核实', { kind: { type: 'string', description: '查什么' }, bvid: { type: 'string', description: 'BV号' }, text: { type: 'string', description: '正文' } }],
  ['bili_favorite', '收藏到收藏夹', { bvid: { type: 'string', description: 'BV号' }, folder: { type: 'number', description: '收藏夹' } }],
  ['bili_quota', '看额度', {}],
  ['bili_notify', '推一句话', { text: { type: 'string', description: '内容' }, channel: { type: 'string', description: '通道' } }],
  ['bili_scan', '刷一轮', {}],

  // ── 第二批（2026-11-17）：把 Python 侧车里的抽屉接出来 ──────────────────
  ['bili_danmaku', '弹幕', { bvid: { type: 'string', description: 'BV号' }, num: { type: 'number', description: '几条' } }],
  ['bili_crawl', '批量抓', { keyword: { type: 'string', description: '关键词' }, withSubtitles: { type: 'boolean', description: '连字幕一起' } }],
  ['bili_zones', '分区', {}],
  ['bili_uservideos', '某人投稿', { uid: { type: 'number', description: 'uid' }, order: { type: 'string', description: '排序' } }],
  ['bili_favlists', '收藏夹', { uid: { type: 'number', description: '谁的' } }],
  ['bili_favcontent', '收藏夹内容', { mediaId: { type: 'number', description: '收藏夹 id' } }],
  ['bili_history', '观看历史', { num: { type: 'number', description: '几条' }, direction: { type: 'string', description: '往新/往旧' } }],
  ['bili_hot', '热榜', { page: { type: 'number', description: '第几页' } }],
  ['bili_recommend', '推荐流', { size: { type: 'number', description: '几条' } }],
  ['bili_buzzwords', '热词', { page: { type: 'number', description: '第几页' } }],
  ['bili_weekly', '每周必看', { week: { type: 'number', description: '第几周' } }],
  ['bili_rank', '分区榜', { category: { type: 'string', description: '分区' }, day: { type: 'number', description: '3 或 7' } }],
  ['bili_inbox', '未读', {}],
  ['bili_dms', '私信会话', { size: { type: 'number', description: '几个' } }],
  ['bili_dmlog', '会话私信', { uid: { type: 'number', description: 'talker_id' }, pages: { type: 'number', description: '翻几页' } }],
  ['bili_replies', '谁回我', {}],
  ['bili_atme', '@ 我和赞', {}],

  // ── 第三批（2026-11-17）：从 whale / scroll 吸收的编排三件 ───────────────
  ['bili_debrief', '一条龙看懂', { bvid: { type: 'string', description: 'BV号' }, top: { type: 'number', description: '热评几条' }, frames: { type: 'number', description: '抽几帧' } }],
  ['bili_thread', '楼中楼', { bvid: { type: 'string', description: 'BV号' }, rpid: { type: 'number', description: '根评论 id' } }],
  ['bili_cover', '封面', { bvid: { type: 'string', description: 'BV号' }, force: { type: 'boolean', description: '重新下' } }],
  ['bili_journal', '手账读写', { action: { type: 'string', description: 'read/write/list' }, limit: { type: 'number', description: '篇数' }, text: { type: 'string', description: '正文' } }],
  ['bili_source', '源详情', { source_kind: { type: 'string', description: 'bvid/dynamic/comment' }, id: { type: 'string', description: '对象id' } }],
]

for (const [name, desc, parameters] of REAL) {
  box.add({ name, description: desc, parameters, execute: async (a) => ({ ok: true, got: a }) })
}

let fail = 0
const check = (label, ok, extra = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${extra ? ` — ${extra}` : ''}`)
  if (!ok) fail++
}

const spec = box.toolSpec()

// 44 是这份自检自己 add 的夹具数量，不是产品规模（产品当前 76 个 op）。
check('夹具 op 数量 = 44', box.size === 44, `实际 ${box.size}`)
check('工具名正确', spec.name === BOX_NAME, spec.name)
check('op 是必填参数', spec.parameters.op?.required === true)

// 说明书里 18 个 op 一个都不能漏
const missing = box.list().filter((op) => !spec.description.includes(op))
check('说明书覆盖全部 op', missing.length === 0, missing.length ? `漏了 ${missing.join(',')}` : '')

// 抽屉标签都出现了
for (const tag of ['【看】【榜】【信】【发】【记】【跑】【账号】'.match(/【[^】]+】/g) ?? []].flat()) {
  check(`抽屉 ${tag} 在说明书里`, spec.description.includes(tag))
}

// 参数摊平
const pkeys = Object.keys(spec.parameters).filter((k) => k !== 'op')
check('参数表已摊平', pkeys.length > 5, `${pkeys.length} 个`)
check('参数带归属标记', /格共用/.test(spec.parameters.bvid?.description ?? '') || spec.parameters.bvid?.description?.includes('[bili_'), spec.parameters.bvid?.description ?? '无')

// 路由
const r1 = await spec.execute({ op: 'search', keyword: '雨世界' })
check('op 路由通', r1?.ok === true, JSON.stringify(r1))
const r2 = await spec.execute({ op: 'help' })
check('help 有抽屉', Object.keys(r2?.抽屉 ?? {}).length > 0, Object.keys(r2?.抽屉 ?? {}).join('/'))
const r3 = await spec.execute({ op: '不存在的动作' })
check('错 op 会给出可选清单', r3?.ok === false && (Array.isArray(r3?.是不是要) || Object.keys(r3?.抽屉 ?? {}).length > 0), r3?.why ?? '')
const r4 = await spec.execute({})
check('空 op 会被拦', r4?.ok === false, r4?.why ?? '')

// 外部接入口
box.attach({ op: 'fromscroll', source: 'dsh-bili-scroll', brief: '外部接进来的新格子', parameters: { bvid: { type: 'string', description: 'BV号' } }, execute: async () => ({ ok: true, from: 'scroll' }) })
check('attach 能塞新格子', box.has('fromscroll') && box.size === 45, `size=${box.size}`)
check('新格子自动进说明书', box.toolSpec().description.includes('fromscroll'))
const r5 = await box.toolSpec().execute({ op: 'fromscroll', bvid: 'BV1xx411c7mD' })
check('新格子能路由', r5?.from === 'scroll', JSON.stringify(r5))
// 入参归一那层也得在 selftest 里看得见：给个不像 BV 的号，应该被拦在进格子之前
const r5b = await box.toolSpec().execute({ op: 'fromscroll', bvid: 'BV1' })
check('非法 bvid 在入参被拦', r5b?.ok === false && /认不出/.test(r5b?.why ?? ''), r5b?.why ?? '')

// 未知参数必须被拒（R26）：传了 op 不认识的参数名，此前被静默忽略、按默认值返回，
// 调用方以为设了其实没设 —— 盲测 R25 用 ps(3) 打 bili_comments(收 num) 就是这样。
const r6 = await box.toolSpec().execute({ op: 'fromscroll', bvid: 'BV1xx411c7mD', ps: 3 })
check('未知参数被拒（BAD_PARAM）', r6?.ok === false && r6?.code === 'BAD_PARAM', r6?.why ?? '')
check('被拒时会说这格收哪些', Array.isArray(r6?.收的是) && r6.收的是.includes('bvid'))
const r7 = await box.toolSpec().execute({ op: 'fromscroll', bvid: 'BV1xx411c7mD' })
check('已知参数照常放行', r7?.from === 'scroll', JSON.stringify(r7))

// op 名宽松解析（R26）：同一个能力有三套名字 —— 门面 op(fromscroll)、MCP 工具名
// (bili_fromscroll / bili_from_scroll)、宿主 tool 名。模型常从 MCP 名反推着打，
// 带下划线或带前缀都不该报「没这个动作」。
const r8 = await box.toolSpec().execute({ op: 'from_scroll', bvid: 'BV1xx411c7mD' })
check('下划线变体也能命中', r8?.from === 'scroll', JSON.stringify(r8))
const r9 = await box.toolSpec().execute({ op: 'bili_fromscroll', bvid: 'BV1xx411c7mD' })
check('带 bili_ 前缀也能命中', r9?.from === 'scroll', JSON.stringify(r9))
const r10 = await box.toolSpec().execute({ op: 'fromscroll_nope' })
check('真不存在的名字仍然报错', r10?.ok === false, JSON.stringify(r10))

// 未归类的 op 要进「其它」而不是消失
box.add({ name: 'bili_未来能力', description: '还没写进 groups.mjs', parameters: {}, execute: async () => ({ ok: true }) })
check('未归类 op 不丢', box.has('未来能力') && box.toolSpec().description.includes('未来能力'))

console.log('\n--- 说明书预览 ---')
console.log(spec.description)
console.log(`\n参数 ${pkeys.length} 个：${pkeys.join(' ')}`)
if (logs.length) console.log(`\n箱子日志：${logs.join(' | ')}`)
console.log(`\n${fail === 0 ? '全过' : `${fail} 项没过`}`)
process.exit(fail === 0 ? 0 : 1)
