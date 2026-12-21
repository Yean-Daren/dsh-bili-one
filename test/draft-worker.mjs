import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeDraftWorker, DRAFT_MAX_FAILS } from '../lib/draft-worker.mjs'
import { saveDraft, decideDraft, listDrafts } from '../lib/reply-draft.mjs'
import { takeLock, releaseLock } from '../lib/dm-watch.mjs'
import { DEFAULTS } from '../lib/config.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const NOW = new Date(2026, 11, 21, 10, 0, 0).getTime()
const MIN = 60_000

function mk(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bili-draft-worker-'))
  const t = { v: NOW }
  const sent = []
  const cfg = { draftWorkerOn: true, draftPerDay: 5, draftGapMin: 5, ...(over.cfg || {}) }
  const draftFile = join(dir, 'reply-drafts.json')
  let sendResult = { ok: true }
  const w = makeDraftWorker({
    file: join(dir, 'draft-worker.json'),
    draftFile,
    lockFile: join(dir, 'draft-worker.lock'),
    cfgGet: () => cfg,
    send: async (d) => {
      sent.push(d.id)
      if (over.send) return over.send(d)
      if (sendResult && sendResult.ok === false) return sendResult
      // 真实接线里是 bili_reply({draftId}) 把草稿标 sent；这里模拟同一语义
      decideDraft(draftFile, d.id, 'sent', { rpid: '1' }, { now: t.v })
      return sendResult
    },
    now: () => t.v,
  })
  return {
    dir, t, cfg, sent, draftFile, w,
    setSendResult: (r) => { sendResult = r },
    addDraft: (text, at = t.v) => saveDraft(draftFile, { text, bvid: 'BV1test', at }, { now: at }).id,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

test('默认关：draftWorkerOn 不是 true 就不动草稿、不发', async () => {
  const h = mk({ cfg: { draftWorkerOn: false } })
  h.addDraft('草稿一')
  const r = await h.w.tick()
  assert.equal(r.ran, false)
  assert.equal(r.why, 'off')
  assert.equal(h.sent.length, 0)
  assert.equal(listDrafts(h.draftFile, { status: 'pending' }).length, 1)
  h.cleanup()
})

test('没有 pending 草稿 → idle', async () => {
  const h = mk()
  const r = await h.w.tick()
  assert.equal(r.why, 'idle')
  assert.equal(h.sent.length, 0)
  h.cleanup()
})

test('最早的一条 pending 先发（旧账先还），每 tick 只发一条', async () => {
  const h = mk()
  const a = h.addDraft('老草稿', NOW - 2000)
  const b = h.addDraft('新草稿', NOW - 1000)
  const r = await h.w.tick()
  assert.equal(r.why, 'sent')
  assert.equal(r.id, a)
  assert.deepEqual(h.sent, [a])
  // 第二条还在等间隔闸
  const r2 = await h.w.tick()
  assert.equal(r2.ran, false)
  assert.equal(r2.why, 'gap')
  h.cleanup()
})

test('间隔闸：两次发送至少隔 draftGapMin 分钟', async () => {
  const h = mk({ cfg: { draftGapMin: 5 } })
  const a = h.addDraft('一', NOW - 3000)
  const b = h.addDraft('二', NOW - 2000)
  assert.equal((await h.w.tick()).why, 'sent')
  h.t.v += 4 * MIN
  assert.equal((await h.w.tick()).why, 'gap')
  h.t.v += 1 * MIN
  const r = await h.w.tick()
  assert.equal(r.why, 'sent')
  assert.equal(r.id, b)
  assert.equal(h.sent.length, 2)
  h.cleanup()
})

test('日额度闸：draftPerDay=2 → 发满两条后 quota；换日清零后可再发', async () => {
  const h = mk({ cfg: { draftPerDay: 2, draftGapMin: 1 } })
  const a = h.addDraft('一', NOW - 3000)
  const b = h.addDraft('二', NOW - 2000)
  const c = h.addDraft('三', NOW - 1000)
  assert.equal((await h.w.tick()).id, a)
  h.t.v += 2 * MIN
  assert.equal((await h.w.tick()).id, b)
  h.t.v += 2 * MIN
  const r = await h.w.tick()
  assert.equal(r.ran, true)
  assert.equal(r.why, 'quota')
  assert.equal(r.sentToday, 2)
  assert.equal(r.quota, 2)
  // 第二天（过了整日 + 间隔）
  h.t.v = new Date(2026, 11, 22, 9, 0, 0).getTime()
  const r2 = await h.w.tick()
  assert.equal(r2.why, 'sent')
  assert.equal(r2.id, c)
  assert.equal(r2.sentToday, 1)
  h.cleanup()
})

test('draftPerDay=0 等于关闸：一条都不发', async () => {
  const h = mk({ cfg: { draftPerDay: 0 } })
  h.addDraft('一')
  const r = await h.w.tick()
  assert.equal(r.why, 'quota')
  assert.equal(h.sent.length, 0)
  h.cleanup()
})

test('发送失败：同一条失败 DRAFT_MAX_FAILS 次后不再自动重试，换下一条', async () => {
  const h = mk({ cfg: { draftGapMin: 1, draftPerDay: 20 }, send: () => ({ ok: false, why: '被闸挡住' }) })
  const bad = h.addDraft('坏', NOW - 3000)
  const good = h.addDraft('好', NOW - 2000)
  assert.equal((await h.w.tick()).id, bad)
  h.t.v += 2 * MIN
  assert.equal((await h.w.tick()).id, bad)
  h.t.v += 2 * MIN
  const r = await h.w.tick()
  assert.ok(DRAFT_MAX_FAILS >= 2)
  assert.equal(r.id, good)
  assert.equal(h.sent.filter((x) => x === bad).length, DRAFT_MAX_FAILS)
  // 失败那条仍留在 pending，等人工处理（不静默丢）
  const pend = listDrafts(h.draftFile, { status: 'pending' }).map((d) => d.id)
  assert.ok(pend.includes(bad))
  h.cleanup()
})

test('跨宿主锁：别的宿主持锁（活 pid）就 locked，释放后可发', async () => {
  const h = mk()
  h.addDraft('一')
  const lockFile = join(h.dir, 'draft-worker.lock')
  takeLock(lockFile, { now: () => h.t.v, pid: process.ppid })
  const r = await h.w.tick()
  assert.equal(r.ran, false)
  assert.equal(r.why, 'locked')
  assert.equal(h.sent.length, 0)
  releaseLock(lockFile, { now: () => h.t.v })
  const r2 = await h.w.tick()
  assert.equal(r2.why, 'sent')
  h.cleanup()
})

test('坏状态文件当空账本，不炸', async () => {
  const h = mk()
  writeFileSync(join(h.dir, 'draft-worker.json'), '{not json', 'utf8')
  h.addDraft('一')
  const r = await h.w.tick()
  assert.equal(r.why, 'sent')
  h.cleanup()
})

test('status()：开关/今日额度/间隔/待发/失败数', async () => {
  const h = mk({ cfg: { draftPerDay: 3, draftGapMin: 7 } })
  h.addDraft('一', NOW - 1000)
  h.addDraft('二', NOW)
  await h.w.tick()
  const s = h.w.status()
  assert.equal(s.on, true)
  assert.equal(s.sentToday, 1)
  assert.equal(s.quota, 3)
  assert.equal(s.gapMin, 7)
  assert.equal(s.pending, 1)
  assert.equal(s.lastWhy, 'sent')
  h.cleanup()
})

test('配置键：默认关、有日额度与间隔、在 schema/coerce 里', () => {
  assert.equal(DEFAULTS.draftWorkerOn, false)
  assert.ok(Number.isFinite(DEFAULTS.draftPerDay) && DEFAULTS.draftPerDay > 0)
  assert.ok(Number.isFinite(DEFAULTS.draftGapMin) && DEFAULTS.draftGapMin > 0)
  const src = readFileSync(join(ROOT, 'lib/config.mjs'), 'utf8')
  assert.ok(src.includes('draftWorkerOn: false'))
  assert.ok(src.includes('draftPerDay: Schemastery'))
  assert.ok(src.includes('draftGapMin: Schemastery'))
  assert.ok(src.includes('c.draftWorkerOn = !!c.draftWorkerOn'))
  assert.ok(src.includes('clampInt(c.draftPerDay, 0, 50'))
  assert.ok(src.includes('clampInt(c.draftGapMin, 1, 120'))
})

test('产品接线：index.js 真的 import 了 makeDraftWorker、定时器里 tick、/status 里有状态', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(src.includes("import { makeDraftWorker } from './lib/draft-worker.mjs'"), '缺 import')
  assert.ok(src.includes('const draftWorker = makeDraftWorker({'), '没构造 worker')
  assert.ok(src.includes("draftFile: DRAFT_FILE()"), '没接到 reply-drafts.json')
  assert.ok(src.includes("call('bili_reply', { draftId: d.id,"), 'send 没走 bili_reply draftId')
  assert.ok(src.includes("{ write: true, kind: 'reply' }"), 'send 没走写闸')
  assert.ok(src.includes('draftWorkerTick().catch('), '定时器没 tick')
  assert.ok(src.includes('draftWorker: draftWorker.status()'), '/status 没暴露状态')
})

test('草稿模式闸：draftWorkerOn 开着时 bili_reply 只放行 dryRun 与 worker 代发', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(src.includes('let draftWorkerSending = false'), '缺 worker 代发旗')
  assert.ok(src.includes("if (cfg.draftWorkerOn === true && !args.dryRun && !draftWorkerSending)"), '缺草稿模式闸')
  assert.ok(src.includes("code: 'DRAFT_MODE'"), '缺 DRAFT_MODE 码')
  assert.ok(src.includes('if (!cfg.autoComment && !args.force && !draftWorkerSending)'), 'autoComment 闸没给 worker 放行')
})
