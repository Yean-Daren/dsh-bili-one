#!/usr/bin/env node
/**
 * scripts/await.mjs —— 廉价监听叫醒（comment / dm）。不调模型。
 * ============================================================================
 * 用法:
 *   node scripts/await.mjs --kind comment --minutes 60 --interval 60 [--only-owner <mid>] [--since <unix秒>] [--home <dir>]
 *   node scripts/await.mjs --kind dm --minutes 60 --interval 60 [--home <dir>]
 *   node scripts/await.mjs --kind comment --once        # 只看一眼当前状态（快速自检）
 *
 * 退出码: 0 = 命中（stdout 打 `COMMENT_HIT {...}` / `DM_HIT {...}`）；3 = 超时无命中；1 = 启动失败（凭证/参数）。
 * 设计: 照 dsh-bili-whale tools/commands/comment-await.mjs ——
 *   - 首轮作 baseline，只报之后的新消息（或 --since 之后的）；
 *   - 后台跑，命中即退；DSH 后台任务结束会叫醒 agent，全程 0 token；
 *   - 只认凭证里的 cookie 直连 msgfeed（不依赖 vendor MCP / venv）。
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDataDir, createPaths } from '../lib/paths.mjs'
import { readCred } from '../lib/cred.mjs'
import { getJson } from '../lib/bili.mjs'
import { makeMsgfeed } from '../lib/msgfeed.mjs'
import { watchLoop } from '../lib/await-wake.mjs'

export function parseArgs(argv) {
  const out = { kind: 'comment', minutes: 60, interval: 60, onlyOwner: 0, since: 0, once: false, home: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--kind') out.kind = String(next() || 'comment')
    else if (a === '--minutes') out.minutes = Number(next())
    else if (a === '--interval') out.interval = Number(next())
    else if (a === '--only-owner') out.onlyOwner = Number(next()) || 0
    else if (a === '--since') out.since = Number(next()) || 0
    else if (a === '--home') out.home = String(next() || '')
    else if (a === '--once') out.once = true
  }
  if (out.kind !== 'comment' && out.kind !== 'dm') out.kind = 'comment'
  if (!Number.isFinite(out.minutes) || out.minutes <= 0) out.minutes = 60
  if (!Number.isFinite(out.interval) || out.interval < 5) out.interval = 60
  return out
}

/** 找能用的凭证：先 paths.credential，再 credentials/ 目录里挑最近修改的一份。 */
function findCred(paths) {
  const tries = []
  if (existsSync(paths.credential)) tries.push(paths.credential)
  try {
    const dir = join(paths.dir, 'credentials')
    if (existsSync(dir)) {
      const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
        .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
      for (const { f } of files) tries.push(join(dir, f))
    }
  } catch { /* ignore */ }
  // 判据分两档（照 index.js 的 readCred 只认 sessdata）：先找四字段全齐的，
  // 没有就退而求其次收「有 sessdata 的」——buvid4 缺失不挡只读监听（msgfeed 读接口只认 cookie）。
  let loose = null
  for (const p of tries) {
    const r = readCred(p)
    if (r.ok) return { ok: true, value: r.value, file: p }
    if (!loose && r.why === 'incomplete' && r.value && r.value.sessdata) loose = { ok: true, value: r.value, file: p, partial: r.missing }
  }
  if (loose) return loose
  const first = tries[0] ? readCred(tries[0]) : { ok: false, why: 'enoent' }
  return { ok: false, why: first.why || 'enoent', missing: first.missing, file: tries[0] || paths.credential }
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const dataDir = resolveDataDir(args.home || undefined)
  const paths = createPaths(dataDir)
  const cred = findCred(paths)
  if (!cred.ok) {
    console.log(JSON.stringify({ ok: false, event: 'AWAIT_ERROR', why: `凭证不可用：${cred.why}${cred.missing ? `（缺 ${cred.missing.join(',')}）` : ''}`, file: cred.file }))
    process.exit(1)
  }
  const mf = makeMsgfeed({ getJson, readCred: () => cred.value })

  const poll = async () => {
    if (args.kind === 'dm') {
      const u = await mf.unread()
      if (!u.ok) return { ok: false, why: u.why }
      return { ok: true, items: [{ kind: 'dm', id: `chat:${u.chat ?? 0}`, chat: u.chat ?? 0, at: Date.now() }] }
    }
    const [r1, r2] = await Promise.all([mf.replies(20), mf.atme(15)])
    if (!r1.ok && !r2.ok) return { ok: false, why: r1.why || r2.why }
    let items = [...(r1.items || r2.items || [])]
    if (r1.ok && r2.ok) items = [...r1.items, ...r2.items]
    if (args.onlyOwner) items = items.filter((it) => Number(it.mid) === args.onlyOwner)
    return { ok: true, items }
  }

  if (args.once) {
    poll().then((r) => {
      console.log(JSON.stringify({ ok: !!r.ok, event: 'AWAIT_ONCE', kind: args.kind, count: (r.items || []).length, items: (r.items || []).slice(0, 10), why: r.why }))
      process.exit(r.ok ? 0 : 1)
    })
    return
  }

  const timeoutMin = args.minutes
  watchLoop({ poll, intervalMs: Math.round(args.interval * 1000), minutes: timeoutMin, since: args.since || 0 }).then((res) => {
    if (res.hit) {
      const tag = args.kind === 'dm' ? 'DM_HIT' : 'COMMENT_HIT'
      console.log(`${tag} ${JSON.stringify({ kind: args.kind, items: res.items, rounds: res.rounds, elapsedMs: res.elapsedMs })}`)
      process.exit(0)
    }
    console.log(JSON.stringify({ ok: false, event: 'AWAIT_TIMEOUT', kind: args.kind, minutes: timeoutMin, rounds: res.rounds, elapsedMs: res.elapsedMs, lastError: res.lastError ?? null }))
    process.exit(3)
  })
}

import { pathToFileURL } from 'node:url'

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
