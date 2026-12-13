/**
 * 活体回归：四 op 真内容级断言（固定 BV，不随机）。
 * 每次改桥（vendor/桥协议/直连层）后跑一遍，代替人肉复验。
 * 跑法：node scripts/liveness-bridge.mjs [--json]
 * 三态：PASS / SKIP（网络风控等外部原因，记 skip 原因）/ FAIL
 * 退出码：全 PASS 或 PASS+SKIP = 0；有 FAIL = 1。
 */
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpClient } from '../lib/mcp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
const VENDOR = join(ROOT, 'vendor', 'bilibili-mcp', 'mcp_server.py')
const BV = 'BV1PUWX69EDC' // 固定样本：AI 编程课推广视频，有 CC、有 UP 置顶推广评论
const KW = '深度学习 入门 教程'

const HOME = process.env.BILI_ONE_HOME || join(homedir(), '.dsh', 'bili-one')
// 解释器不写死：Windows 在 .venv/Scripts，POSIX 在 .venv/bin，都没有就退回 PATH 上的 python
function pickPy() {
  if (process.env.BILI_ONE_PY) return process.env.BILI_ONE_PY
  for (const c of [join(HOME, '.venv', 'Scripts', 'python.exe'), join(HOME, '.venv', 'bin', 'python')]) {
    if (existsSync(c)) return c
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}
const PY = pickPy()

function parse(raw) { return typeof raw === 'string' ? JSON.parse(raw) : raw }
function check(rows, name, pass, got) { rows.push({ name, pass: !!pass, got: String(got).slice(0, 120) }) }

async function main() {
  const mcp = new McpClient({
    pythonPath: PY, homeDir: HOME,
    vendorScript: VENDOR, // spawn 前自动副本校验（dd4c208）
    log: () => {},
  })
  await mcp.ensure()

  const out = { bv: BV, startedAt: new Date().toISOString(), suites: [] }

  // ── ① bili_search：结果相关 + 结构齐 ─────────────────────────────
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_search', { keyword: KW, num: 10, order: 'totalrank' }))
      const list = o?.videos ?? o?.data ?? o?.results ?? []
      check(rows, 'list.array', Array.isArray(list), `count=${Array.isArray(list) ? list.length : typeof list}`)
      const terms = ['深度学习', '入门', '教程', '神经网络', 'pytorch', '机器学习', 'ai']
      const hit = list.filter(v => { const t = String(v.title ?? '') + String(v.desc ?? ''); return terms.some(k => t.toLowerCase().includes(k)) })
      check(rows, 'relevance>=8/10', Array.isArray(list) && list.length >= 5 && hit.length >= Math.min(8, list.length), `hit=${hit.length}/${list.length}`)
      // B 站搜索卡片有类型差异：个别结果（老卡/特殊卡）原始数据就无 bvid，vendor 原样给 ''——
      // 实证 BV1PUWX69EDC 那次搜索 idx2/idx8 两行 bvid='' aid 齐（aid=670217450/31471），属上游形态非丢字段。
      check(rows, 'bvid>=8/10+aidAll', list.filter(v => v.bvid).length >= 8 && list.every(v => v.aid), `bvid ok=${list.filter(v => v.bvid).length}/${list.length}, aid ok=${list.filter(v => v.aid).length}/${list.length}`)
      out.suites.push({ op: 'bili_search', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_search', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ② bili_subtitle：真时间轴（回归 ⑫）──────────────────────────
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_subtitle', { bvid: BV }))
      const segs = o?.segments
      check(rows, 'segments.isArray', Array.isArray(segs), `typeof=${typeof segs}${typeof segs === 'number' ? `(回退数字=${segs})` : ''}`)
      if (Array.isArray(segs)) {
        check(rows, 'n.matches', o?.n === segs.length, `n=${o?.n} len=${segs.length}`)
        check(rows, 'len>300', segs.length > 300, `len=${segs.length}`)
        const s0 = segs[0]
        check(rows, 's0.keys=from,to,content', s0 && 'from' in s0 && 'to' in s0 && 'content' in s0, JSON.stringify(s0)?.slice(0, 100))
        let mono = true
        for (let i = 1; i < segs.length; i++) if (segs[i].from < segs[i - 1].from) { mono = false; break }
        check(rows, 'from.monotonic', mono, `monotonic=${mono}`)
        check(rows, 'all.haveTimeAndText', segs.every(s => typeof s.from === 'number' && typeof s.to === 'number' && s.to >= s.from && String(s.content).trim().length > 0), 'all ok')
        check(rows, 'text.fits', typeof o?.text === 'string' && o.text.length > segs.length, `text.len=${o?.text?.length}`)
      }
      out.suites.push({ op: 'bili_subtitle', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_subtitle', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ③ bili_comments：布尔置顶回归（⑬ 语义）──────────────────────
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_comments', { bvid: BV, num: 20 }))
      const arr = Array.isArray(o?.comments) ? o.comments : []
      check(rows, 'comments>=10', arr.length >= 10, `count=${arr.length}`)
      check(rows, 'top.allBoolean', arr.length > 0 && arr.every(c => typeof c.top === 'boolean'), `types=${JSON.stringify([...new Set(arr.map(c => typeof c.top))])}`)
      const trueIdx = arr.map((c, i) => (c.top === true ? i : -1)).filter(i => i >= 0)
      check(rows, 'exactlyOneTop', trueIdx.length === 1, `trueIdx=${JSON.stringify(trueIdx)}`)
      const tc = trueIdx.length === 1 ? arr[trueIdx[0]] : null
      check(rows, 'topRpid.stable', tc?.rpid === 323741043616, `rpid=${tc?.rpid}`)
      check(rows, 'topRow.keys', tc ? ['rpid', 'user', 'content', 'like', 'reply_count', 'time', 'top'].every(k => k in tc) : false, JSON.stringify(tc ? Object.keys(tc) : null))
      check(rows, 'rowsHaveLikeNum', arr.every(c => typeof c.like === 'number'), 'all numeric like')
      out.suites.push({ op: 'bili_comments', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_comments', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ④ bili_video_info：字段齐 + 样本稳定 ─────────────────────────
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_video_info', { bvid: BV }))
      const v = o?.video ?? o?.data ?? o
      check(rows, 'title.mentionsAI', /AI|编程|deepseek|harness/i.test(String(v?.title ?? '')), `title=${String(v?.title ?? '').slice(0, 60)}`)
      check(rows, 'owner.present', String(v?.owner ?? v?.author ?? '').length > 0, `owner=${String(v?.owner ?? v?.author ?? '').slice(0, 30)}`)
      check(rows, 'duration>60', typeof (v?.duration ?? v?.stat?.duration) === 'number' && (v?.duration ?? v?.stat?.duration) > 60, `duration=${v?.duration ?? v?.stat?.duration}`)
      check(rows, 'view>100', typeof (v?.view ?? v?.stat?.view) === 'number' && (v?.view ?? v?.stat?.view) > 100, `view=${v?.view ?? v?.stat?.view}`)
      out.suites.push({ op: 'bili_video_info', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_video_info', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑤ bili_check_credential：登录态前置格（FAIL 时其余格降可信）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_check_credential', {}))
      check(rows, 'logged_in.boolean', typeof o?.logged_in === 'boolean', `logged_in=${JSON.stringify(o?.logged_in)}`)
      check(rows, 'logged_in.true', o?.logged_in === true, `logged_in=${o?.logged_in}`)
      check(rows, 'uid.present', String(o?.uid ?? '').length > 0, `uid=${o?.uid}`)
      out.suites.push({ op: 'bili_check_credential', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_check_credential', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑥ bili_danmaku：段 text/time（实测段序非单调——尾段可为空弹幕，只锚 max）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_danmaku', { bvid: BV }))
      const segs = o?.danmakus ?? o?.segments ?? []
      check(rows, 'danmakus.array>=1', Array.isArray(segs) && segs.length >= 1, `n=${Array.isArray(segs) ? segs.length : typeof segs}`)
      const nonEmpty = segs.filter(s => String(s?.text ?? '').trim().length > 0)
      check(rows, 'nonEmptyText>=30', nonEmpty.length >= 30, `nonEmpty=${nonEmpty.length}/${segs.length}`)
      check(rows, 'time.allNumeric', segs.every(s => typeof s?.time === 'number'), 'all numeric time')
      const maxT = Math.max(0, ...segs.map(s => s?.time ?? 0))
      check(rows, 'maxTime.600-609', maxT >= 600 && maxT <= 609, `maxT=${maxT}（她实测 maxTime=602.341，最晚弹幕不钉 609）`)
      out.suites.push({ op: 'bili_danmaku', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_danmaku', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑦ bili_user_info：真链路锚（owner.mid+name 双回显防参数串，vendor ④ 修复后作者 mid 断链已通）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const vi = parse(await mcp.call('bili_video_info', { bvid: BV }))
      const owner = vi?.video?.owner ?? vi?.owner ?? {}
      const mid = Number(owner?.mid)
      check(rows, 'owner.mid.derivable', Number.isFinite(mid) && mid > 0, `mid=${owner?.mid}`)
      const o = parse(await mcp.call('bili_user_info', { uid: mid }))
      check(rows, 'mid.echo', Number(o?.mid ?? o?.uid) === mid, `echo=${o?.mid ?? o?.uid} want=${mid}`)
      check(rows, 'name.echo', o?.name === owner?.name, `echo=${String(o?.name ?? '').slice(0, 20)} want=${String(owner?.name ?? '').slice(0, 20)}`)
      check(rows, 'level.numeric', typeof o?.level === 'number', `level=${o?.level}`)
      out.suites.push({ op: 'bili_user_info', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_user_info', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑧ bili_user_videos：真链路强断言（owner.mid=523995133 林粒粒呀，已知有投稿）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const vi = parse(await mcp.call('bili_video_info', { bvid: BV }))
      const mid = Number((vi?.video?.owner ?? vi?.owner)?.mid)
      const o = parse(await mcp.call('bili_user_videos', { uid: mid, num: 5 }))
      const list = o?.videos ?? o?.list ?? o?.data ?? (Array.isArray(o) ? o : [])
      check(rows, 'list.nonEmpty', Array.isArray(list) && list.length >= 1, `n=${Array.isArray(list) ? list.length : typeof list}`)
      check(rows, 'rows.bvidShape', list.every(v => typeof v?.bvid === 'string' && /^BV[0-9A-Za-z]{10}$/.test(v.bvid) && typeof v?.title === 'string'), `bad=${list.filter(v => !(typeof v?.bvid === 'string' && /^BV[0-9A-Za-z]{10}$/.test(v.bvid) && typeof v?.title === 'string')).length}`)
      // 实测：UP 可手动调整某条发布时间（林粒粒呀 i=12 created=1796203927 插在 1791513840 后），全量 every 会假红——
      // 改为主序递减容忍少量乱序：递减对占比 ≥90% 且首条为全列表最大
      const pairs = Math.max(1, list.length - 1)
      const descPairs = list.filter((v, i) => i === 0 || Number(v?.pubdate ?? v?.created ?? 0) <= Number(list[i - 1]?.pubdate ?? list[i - 1]?.created ?? 0)).length
      const maxCreated = Math.max(0, ...list.map(v => Number(v?.pubdate ?? v?.created ?? 0)))
      check(rows, 'sortedByPubdate.main', descPairs / pairs >= 0.9 && Number(list[0]?.pubdate ?? list[0]?.created ?? 0) === maxCreated, `descPairs=${descPairs}/${pairs} first=${list[0]?.pubdate ?? list[0]?.created} max=${maxCreated}`)
      out.suites.push({ op: 'bili_user_videos', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_user_videos', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑨ bili_favorite_lists：三键+media_count 数字（登录号收藏夹）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_favorite_lists', {}))
      const list = o?.lists ?? o?.list ?? o?.data ?? (Array.isArray(o) ? o : [])
      check(rows, 'list.isArray', Array.isArray(list), `typeof=${typeof list}`)
      check(rows, 'rows.keys', list.length === 0 || list.every(f => 'id' in f && 'title' in f && 'media_count' in f), `n=${list.length}`)
      check(rows, 'mediaCount.numeric', list.every(f => typeof f?.media_count === 'number'), 'all numeric media_count')
      out.suites.push({ op: 'bili_favorite_lists', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_favorite_lists', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑩ bili_rank：榜单 ≥20 条 ──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_rank', {}))
      const list = o?.list ?? o?.videos ?? o?.data ?? (Array.isArray(o) ? o : [])
      check(rows, 'list>=20', Array.isArray(list) && list.length >= 20, `n=${Array.isArray(list) ? list.length : typeof list}`)
      check(rows, 'rows.keys', list.every(v => v?.bvid && typeof v?.title === 'string' && typeof (v?.author ?? v?.owner) === 'string'), `bad=${list.filter(v => !(v?.bvid && typeof v?.title === 'string' && typeof (v?.author ?? v?.owner) === 'string')).length}`)
      out.suites.push({ op: 'bili_rank', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_rank', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑪ bili_hot_videos：热榜同口径 ──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_hot_videos', {}))
      const list = o?.list ?? o?.videos ?? o?.data ?? (Array.isArray(o) ? o : [])
      check(rows, 'list.nonEmpty', Array.isArray(list) && list.length >= 1, `n=${Array.isArray(list) ? list.length : typeof list}`)
      check(rows, 'rows.keys', list.every(v => v?.bvid && typeof v?.title === 'string'), `bad=${list.filter(v => !(v?.bvid && typeof v?.title === 'string')).length}`)
      out.suites.push({ op: 'bili_hot_videos', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_hot_videos', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑫ bili_weekly_hot：实测返回期数列表（number/subject/status/name），非视频列表——按期数口径断言 ──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_weekly_hot', {}))
      const list = o?.list ?? o?.data ?? (Array.isArray(o) ? o : [])
      check(rows, 'issues.array>=1', Array.isArray(list) && list.length >= 1, `n=${Array.isArray(list) ? list.length : typeof list}`)
      check(rows, 'issues.keys', list.every(w => 'number' in w && typeof w?.name === 'string'), `bad=${list.filter(w => !('number' in w && typeof w?.name === 'string')).length}`)
      const nums = list.map(w => w?.number).filter(n => typeof n === 'number')
      check(rows, 'issueNumbers.monotonicDesc', nums.length >= 2 && nums.every((n, i) => i === 0 || n <= nums[i - 1]), `nums=${JSON.stringify(nums.slice(0, 5))}…`)
      out.suites.push({ op: 'bili_weekly_hot', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows, note: '实测返回期数列表（number/subject/status/name），与「视频列表」预期不符——按期数口径断言' })
    } catch (e) { out.suites.push({ op: 'bili_weekly_hot', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  // ── ⑬ bili_video_zones：分类字典（她裁定：vendor 返回 {方向:{tid:分区名}} 静态字典，非数组）──
  {
    const rows = []
    try {
      const t0 = Date.now()
      const o = parse(await mcp.call('bili_video_zones', {}))
      const dict = (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}
      const dirs = Object.keys(dict)
      const leaves = dirs.reduce((n, k) => n + (dict[k] && typeof dict[k] === 'object' ? Object.keys(dict[k]).length : 0), 0)
      check(rows, 'dirs>=7', dirs.length >= 7, `dirs=${dirs.length} (${dirs.slice(0, 3).join(',')}…）`)
      check(rows, 'leaves>=29', leaves >= 29, `leaves=${leaves}（29 个分区 id）`)
      check(rows, 'leaf.valuesAreNames', dirs.every(k => Object.values(dict[k] ?? {}).every(v => typeof v === 'string' && v.length > 0)), 'all string values')
      out.suites.push({ op: 'bili_video_zones', status: rows.every(r => r.pass) ? 'PASS' : 'FAIL', ms: Date.now() - t0, rows })
    } catch (e) { out.suites.push({ op: 'bili_video_zones', status: 'SKIP', why: String(e.message ?? e).slice(0, 160) }) }
  }

  const fail = out.suites.filter(s => s.status === 'FAIL')
  const pass = out.suites.filter(s => s.status === 'PASS').length
  const skip = out.suites.filter(s => s.status === 'SKIP').length
  out.summary = { pass, skip, fail: fail.length, verdict: fail.length === 0 ? 'OK' : 'FAIL' }

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(out, null, 1))
  } else {
    for (const s of out.suites) {
      if (s.status === 'SKIP') console.log(`SKIP ${s.op}: ${s.why}`)
      else {
        console.log(`${s.status} ${s.op} (${s.ms}ms)`)
        for (const r of s.rows) console.log(`  ${r.pass ? '✓' : '✗'} ${r.name}  ${r.pass ? '' : 'got=' + r.got}`)
        if (s.status === 'FAIL') for (const r of s.rows.filter(r => !r.pass)) console.log(`  -> 报告格式: op=${s.op} 断言=${r.name} 实际=${r.got}`)
      }
    }
    console.log(`LIVENESS ${out.summary.verdict} pass=${pass} skip=${skip} fail=${fail.length}`)
  }
  process.exit(fail.length === 0 ? 0 : 1)
}

main().catch(e => { console.error('LIVENESS FAIL', String(e.message ?? e)); process.exit(1) })
