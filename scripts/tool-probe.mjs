/**
 * tool-probe.mjs —— 全量箱子探活（88 格 = 87 + bili_usage；走探活口径计 88 格，bili_probe 单独走 opts 探针）
 *
 * 与 op-smoke.mjs 的分工：
 *   op-smoke  覆盖 45 格真跑 + 8 格 SKIP = 53 格，深但不全（R-03 那批的验收面）。
 *   tool-probe 覆盖**全部 88 格**，每格都给最小合法参数，目的不是深挖业务正确性，
 *              而是回答一个问题：**这一格现在到底能不能用**——OK / EMPTY / ERR / TIMEOUT / SKIP / ENV。
 *
 * 三档纪律（写操作绝不真发）：
 *   RUN  只读或可安全重放的格 → 真调
 *   SKIP 有真实副作用且无 dryRun → 只记录，不调（理由写清楚）
 *   ENV  依赖外部环境（ffmpeg / whisper / biliup / 登录态）→ 先探依赖，缺就记 ENV 不硬跑
 *
 * 用法：
 *   node scripts/tool-probe.mjs              全量
 *   node scripts/tool-probe.mjs subtitle ocr 只跑指定格
 *   node scripts/tool-probe.mjs --json       只输出 JSON（便于喂给别的脚本）
 *   node scripts/tool-probe.mjs --isolate    每格独立子进程（慢格不污染后面的格，出账用这个）
 *
 * 判定口径：
 *   OK      返回对象里有非空业务字段
 *   EMPTY   返回成功但关键字段为空/空数组（半残的典型长相）
 *   ERR     抛异常，或返回里带 why/error 且 ok === false（业务拒绝≠坏，会额外标 NOTE）
 *   TIMEOUT 超时
 *   ENV     环境缺失（依赖探针判定，不是失败）
 *   SKIP    写操作，按纪律不跑
 */
import { pathToFileURL, fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
import { writeFileSync, readFileSync, mkdirSync, statSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(import.meta.dirname ?? '.', '..')
const mod = await import(pathToFileURL(resolve(ROOT, 'index.js')).href)

// ── 假 ctx：只为把箱子挂出来（与 op-smoke.mjs 同一手法） ──────────────────
let boxDef = null
const routes = []
const ctx = {
  settings: { get: () => undefined },
  get: () => undefined,
  agents: { currentInitiator: () => undefined },
  webServer: { register: (spec) => routes.push(spec) },
  tools: { register: (def) => { boxDef = def } },
  effect: () => () => {},
  subagents: undefined,
  log: () => {},
}
await mod.apply(ctx, {})
if (!boxDef?.execute) { console.error('PROBE_FAIL: boxDef 未捕获'); process.exit(2) }

const BV = 'BV1PUWX69EDC'
const ROOM = '6'

/* ── 85 格的总表 ─────────────────────────────────────────────────────────────
   args   = 最小合法参数
   mode   = 'run' | 'skip' | 'env'
   why    = skip/env 的理由（会原样进报告，别写空话）
   fields = 判定 OK 时该有哪些键（缺了就 EMPTY）                             */
const SPEC = [
  // ── 账号 / 环境 ──
  { op: 'whoami', args: {}, fields: ['mid', 'name', 'uname'] },
  { op: 'status', args: {}, fields: ['ok'] },
  { op: 'config', args: {}, fields: ['ok'] },
  { op: 'ignored', args: {}, fields: ['ok', 'total'], allowEmpty: true },
  { op: 'setup', args: {}, mode: 'skip', why: '无 dryRun，空参即真跑安装（execute 首行 setupPython）' },
  { op: 'login_start', args: {}, mode: 'skip', why: '真起登录会话：写 pendingLogin + 画 PNG 落盘' },
  { op: 'login_poll', args: { key: '__no_such_key__' }, fields: ['ok'], note: '假 key 只读轮询，不产生会话' },
  { op: 'quota', args: {}, fields: ['ok'] },

  // ── 搜索 / 内容 ──
  { op: 'search', args: { keyword: 'DeepSeek', num: 2 }, fields: ['videos'] },
  { op: 'zones', args: {}, fields: ['zones'] },
  { op: 'uservideos', args: { uid: '1082891594' }, fields: ['videos'] },
  { op: 'dynamics', args: { uid: '1082891594' }, fields: ['items'] },
  { op: 'article', args: { id: '45123193' }, fields: ['title'] },
  { op: 'followings', args: { kind: 'following', ps: 5 }, fields: ['items'] },
  // 守护：只读筛值得回的 @/评论；自己的投稿可能一条都没有 → scanned 有就行（allowEmpty）
  { op: 'guard', args: { scope: 3, limit: 5 }, fields: ['scanned'], allowEmpty: true },
  { op: 'circle_scan', args: { bvid: BV, num: 20 }, fields: ['scanned'], allowEmpty: true },
  { op: 'crawl', args: { keyword: 'DeepSeek', maxVideos: 1, commentsPer: 1 }, fields: ['videos'], timeout: 120_000 },

  // ── 单视频读 ──
  { op: 'subtitle', args: { bvid: BV }, fields: ['fullTextFile', 'segments'], timeout: 120_000 },
  // 本片官方没生成 AI 总结 / 服务端超时（-504）属环境态，不是本地坏
  { op: 'ai_summary', args: { bvid: BV }, fields: ['summary'], envNote: /没为这条视频生成|未生成 ?AI ?总结|code=-504|服务调用超时/ },
  { op: 'comments', args: { bvid: BV, num: 3 }, fields: ['comments'] },
  { op: 'danmaku', args: { bvid: BV, num: 5 }, fields: ['danmakus'] },
  { op: 'cover', args: { bvid: BV }, fields: ['url'] },
  { op: 'audio', args: { bvid: BV }, fields: ['url'] },
  { op: 'source', args: { source_kind: 'bvid', id: BV }, fields: ['source', 'raw'] },
  { op: 'thread', args: { bvid: BV }, fields: ['replies'] },
  { op: 'debrief', args: { bvid: BV, top: 3 }, fields: ['ok'], timeout: 120_000 },
  { op: 'highlights', args: { room_id: ROOM, limit: 3 }, fields: ['candidates', 'highlights'] },
  { op: 'feedback', args: {}, mode: 'skip', why: '真写 feedback.jsonl（赞/踩/无感），影响后续推荐' },
  { op: 'feedback_state', args: {}, fields: ['ok'] },
  { op: 'watch', args: { bvid: BV, frames: 2 }, fields: ['frames', 'sheets'], timeout: 240_000 },
  // 首次含视频下载 + ffmpeg 抽帧 + Paddle 模型冷启，全量排队时实测撞 150s 上限；热启 34s。
  { op: 'ocr', args: { bvid: BV, frames: 2 }, fields: ['sheets', 'frames'], timeout: 240_000 },
  { op: 'ocr_ready', args: {}, fields: ['ok'] },
  // whisper CPU int8 转 5 分钟片约 2 分钟（lib/asr.mjs 自己给 900s），探活别比产品还急
  // 超长正文会被 registry 出口裁剪成 {truncated,fullTextFile,note}，只认 text 会误判 EMPTY
  { op: 'asr', args: { bvid: BV }, fields: ['text', 'fullTextFile'], timeout: 600_000 },
  { op: 'asr_ready', args: {}, fields: ['ok'] },

  // ── 收藏 / 历史 / 候选 ──
  { op: 'favlists', args: {}, fields: ['list'] },
  { op: 'favcontent', args: {}, fields: ['items'] },
  { op: 'fav_create', args: {}, mode: 'skip', why: '真建收藏夹，不可撤' },
  { op: 'favorite', args: {}, mode: 'skip', why: '真写收藏' },
  { op: 'history', args: { num: 3 }, fields: ['list'] },
  { op: 'candidates', args: { action: 'list', limit: 3 }, fields: ['candidates'] },
  { op: 'scan', args: { direction: 'history' }, fields: ['ok'], mode: 'env', why: '要用当前对话的会话权限，探活环境里没有', envNote: /没拿到发起刷 B 站的会话/ },
  { op: 'import', args: {}, mode: 'skip', why: '往账本里写条目（无 dryRun），需要真实 bvid 语义' },

  // ── 笔记 / 记忆 / 人格 / 账本 ──
  { op: 'note', args: { action: 'list', limit: 3 }, fields: ['notes'], allowEmpty: true },
  { op: 'memory', args: { action: 'list' }, fields: ['items'], allowEmpty: true },
  { op: 'persona', args: { action: 'read', limit: 3 }, fields: ['text', 'entries', 'total'] },
  { op: 'journal', args: { action: 'list', limit: 3 }, fields: ['notes'], allowEmpty: true },
  { op: 'usage', args: {}, fields: ['ok'], note: '本地用量账本只读（today/history），不联网' },
  { op: 'probe', args: { action: 'list' }, fields: ['ok'], note: '本地探针问答账本只读（list），不联网' },
  { op: 'reply_draft', args: { action: 'list', limit: 3 }, fields: ['drafts'], allowEmpty: true },

  // ── 写操作（一律 SKIP） ──
  { op: 'reply', args: {}, mode: 'skip', why: '真发评论，不可撤' },
  { op: 'del', args: {}, mode: 'skip', why: '真撤回已发评论' },
  { op: 'like_comment', args: {}, mode: 'skip', why: '真给评论点赞/取消（写操作）' },
  { op: 'user_follow', args: {}, mode: 'skip', why: '真关注/取关用户（写操作）' },
  { op: 'cookie_refresh', args: {}, mode: 'skip', why: '真续期：换掉 cookie 并写盘（写操作）' },
  { op: 'triple', args: {}, mode: 'skip', why: '真点赞/投币/收藏' },
  { op: 'send_message', args: {}, mode: 'skip', why: '真发私信' },
  { op: 'send_dynamic', args: {}, mode: 'skip', why: '真发动态' },
  { op: 'upload', args: {}, mode: 'skip', why: '真上传视频（需 biliup + 本地文件）' },
  { op: 'notify', args: { text: 'probe ping', channel: 'stdout' }, fields: ['ok'], note: '走 stdout，不对外发消息' },

  // ── 直播（只读为主） ──
  { op: 'live', args: { room: ROOM, msg: 'probe ping', dryRun: true }, fields: ['ok'], note: 'dryRun 探活，不发' },
  { op: 'live_info', args: { room_id: ROOM }, fields: ['ok'] },
  { op: 'live_shot', args: { room_id: ROOM }, fields: ['path'] },
  { op: 'live_status', args: { room: ROOM }, fields: ['ok'] },
  { op: 'live_history', args: { room: ROOM, limit: 3 }, fields: ['messages'], allowEmpty: true },
  { op: 'live_log', args: { room_id: ROOM, num: 3 }, fields: ['ok'] },
  { op: 'live_transcript', args: { room_id: ROOM, last: 3 }, fields: ['ok'] },
  { op: 'live_watching', args: {}, fields: ['ok'] },
  { op: 'live_feed', args: { room_id: ROOM, seconds: 3, max_items: 3 }, fields: ['events_seen', 'counts'], timeout: 60_000 },
  { op: 'live_doctor', args: {}, fields: ['ok'] },
  // 探测要先加载 whisper 模型，冷启动 40-60s 起
  // 体检要真起一个 python 去点 CUDA：正常 14s（venv 里 ctranslate2 齐全）。
  // 超 30s 没回 = MCP 常驻进程还是旧的解释器（改了 _asr_python 要重启才生效），
  // 别干等 120s 的看门狗，直接判 TIMEOUT 提醒去重启。
  { op: 'live_asr_probe', args: {}, fields: ['ok'], timeout: 30_000 },
  { op: 'live_audio_status', args: { room_id: ROOM }, fields: ['ok'] },
  { op: 'live_watch_status', args: { room_id: ROOM }, fields: ['ok'] },
  { op: 'live_allow', args: { action: 'list' }, fields: ['ok', 'allowed', 'rooms'] },
  { op: 'live_request', args: {}, mode: 'skip', why: '写待批请求（会落盘并通知）' },
  { op: 'live_send', args: {}, mode: 'skip', why: '真发弹幕到直播间' },
  { op: 'live_watch_start', args: {}, mode: 'skip', why: '起常驻监听，会开后台作业' },
  { op: 'live_watch_stop', args: { room_id: ROOM }, fields: ['ok'], note: '停一个没在跑的监听，应回 not running' },
  { op: 'live_audio_start', args: {}, mode: 'skip', why: '起音频采集 + ASR 常驻进程' },
  { op: 'live_audio_stop', args: { room_id: ROOM }, fields: ['ok'], note: '同理，停一个没在采的' },
  { op: 'check', args: { kind: 'comment', bvid: BV, text: 'probe acceptance text' }, fields: ['ok'] },

  // ── 榜 / 热搜 / 推荐（lib/ops/discover.mjs）──
  { op: 'hot', args: { size: 2 }, fields: ['videos'] },
  { op: 'recommend', args: { size: 2 }, fields: ['videos'] },
  { op: 'buzzwords', args: { size: 2 }, fields: ['buzzwords'] },
  { op: 'weekly', args: { week: 0 }, fields: ['list', 'data'] },
  { op: 'rank', args: { category: 'all', day: 3, limit: 3 }, fields: ['videos', 'list'] },

  // ── 信箱（lib/ops/mailbox.mjs，MCP 不可用走 msgfeed 直连兜底）──
  { op: 'inbox', args: {}, fields: ['at', 'chat', 'recv_reply'], allowZero: true },
  { op: 'dms', args: { size: 3 }, fields: ['items'] },
  // 取一个真实会话的 talker_id（只读）；dmlog 缺 uid 会直接拒
  { op: 'dmlog', args: { uid: '3747574714469909', size: 3 }, fields: ['items'] },
  { op: 'replies', args: { limit: 3 }, fields: ['items'] },
  { op: 'atme', args: { limit: 3 }, fields: ['items'] },
]

// ── 与总表对账：有格漏了就直接报出来，别让「全量」变成口号 ────────────────
const specOps = new Set(SPEC.map(s => s.op))
// 箱子的 op 名不在 schema 里（参数是平铺 map，op 不带 enum）——从源码抽，才是「箱子里到底有几格」的唯一实据
const srcText = readFileSync(resolve(ROOT, 'index.js'), 'utf8')
// 箱子不是只有 index.js 在挂格：lib/ops/*.mjs 也各自 tool({...}) 注册（discover 5 格 + mailbox 5 格）。
// 只扫 index.js 会把 10 格漏在对账外，总表缺口永远报不出来（2026-12-16 查实）。
const opsDir = resolve(ROOT, 'lib', 'ops')
const opSrcs = [srcText, ...readdirSync(opsDir).filter(f => f.endsWith('.mjs')).map(f => readFileSync(resolve(opsDir, f), 'utf8'))]
const boxOps = new Set(opSrcs.flatMap(t => [...t.matchAll(/name:\s*'(bili_[a-z_0-9]+)'\s*,/g)].map(x => x[1].replace(/^bili_/, ''))))
const probeAll = process.argv.slice(2).filter(a => !a.startsWith('--')).map(a => a.replace(/^bili_/, ''))
const jsonOnly = process.argv.includes('--json')
const missingFromSpec = [...boxOps].filter(o => !specOps.has(o)).sort()
const extraInSpec = [...specOps].filter(o => !boxOps.has(o)).sort()

async function call(op, args, timeoutMs = 60_000) {
  const t0 = Date.now()
  let out, err = null, timedOut = false
  try {
    out = await Promise.race([
      boxDef.execute({ op, ...args }),
      new Promise((_, rej) => setTimeout(() => { timedOut = true; rej(new Error('PROBE_TIMEOUT')) }, timeoutMs)),
    ])
  } catch (e) {
    err = e
  }
  const ms = Date.now() - t0
  return { out, err, timedOut, ms }
}

// 箱子收缩层识别（box/registry.mjs shrink 的产物形态）：truncated:true 且带 originalLength。
// 见到它就知道「真返回被换成外壳了」，判据要改看落盘文件，不能再看原始字段名。
function isShrunk(out) {
  return !!(out && typeof out === 'object' && out.truncated === true && 'originalLength' in out)
}

function shape(out) {
  if (out == null) return 'null'
  if (typeof out !== 'object') return typeof out
  const keys = Object.keys(out)
  return `${Array.isArray(out) ? 'array(' + out.length + ')' : 'obj'} {${keys.slice(0, 8).join(',')}${keys.length > 8 ? ',…' : ''}}`
}

function hasField(out, fields, op) {
  if (!out || typeof out !== 'object') return false
  for (const f of fields) {
    if (!(f in out)) continue
    const v = out[f]
    if (Array.isArray(v)) { if (v.length > 0) return true; continue }
    if (v === true || (typeof v === 'number' && v > 0)) return true
    if (typeof v === 'string' && v.trim() !== '') return true
    if (v && typeof v === 'object' && Object.keys(v).length > 0) return true
  }
  return false
}

const rows = []
// --isolate：每格起独立子进程。同进程连跑多格时，后面的格会莫名变慢 ——
// 实测同一条视频单跑 ocr 19.5s，串在 watch 之后要 >240s（watch 自己也从 4.8s 涨到 57s）。
// 探活要报的是产品本身的账，不能让上一格的残留把下一格压成 TIMEOUT。
const ISOLATE = process.argv.includes('--isolate')
if (ISOLATE) {
  const picked = probeAll.length ? SPEC.filter((s) => probeAll.includes(s.op)) : SPEC
  const self = fileURLToPath(import.meta.url)
  for (const s of picked) {
    const name = 'bili_' + s.op
    if (s.mode === 'skip') {
      rows.push({ op: name, mode: 'skip', kind: 'SKIP', ms: 0, why: s.why })
      if (!jsonOnly) console.error(`[skip] ${name} — ${s.why}`)
      continue
    }
    if (!jsonOnly) console.error(`[probe:isolated] ${name} …`)
    const t0 = Date.now()
    const r = spawnSync(process.execPath, [self, s.op, '--json'], {
      encoding: 'utf8',
      timeout: (s.timeout ?? 60_000) + 30_000,
      maxBuffer: 64 * 1024 * 1024,
    })
    const ms = Date.now() - t0
    const out = String(r.stdout ?? '')
    let row = null
    try { row = JSON.parse(out.slice(out.indexOf('{')))?.rows?.[0] ?? null } catch { /* 子进程没吐 JSON，下面兜底 */ }
    if (!row) {
      row = {
        op: name, mode: 'run',
        kind: r.error ? 'TIMEOUT' : 'ERR',
        ms,
        note: r.error ? `子进程 ${r.error.code ?? 'killed'}（>${(s.timeout ?? 60_000) + 30_000}ms）` : `子进程没给出 JSON（退出码 ${r.status}）`,
        shape: '',
      }
    } else {
      row = { ...row, ms }
    }
    rows.push(row)
    if (!jsonOnly) console.error(`[${row.kind}] ${name} ${ms}ms ${row.note ?? ''}`)
  }
}
for (const s of SPEC) {
  if (ISOLATE) break
  if (probeAll.length && !probeAll.includes(s.op)) continue
  const name = 'bili_' + s.op
  if (s.mode === 'skip') {
    rows.push({ op: name, mode: 'skip', kind: 'SKIP', ms: 0, why: s.why })
    if (!jsonOnly) console.error(`[skip] ${name} — ${s.why}`)
    continue
  }
  if (!jsonOnly) console.error(`[probe] ${name} …`)
  const r = await call(s.op, s.args, s.timeout ?? 60_000)
  let kind = 'OK', note = ''
  if (r.timedOut) { kind = 'TIMEOUT'; note = `>${s.timeout ?? 60_000}ms` }
  else if (r.err) {
    const m = String(r.err?.message ?? r.err)
    // 幂等层（lib/traffic.mjs:253 / lib/idempotency.mjs）拦同参数重放，是**预期行为**不是故障：
    // 探活会把 stop 这类格跑两次，第二次必然撞上，别记成 ERR 污染绿账。
    if (/相同操作已经发过一遍|不重复发|idempotentReplay/i.test(m)) { kind = 'REPLAY'; note = '幂等去重拦住（同参数重放，预期行为）' }
    // 环境态（本片官方没生成 AI 总结、需要真实对话会话……）也不是本地坏：
    // SPEC 项自带 envNote 才算，不做全局词表猜谜，免得把真故障吞成 NOTE。
    else if (s.envNote && s.envNote.test(m)) { kind = 'NOTE'; note = m.slice(0, 200) }
    else { kind = 'ERR'; note = m.slice(0, 200) }
  }
  else if (r.out && typeof r.out === 'object' && r.out.ok === false) {
    kind = 'ERR'
    note = String(r.out.why ?? r.out.error ?? r.out.hint ?? 'ok:false').slice(0, 200)
    // 业务拒绝（比如没登录、没有这条数据）不是代码坏，单独标出来
    if (/相同操作已经发过一遍|不重复发|idempotentReplay/i.test(note)) { kind = 'REPLAY'; note = '幂等去重拦住（同参数重放，预期行为）' }
    // SPEC 自带的 envNote 优先于通用词表：文案千变万化，靠泛词猜会把真故障吞成 NOTE
    else if (s.envNote && s.envNote.test(note)) kind = 'NOTE'
    else if (/未登录|没有|不存在|没找到|需要|缺|为空|无凭证|not found|login/i.test(note)) kind = 'NOTE'
  } else if (r.out && typeof r.out === 'object' && r.out.env === false) {
    kind = 'ENV'; note = String(r.out.why ?? r.out.hint ?? '依赖缺失').slice(0, 200)
  } else if (isShrunk(r.out)) {
    // 箱子的收缩层（box/registry.mjs shrink）：返回超过 trim.cap 就被换成
    // { ok, op, truncated:true, originalLength, fullTextFile, note } —— 原始字段一个都不剩。
    // 这种「被收窄」恰恰是返回很大的证据，必须按落盘文件判，不能按 fields 判，
    // 否则大返回类工具永远 EMPTY，把「有数据」误报成「没字段」。
    const f = r.out.fullTextFile
    let bytes = 0
    if (f) { try { bytes = statSync(f).size } catch { /* 落盘文件读不到就走 originalLength 判 */ } }
    const hasData = bytes > 0 || (Number(r.out.originalLength) > 0)
    kind = hasData ? 'OK' : 'EMPTY'
    note = hasData
      ? `收窄落盘 ${bytes}B（原始 ${r.out.originalLength} 字符）`
      : '收窄但落盘为空'
  } else if (s.allowEmpty && r.out && typeof r.out === 'object' && s.fields.every(f => Array.isArray(r.out[f]) || r.out[f] === undefined)) {
    // 新装机器上「没笔记 / 没记忆 / 没手账 / 没草稿 / 没监听记录」是正常态，不是缺字段
    kind = 'OK'; note = '空（本地还没有这类数据）'
  } else if (s.allowZero && r.out && typeof r.out === 'object' && s.fields.every(f => f in r.out) && s.fields.every(f => r.out[f] === 0 || r.out[f] === false || r.out[f] === null || (Array.isArray(r.out[f]) && !r.out[f].length))) {
    // 未读类：字段齐全、值全是 0 —— 「今天没人找你」是正常态，不是缺字段
    kind = 'OK'; note = '字段齐，值全 0（无未读属正常态）'
  } else if (s.fields && !hasField(r.out, s.fields, s.op)) {
    kind = 'EMPTY'; note = `期望 ${s.fields.join('/')} 非空，实际 ${shape(r.out)}`
  }
  rows.push({
    op: name, mode: 'run', kind, ms: r.ms,
    ...(s.note ? { hint: s.note } : {}),
    ...(note ? { note } : {}),
    shape: r.err ? '' : shape(r.out),
  })
  if (!jsonOnly) console.error(`[${kind}] ${name} ${r.ms}ms ${note}`)
}

const tally = {}
for (const r of rows) tally[r.kind] = (tally[r.kind] ?? 0) + 1
const report = {
  at: new Date().toISOString(),
  boxOps: boxOps.size,
  probed: rows.length,
  tally,
  missingFromSpec,
  extraInSpec,
  rows,
}
// 参考材料根在项目外一层（E:\Workarea\dsh-bili-one-reference-material），不是 projects/ 下面 ——
// 之前少一个 ..，目录不存在、写失败又被空 catch 吞掉，报告等于没落盘。
const outFile = resolve(ROOT, '..', '..', 'dsh-bili-one-reference-material', '_video-scan', 'tool-probe.json')
let outErr = null
try {
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8')
} catch (e) { outErr = String(e?.message ?? e) }

if (jsonOnly) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('\n=== TOOL PROBE ===')
  console.log(`箱子里 ${boxOps.size} 格 / 本轮探 ${rows.length} 格`)
  console.log('分档：' + Object.entries(tally).map(([k, v]) => `${k}=${v}`).join('  '))
  if (missingFromSpec.length) console.log('⚠ 总表漏了这些格：' + missingFromSpec.join(' '))
  if (extraInSpec.length) console.log('⚠ 总表里多出这些格（箱子里没有）：' + extraInSpec.join(' '))
  const bad = rows.filter(r => ['ERR', 'EMPTY', 'TIMEOUT'].includes(r.kind))
  if (bad.length) {
    console.log('\n--- 需要看的（ERR / EMPTY / TIMEOUT）---')
    for (const r of bad) console.log(`${r.kind}\t${r.op}\t${r.ms}ms\t${r.note ?? ''}`)
  }
  console.log(`\n明细已落盘：${outFile}`)
}

// 超时只让 Promise.race 不再等，底层 HTTP 请求仍挂在事件循环里 —— 单格探活会一直不退出。
// 等 stdout 真正写完再强制退出，避免管道下输出被截断。
process.stdout.write('', () => process.exit(0))
