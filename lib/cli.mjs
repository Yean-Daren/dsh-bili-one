/**
 * lib/cli.mjs —— bili-one 本地命令行（矩阵 :168 CLI 子命令面 / :321 写动作 --dry | --go 二选一）
 * 16 只读子命令 + 11 写子命令；写子命令不带 --dry 或 --go（或两个都带）直接退 2，不发请求。
 * 走本地 HTTP 面板接口：默认 http://127.0.0.1:3081/api/bili-one，可用 --base=URL 或环境变量 BILI_ONE_BASE 覆盖。
 * 值参数一律 --key=value；布尔开关 --dry / --go / --json / --help 直接写。
 */
export const CLI_VERSION = '1.0.0'
export const DEFAULT_BASE = 'http://127.0.0.1:3081/api/bili-one'
export const CONTROL_FLAGS = new Set(['dry', 'go', 'json', 'base', 'help', 'body'])

export const SUBS = [
  { name: 'help', desc: '列出全部子命令', method: 'NONE' },
  { name: 'version', desc: '打印版本号', method: 'NONE' },
  { name: 'status', desc: '插件状态 / 自动调度计数', method: 'GET', path: '/status' },
  { name: 'me', desc: '当前登录账号', method: 'GET', path: '/me' },
  { name: 'config', desc: '当前配置', method: 'GET', path: '/config' },
  { name: 'feed', desc: '推荐流（--page= --count= --peek= --opened= --refresh=）', method: 'GET', path: '/feed' },
  { name: 'history', desc: '看过的视频', method: 'GET', path: '/history' },
  { name: 'later', desc: '待看清单', method: 'GET', path: '/later' },
  { name: 'usage', desc: '用量账本（含估算费用）', method: 'GET', path: '/usage' },
  { name: 'ignored', desc: '不想理的人名单', method: 'GET', path: '/ignored' },
  { name: 'search', desc: '搜索视频 <keyword>', method: 'POST', path: '/op', op: 'bili_search', args: ['keyword'] },
  { name: 'comments', desc: '视频评论 <bvid>', method: 'POST', path: '/op', op: 'bili_comments', args: ['bvid'] },
  { name: 'subtitle', desc: '视频 CC 字幕 <bvid>', method: 'POST', path: '/op', op: 'bili_subtitle', args: ['bvid'] },
  { name: 'asr', desc: '语音转写 <bvid>', method: 'POST', path: '/op', op: 'bili_asr', args: ['bvid'] },
  { name: 'ocr', desc: '画面读字 <bvid>', method: 'POST', path: '/op', op: 'bili_ocr', args: ['bvid'] },
  { name: 'danmaku', desc: '弹幕 <bvid>', method: 'POST', path: '/op', op: 'bili_danmaku', args: ['bvid'] },
  { name: 'dynamics', desc: 'UP 动态 <mid>', method: 'POST', path: '/op', op: 'bili_dynamics', args: ['mid'] },
  { name: 'article', desc: '专栏文章 <cv号>', method: 'POST', path: '/op', op: 'bili_article', args: ['id'] },
  { name: 'later-add', desc: '加入待看 <bvid>（--title= --author=）', method: 'POST', path: '/later/add', args: ['bvid'], write: true },
  { name: 'later-done', desc: '标记待看已看 <bvid>', method: 'POST', path: '/later/done', args: ['bvid'], write: true },
  { name: 'later-remove', desc: '移出待看 <bvid>', method: 'POST', path: '/later/remove', args: ['bvid'], write: true },
  { name: 'like-undo', desc: '撤销上一次点赞（--bvid=可选）', method: 'POST', path: '/likes/undo', write: true },
  { name: 'ignore-add', desc: '加入不想理名单（--bvid= / --uid= / --rounds= / --reason=）', method: 'POST', path: '/ignored/add', write: true },
  { name: 'ignore-remove', desc: '移出不想理名单（--bvid= / --uid=）', method: 'POST', path: '/ignored/delete', write: true },
  { name: 'config-set', desc: '改配置（--body={JSON} 或 --key=value）', method: 'POST', path: '/config', write: true },
  { name: 'probe-ask', desc: '记一个待问用户的话题（--topic= --question=）', method: 'POST', path: '/probe/ask', write: true },
  { name: 'probe-answer', desc: '回答探针 <id> <verdict>（--note=）', method: 'POST', path: '/probe/answer', args: ['id', 'verdict'], write: true },
  { name: 'evidence-letter', desc: '证据信笺校验（--body={JSON}）', method: 'POST', path: '/evidence-letter', write: true },
  { name: 'batch-reply', desc: '批处理回复（--body={JSON}）', method: 'POST', path: '/batch-reply', write: true },
]

export function findSub(name) {
  return SUBS.find((s) => s.name === name) || null
}

export function parseArgv(argv) {
  const out = { sub: '', pos: [], flags: {} }
  for (const tok of argv || []) {
    if (typeof tok !== 'string' || tok === '--') continue
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=')
      if (eq >= 0) out.flags[tok.slice(2, eq)] = tok.slice(eq + 1)
      else out.flags[tok.slice(2)] = true
    } else if (!out.sub) out.sub = tok
    else out.pos.push(tok)
  }
  return out
}

/** 写动作闸：写子命令必须 --dry | --go 二选一；返回 {ok, dry} 或 {ok:false, error}。 */
export function checkWriteGate(spec, parsed) {
  if (!spec || !spec.write) return { ok: true, dry: false }
  const dry = parsed.flags.dry === true
  const go = parsed.flags.go === true
  if (dry === go) return { ok: false, error: '写动作必须二选一：--dry（只打印计划，不发请求）或 --go（真的发送）' }
  return { ok: true, dry }
}

export function buildRequest(subName, parsed, opts = {}) {
  const spec = findSub(subName)
  if (!spec) return { ok: false, error: `未知子命令：${subName}（跑 bili-cli help 看全部）` }
  if (spec.method === 'NONE') return { ok: true, none: true, spec }
  const base = String(opts.base || DEFAULT_BASE).replace(/\/+$/, '')
  const flags = parsed.flags || {}
  if (spec.write) {
    const gate = checkWriteGate(spec, parsed)
    if (!gate.ok) return { ok: false, error: gate.error }
  }
  let extra = {}
  if (flags.body !== undefined) {
    if (typeof flags.body !== 'string') return { ok: false, error: '--body 需要 JSON 字符串：--body={"a":1}' }
    try {
      const j = JSON.parse(flags.body)
      if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: '--body 必须是 JSON 对象' }
      extra = j
    } catch { return { ok: false, error: `--body 不是合法 JSON：${flags.body}` } }
  }
  const nonControl = {}
  for (const [k, v] of Object.entries(flags)) {
    if (CONTROL_FLAGS.has(k)) continue
    nonControl[k] = v === true ? true : v
  }
  if (spec.method === 'GET') {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(nonControl)) qs.set(k, String(v))
    const s = qs.toString()
    return { ok: true, spec, method: 'GET', url: `${base}${spec.path}${s ? '?' + s : ''}`, body: undefined }
  }
  const body = {}
  if (spec.op) body.op = spec.op
  const need = spec.args || []
  for (let i = 0; i < need.length; i++) {
    const a = need[i]
    const v = parsed.pos[i]
    if (v === undefined || v === '') return { ok: false, error: `缺参数 <${a}>：用法 bili-cli ${spec.name} <${a}>` }
    body[a] = v
  }
  Object.assign(body, nonControl, extra)
  return { ok: true, spec, method: 'POST', url: `${base}${spec.path}`, body }
}

export function usageText() {
  const ro = SUBS.filter((s) => !s.write && s.method !== 'NONE')
  const rw = SUBS.filter((s) => s.write)
  const lines = []
  lines.push(`bili-one 命令行 v${CLI_VERSION} —— 只读子命令 ${ro.length} 个 / 写子命令 ${rw.length} 个`)
  lines.push('用法: bili-cli <子命令> [参数...] [--base=URL] [--json]')
  lines.push('写子命令必须二选一: --dry 只打印将发送的请求 / --go 真的发送')
  lines.push('')
  lines.push('只读:')
  for (const s of SUBS.filter((x) => x.method !== 'NONE' && !x.write)) lines.push(`  ${s.name.padEnd(14)} ${s.desc}`)
  lines.push('')
  lines.push('写（--dry | --go）:')
  for (const s of rw) lines.push(`  ${s.name.padEnd(14)} ${s.desc}`)
  lines.push('')
  lines.push('示例: bili-cli status')
  lines.push('      bili-cli search 猫 --base=http://127.0.0.1:3081/api/bili-one')
  lines.push('      bili-cli later-add BV1xx411c7xx --dry')
  lines.push('      bili-cli later-add BV1xx411c7xx --go')
  return lines.join('\n')
}

export async function runCli(argv, deps = {}) {
  const stdout = deps.stdout || ((s) => process.stdout.write(String(s) + '\n'))
  const stderr = deps.stderr || ((s) => process.stderr.write(String(s) + '\n'))
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const env = deps.env || process.env
  const parsed = parseArgv(argv)
  if (!parsed.sub || parsed.sub === 'help' || parsed.flags.help === true) { stdout(usageText()); return 0 }
  if (parsed.sub === 'version') { stdout(CLI_VERSION); return 0 }
  const spec = findSub(parsed.sub)
  if (!spec) { stderr(`未知子命令：${parsed.sub}`); return 2 }
  const gate = checkWriteGate(spec, parsed)
  if (!gate.ok) { stderr(gate.error); return 2 }
  const base = String(parsed.flags.base || env.BILI_ONE_BASE || DEFAULT_BASE)
  const built = buildRequest(parsed.sub, parsed, { base })
  if (!built.ok) { stderr(built.error); return 2 }
  if (gate.dry) {
    stdout(JSON.stringify({ ok: true, dryRun: true, sub: parsed.sub, method: built.method, url: built.url, body: built.body ?? null }, null, 2))
    return 0
  }
  if (typeof fetchImpl !== 'function') { stderr('没有可用的 fetch'); return 1 }
  let res
  try {
    res = await fetchImpl(built.url, {
      method: built.method,
      headers: built.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: built.body !== undefined ? JSON.stringify(built.body) : undefined,
    })
  } catch (e) { stderr(`请求失败：${(e && e.message) || e}`); return 1 }
  let text = ''
  try { text = await res.text() } catch { text = '' }
  let data
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (parsed.flags.json === true) stdout(JSON.stringify(data))
  else if (data === null) stdout('')
  else stdout(typeof data === 'string' ? data : JSON.stringify(data, null, 2))
  if (typeof res.status === 'number' && res.status >= 400) { stderr(`HTTP ${res.status}`); return 1 }
  return 0
}
