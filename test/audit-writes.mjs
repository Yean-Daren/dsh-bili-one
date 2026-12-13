// 写路径闸审计的回归：钉死「哪 8 格必须有 reason 闸」「哪 6 格是本机动作、不需要」。
// 新增写工具时若忘了给 reason 闸，这里会红——逼回头看 index.js。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

function runAudit() {
  return execFileSync(process.execPath, [join(ROOT, 'scripts/audit-writes.mjs')], { encoding: 'utf8', cwd: ROOT })
}

/** 解析脚本输出的表格行 → Map<工具名, 行原文> */
function parseRows(out) {
  const m = new Map()
  for (const line of out.split(/\r?\n/)) {
    const g = line.match(/^\| `(bili_[a-z_]+)` \|(.*)\|\s*$/)
    // 第一列是 reason 闸，后面还有 force/dryRun/confirm/开关/房间校验 —— 各列分开存，
    // 否则「房间校验 ✅」会被误当成「有 reason 闸」。
    if (g) m.set(g[1], g[2].split('|').map((x) => x.trim()))
  }
  return m
}

// 对 B 站账号侧真写：必须有 reason 闸
const MUST_HAVE_REASON = [
  'bili_reply', 'bili_del_reply', 'bili_triple', 'bili_fav_create',
  'bili_fav_deal', 'bili_send_message', 'bili_send_dynamic', 'bili_live_send',
]

// 本机动作（写本机名单 / 申请单 / 开关本机进程）：不该有 reason 闸，加了是无意义摩擦
const MUST_NOT_HAVE_REASON = [
  'bili_live_allow', 'bili_live_request',
  'bili_live_watch_start', 'bili_live_watch_stop',
  'bili_live_audio_start', 'bili_live_audio_stop',
]

test('审计脚本能跑，且覆盖 write-guard 的全部写工具', () => {
  const out = runAudit()
  const rows = parseRows(out)
  const guard = readFileSync(join(ROOT, 'lib/write-guard.mjs'), 'utf8')
  const names = [...guard.matchAll(/^\s{2}'(bili_[a-z_]+)',?$/gm)].map((m) => m[1])
  assert.ok(names.length >= 14, `write-guard 里读到 ${names.length} 个写工具，少于 14`)
  for (const n of names) assert.ok(rows.has(n), `审计表里缺 ${n}（脚本的 REG 映射或 index.js 的 name 变了）`)
})

test('对 B 站真写的 8 格必须有 requireReason 闸', () => {
  const rows = parseRows(runAudit())
  for (const t of MUST_HAVE_REASON) {
    const cols = rows.get(t)
    assert.ok(cols, `审计表里没有 ${t}`)
    assert.match(cols[0], /✅/, `${t} 失去了 reason 闸——撤回/发评/投币/收藏/私信/动态/弹幕这几格不能靠 traffic 写闸兜底`)
  }
})

test('本机动作的 6 格不该出现 reason 闸（加了是无意义摩擦）', () => {
  const rows = parseRows(runAudit())
  for (const t of MUST_NOT_HAVE_REASON) {
    const cols = rows.get(t)
    assert.ok(cols, `审计表里没有 ${t}`)
    assert.doesNotMatch(cols[0], /✅/, `${t} 是本机动作，出现了 reason 闸，请确认是否有意`)
  }
})

test('14 个写工具全都有房间校验或设置开关或参数闸，没有裸奔格', () => {
  const rows = parseRows(runAudit())
  for (const [t, cols] of rows) {
    // 除 reason 列外，force/dryRun/confirm/开关/房间校验 至少要有一列有内容
    const others = cols.slice(1).filter((c) => c && c !== '—')
    assert.ok(cols[0].includes('✅') || others.length > 0, `${t} 这一格看不到任何闸`)
  }
})
