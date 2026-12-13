#!/usr/bin/env node
/**
 * 写路径闸审计：扫 lib/write-guard.mjs 的 WRITE_TOOLS，逐格读 index.js 的 execute，
 * 输出「这格有哪些闸」的表格。只读源码、不调任何工具、不含副作用。
 * 用法：node scripts/audit-writes.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
const { WRITE_TOOLS, READ_ACTIONS } = await import(pathToFileURL(join(ROOT, 'lib/write-guard.mjs')).href)
const tools = [...WRITE_TOOLS]
// write-guard 名 → index.js 注册名（历史命名不一致，实测得出）
const REG = { bili_del_reply: 'bili_del', bili_fav_deal: 'bili_favorite' }
const rows = []
for (const t of tools) {
  const reg = REG[t] || t
  const i = src.indexOf(`name: '${reg}'`)
  if (i < 0) { rows.push({ t, found: false }); continue }
  const seg = src.slice(i, i + 4000)
  const hasReason = /requireReason\(/.test(seg)
  const reasonName = (seg.match(/requireReason\('([^']+)'/) || [])[1] || ''
  const hasForce = /\bforce\b/.test(seg)
  const hasDry = /\bdryRun\b/.test(seg)
  const hasConfirm = /\bconfirm\b/.test(seg)
  const cfgGate = [...seg.matchAll(/cfg\.([A-Za-z]+)/g)].map(m => m[1]).filter((v, k, a) => a.indexOf(v) === k)
  const needRoom = /needRoom\(/.test(seg)
  rows.push({ t, found: true, hasReason, reasonName, hasForce, hasDry, hasConfirm, cfgGate, needRoom, readAct: READ_ACTIONS[t] || null })
}
console.log('| 写工具 | reason 闸 | force | dryRun | confirm | 设置开关 | 房间校验 |')
console.log('|---|---|---|---|---|---|---|')
for (const r of rows) {
  if (!r.found) { console.log(`| \`${r.t}\` | ❌ 未找到定义 | | | | | |`); continue }
  console.log(`| \`${r.t}\` | ${r.hasReason ? '✅ ' + r.reasonName : '❌'} | ${r.hasForce ? '✅' : '—'} | ${r.hasDry ? '✅' : '—'} | ${r.hasConfirm ? '✅' : '—'} | ${r.cfgGate.length ? r.cfgGate.join(',') : '—'} | ${r.needRoom ? '✅' : '—'} |`)
}
const noReason = rows.filter(r => r.found && !r.hasReason).map(r => r.t)
console.log('\n无 requireReason 的：' + (noReason.length ? noReason.join(', ') : '无'))
