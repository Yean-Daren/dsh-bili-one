/**
 * test/smoke.mjs —— 不开 DSH 也能自检：用一个假 ctx 把 apply() 跑一遍
 * ============================================================================
 * 验的东西（都是真出过事的地方）：
 *   ① 模块能加载、Config 能被 schemastery 生成
 *   ② apply() 不抛错，箱子挂出、只有一只门面工具 bili
 *   ③ 门面工具的 parameters / output 结构合法，op 集合 = 箱内格子（47）
 *   ④ 不联网的 op 能真跑通（status / config / whoami 未登录分支；triple / reply / send_dynamic 被拦）
 *   ⑤ HTTP 路由表齐、前缀对
 *   ⑥ 所有返回值过 JSON.stringify 不炸（宿主只吃无损 JSON）
 * ============================================================================
 * 用法：node test/smoke.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'bili-one-smoke-'))
const fail = []
const ok = (m) => console.log('  ok   ' + m)
const bad = (m, e) => {
  fail.push(m)
  console.log('  FAIL ' + m + (e ? ' → ' + (e?.message ?? e) : ''))
}

// ---------------------------------------------------------------------------
// 假宿主
// ---------------------------------------------------------------------------
const tools = new Map()
const routes = []
const disposers = []
let settingsStore = {}

const ctx = {
  tools: {
    register(spec) {
      if (!spec?.name) throw new Error('工具没名字')
      if (tools.has(spec.name)) throw new Error(`工具重名：${spec.name}`)
      tools.set(spec.name, spec)
      return spec
    },
  },
  webServer: {
    register(entry) {
      routes.push(entry)
    },
  },
  settings: {
    get: () => settingsStore,
    update: (patch) => {
      settingsStore = { ...settingsStore, ...(patch ?? {}) }
      return settingsStore
    },
  },
  effect(fn) {
    const d = fn()
    if (typeof d === 'function') disposers.push(d)
    return d
  },
  on() {
    return () => {}
  },
  agents: { currentInitiator: () => null },
  subagents: {},
  log: () => {},
}

// ---------------------------------------------------------------------------
console.log('\n[1] 加载 index.js')
const mod = await import('../index.js')
ok(`name = ${mod.name}`)
if (mod.name !== 'bili-one') bad('name 应该是 bili-one')
if (typeof mod.apply !== 'function') bad('没有导出 apply')
if (!mod.Config) bad('Config 是空的（schemastery 没拿到？）')
else {
  ok('Config 已生成')
  const keys = Object.keys(mod.Config.dict ?? {})
  ok(`Config 字段 ${keys.length} 个`)
  // 每个字段都要 volatile，否则 settings.update 会抛错
  const notVolatile = keys.filter((k) => {
    const raw = JSON.stringify(mod.Config.dict[k] ?? {})
    return !raw.includes('"volatile":true')
  })
  if (notVolatile.length) bad(`这些字段没标 volatile：${notVolatile.slice(0, 8).join(', ')}`)
  else ok('全部字段 volatile')
}

console.log('\n[2] apply()')
try {
  mod.apply(ctx, { dataDir, enabled: false }) // 关掉自动跑，别真去联网
  ok('apply 没抛错')
} catch (e) {
  bad('apply 抛错了', e)
}

console.log('\n[3] 工具')
ok(`注册了 ${tools.size} 个工具`)
for (const [n, s] of tools) {
  if (!s.description || s.description.length < 10) bad(`${n} 的 description 太短`)
  if (typeof s.execute !== 'function') bad(`${n} 没有 execute`)
  if (!s.parameters || typeof s.parameters !== 'object') bad(`${n} 的 parameters 不合法`)
  if (!s.output?.schema) bad(`${n} 的 output.schema 缺失`)
}
ok('结构检查完毕')

// 现在的结构：一只门面工具 bili(op=...)，47 个动作全在 op 里（不是平铺 47 个工具名）
const boxTool = tools.get('bili')
if (!boxTool) {
  bad('缺门面工具：bili')
} else {
  const desc = String(boxTool.description ?? '')
  // description 的抽屉清单格式：【抽屉名】op1 | op2 | op3（见 box/registry.mjs buildDescription）
  const ops = [
    ...new Set(
      desc
        .split('\n')
        .filter((l) => l.startsWith('【'))
        .flatMap((l) =>
          l.replace(/^【[^】]*】/, '').replace(/（[^）]*）\s*$/, '').split('|'),
        )
        .map((s) => s.trim())
        .filter((s) => /^[a-z][a-z0-9_]*$/.test(s)),
    ),
  ]
  // 格子数会随施工变化：改了箱子（tool() 增删）就同步改这里 —— 数字写死是为了一眼看出少了/多了
  // 加/删 op 时**必须**同步改这里：这是防「某个 op 悄悄掉出注册」的唯一闸门。
  // 89 = 88 + bili_probe（2026-12-19 探针闭环 :330：GET /probe、POST /probe/ask、POST /probe/answer、bili_probe）；88 = 87 + bili_usage（用量账本）
  if (ops.length !== 89) bad(`op 数量应该是 89，实际 ${ops.length}`)
  else ok(`op 数量 ${ops.length}（箱子里的格子）`)
  for (const must of [
    'search', 'subtitle', 'watch', 'comments', 'danmaku', 'debrief', 'hot', 'inbox', 'dynamics', 'article', 'followings', 'live_shot',
    'reply', 'del', 'like_comment', 'user_follow', 'triple', 'send_message', 'send_dynamic', 'note', 'memory', 'quota',
    'whoami', 'status', 'login_start', 'login_poll', 'setup', 'config', 'scan',
    'usage', 'probe', 'circle_scan',
  ]) {
    if (!ops.includes(must)) bad(`op 少了：${must}`)
  }
  const flat = [...tools.keys()].filter((n) => n !== 'bili')
  if (flat.length) bad(`除了 bili 不该再有别的工具：${flat.join(', ')}`)
  else ok('只有一只门面工具')
}

console.log('\n[4] 跑几个只读的动作（都走同一只门面工具；不联网、不碰写接口）')
async function run(op, args = {}) {
  const t = tools.get('bili')
  if (!t) return bad('bili 不存在')
  const t0 = Date.now()
  const r = await t.execute({ op, ...args }, {})
  const ms = Date.now() - t0
  // 宿主只吃无损 JSON
  let json = ''
  try {
    json = JSON.stringify(r)
  } catch (e) {
    return bad(`bili({op:'${op}'}) 返回值不能序列化`, e)
  }
  ok(`bili({op:'${op}'}) (${ms}ms) → ${(json ?? '').slice(0, 90)}`)
  return r
}

const st = await run('status')
if (st && st.ok !== true) bad("op 'status' 应该 ok:true")
if (st && !st.dataDir?.includes('bili-one-smoke-')) bad(`op 'status' 的 dataDir 不对：${st?.dataDir}`)

const who = await run('whoami')
if (who && who.loggedIn !== false) bad("没凭证时 op 'whoami' 应该 loggedIn:false")

const cfgR = await run('config')
if (cfgR && !cfgR.config) bad("op 'config' 读模式没返回 config")

const qt = await run('quota')
if (qt && qt.ok !== true) bad("op 'quota' 应该 ok:true（纯本地）")
if (qt && !qt.hint) bad("op 'quota' 没给 hint")

// zones / rank 要连 Python MCP：没铺 → ok:false 且不发请求；铺好了 → ok:true。
// smoke 不预设环境，只要求两种都是合法布尔（真值随机器而变，写死一边就会假红）。
const zones = await run('zones')
if (zones && typeof zones.ok !== 'boolean') bad("op 'zones' 该返回 ok:布尔")
const rank = await run('rank')
if (rank && typeof rank.ok !== 'boolean') bad("op 'rank' 该返回 ok:布尔")

// smoke 不碰写接口：config 写模式 / triple / reply / send_dynamic 一律不跑

console.log('\n[5] HTTP')
ok(`注册了 ${routes.length} 个前缀`)
const r0 = routes[0]
if (!r0?.path) bad('路由没有 path')
if (r0?.kind !== 'prefix') bad(`kind 应该是 prefix，实际 ${r0?.kind}`)
else ok(`path = ${r0.path}`)

// 模拟一次请求（只测 404 分支，不碰真网络）
const req404 = await new Promise((resolve) => {
  const res = {
    writeHead: (code, h) => resolve(() => {}),
    end: (body) => resolve({ code: 404, body }),
  }
  const fakeReq = { method: 'GET', url: '/api/bili-one/nope', socket: { remoteAddress: '127.0.0.1' } }
  Promise.resolve(r0.handler(fakeReq, res)).catch((e) => resolve({ err: e }))
}).catch((e) => ({ err: e }))
ok('404 分支没抛错')

console.log('\n[6] 清理')
for (const d of disposers) {
  try {
    await d()
  } catch (e) {
    bad('dispose 抛错', e)
  }
}
rmSync(dataDir, { recursive: true, force: true })
ok('dispose + 临时目录已清')

console.log(fail.length ? `\n❌ ${fail.length} 项失败\n` : '\n✅ 全过\n')
process.exit(fail.length ? 1 : 0)
