/**
 * write-probe.mjs —— 写操作格的「可还原证明」
 *
 * 背景：tool-probe 按三档纪律把 16 格写操作记成 SKIP（真实副作用、无 dryRun）。
 * 但主人 2026-12-12 的目标要求「68 格全部实测可用，非 SKIP 兜底」。
 * 折中办法就是把「能不能跑」换成「跑了能不能还原」——**本地副作用**的格可以真跑：
 *   执行前快照目标文件 → 真调产品接线 → 比对落盘变化 → 还原 → 再比对确认还原干净。
 *
 * 纪律（硬边界，不放开）：
 *   LOCAL  只碰本地文件（feedback.jsonl / 账本 / 待批请求）。进这个脚本。
 *   REMOTE 会对 B 站产生可见动作（评论 / 私信 / 动态 / 投稿 / 弹幕 / 建收藏夹）。
 *          **一律不进本脚本**，需要真发时必须先列清单给主人点头。
 *
 * 用法：
 *   node scripts/write-probe.mjs           跑全部 LOCAL 格
 *   node scripts/write-probe.mjs feedback  只跑指定格
 *   node scripts/write-probe.mjs --json    只输出 JSON
 */
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { existsSync, readFileSync, mkdirSync, copyFileSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

const ROOT = resolve(import.meta.dirname ?? '.', '..')
const mod = await import(pathToFileURL(resolve(ROOT, 'index.js')).href)

// ── 假 ctx：挂出箱子与独立工具（与 tool-probe.mjs 同一手法，但多收独立工具） ──
let boxDef = null
const toolDefs = new Map()
const routes = []
const ctx = {
  settings: { get: () => undefined },
  get: () => undefined,
  agents: { currentInitiator: () => undefined },
  webServer: { register: (spec) => routes.push(spec) },
  tools: { register: (def) => { if (def?.name && def?.execute) { toolDefs.set(def.name, def); if (!boxDef) boxDef = def } } },
  effect: () => () => {},
  subagents: undefined,
  log: () => {},
}
await mod.apply(ctx, {})
if (!toolDefs.size) { console.error('WRITE_PROBE_FAIL: 没有捕获到任何工具定义'); process.exit(2) }

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DATA_DIR = process.env.BILI_DATA_DIR || join(DSH_HOME, 'bili-one')
const BACKUP_DIR = join(DATA_DIR, '.write-probe-backup')

/** 取文件的行数 + 字节数 + 最后一行（不存在返回 null） */
function snap(file) {
  try {
    if (!existsSync(file)) return null
    const buf = readFileSync(file)
    const lines = buf.toString('utf8').split('\n').filter(Boolean)
    return { bytes: buf.length, lines: lines.length, last: (lines.at(-1) ?? '').slice(0, 160) }
  } catch { return null }
}

function backup(name, file) {
  mkdirSync(BACKUP_DIR, { recursive: true })
  const dst = join(BACKUP_DIR, name)
  if (existsSync(file)) copyFileSync(file, dst)
  else rmSync(dst, { force: true })
  return dst
}

function restore(name, file) {
  const src = join(BACKUP_DIR, name)
  if (existsSync(src)) copyFileSync(src, file)
  else rmSync(file, { force: true })
}

// ── LOCAL 格清单：每格 = 目标文件 + 真调 + 预期落盘变化 ──────────────────
const LOCAL = [
  {
    op: 'feedback',
    args: { bvid: 'BV1PUWX69EDC', action: 'skip' },
    file: () => join(DATA_DIR, 'feedback.jsonl'),
    change: '追加一行（bvid + action=skip + 时间戳）',
  },
]

const only = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => a.replace(/^bili_/, ''))
const jsonOnly = process.argv.includes('--json')

const rows = []
for (const spec of LOCAL) {
  if (only.length && !only.includes(spec.op)) continue
  const file = spec.file()
  const name = spec.op + '.bak'
  const label = 'bili_' + spec.op

  if (!boxDef?.execute) {
    rows.push({ op: spec.op, kind: 'ERR', note: '箱子没捕获到（apply 失败）' })
    if (!jsonOnly) console.error(`[ERR] ${label} — 箱子没捕获到`)
    continue
  }

  const before = snap(file)
  backup(name, file)
  const t0 = Date.now()
  let out = null, err = null
  try {
    out = await boxDef.execute({ op: spec.op, ...spec.args }, {})
  } catch (e) { err = e }
  const ms = Date.now() - t0
  const after = snap(file)
  restore(name, file)
  const restored = snap(file)

  const changed = JSON.stringify(before) !== JSON.stringify(after)
  const clean = JSON.stringify(before) === JSON.stringify(restored)
  const kind = err ? 'ERR' : !changed ? 'NO-CHANGE' : clean ? 'WRITE-OK' : 'DIRTY'

  rows.push({
    op: spec.op,
    kind, ms,
    note: err ? String(err?.message ?? err).slice(0, 200) : `${spec.change}`,
    file,
    before, after, restored,
    out: out && typeof out === 'object' ? Object.fromEntries(Object.entries(out).slice(0, 6)) : out,
  })
  if (!jsonOnly) {
    const tag = kind === 'WRITE-OK' ? '写成功且已还原' : kind === 'NO-CHANGE' ? '没写进去（可疑）' : kind === 'DIRTY' ? '还原不干净！' : '抛错'
    console.error(`[${kind}] ${label} ${ms}ms — ${tag}${err ? ' ' + err.message : ''}`)
    console.error(`        落盘 ${before?.lines ?? 0} → ${after?.lines ?? 0} 行，还原后 ${restored?.lines ?? 0} 行`)
  }
}

if (jsonOnly) console.log(JSON.stringify({ dataDir: DATA_DIR, rows }, null, 2))
else {
  const tally = {}
  for (const r of rows) tally[r.kind] = (tally[r.kind] || 0) + 1
  console.log('\n=== 汇总 ===')
  for (const [k, v] of Object.entries(tally)) console.log(`  ${k}\t${v}`)
  if (rows.some((r) => r.kind === 'DIRTY')) process.exitCode = 1
}
