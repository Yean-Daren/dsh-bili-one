/**
 * test/quota-hour.mjs —— 小时滑动窗口配额（矩阵 §5.2 P2 eyes）
 * node --test test/quota-hour.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeHourQuota } from '../lib/quota-hour.mjs'

function tmpFile() {
  return join(mkdtempSync(join(tmpdir(), 'qh-')), 'ledger.json')
}

test('窗口内累积计数正确', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  q.record('a'); q.record('a')
  const st = q.check('a')
  assert.equal(st.used, 2)
  assert.equal(st.ok, true)
})

test('过期笔数自动滚出窗口', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  q.record('a') // t=1000
  t = 1000 + 1000 + 1 // 刚好越过窗口（> cut）
  const st = q.check('a')
  assert.equal(st.used, 0)
})

test('超过 limit 时 check 变 ok:false 且 remainMs 是最早一笔的倒计时', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 2, windowMs: 1000, now: () => t })
  q.record('a'); q.record('a')
  const st = q.check('a')
  assert.equal(st.ok, false)
  assert.equal(st.remainMs, 1000 + 1000 - 1000) // 最早一笔 t=1000 + 1000 - now(1000) = 1000
  t = 1500
  assert.equal(q.check('a').remainMs, 500)
})

test('record 在超限时拒绝并带 why', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 1, windowMs: 1000, now: () => t })
  assert.equal(q.record('a').ok, true)
  const r2 = q.record('a')
  assert.equal(r2.ok, false)
  assert.match(r2.why, /quota:a/)
})

test('落盘失败不影响 check/record（file 是同名目录，rename 必败）', () => {
  // mkdirSync 先占住 file 位置为目录：writeFileSync(tmp) 成功、renameSync(tmp→目录) 必败
  // → saveLedger 返回 false。跨平台稳定，不依赖只读属性。
  const dir = mkdtempSync(join(tmpdir(), 'qh-ro-'))
  const asDir = join(dir, 'occupied') // 一个真实存在的目录当 file
  mkdirSync(asDir)
  let t = 1000
  const q = makeHourQuota({ file: asDir, limit: 5, windowMs: 1000, now: () => t })
  const r = q.record('a')
  assert.equal(r.ok, true) // 业务不挡
  assert.equal(r.persisted, false) // 落盘确实失败了
  // 内存账本继续工作
  assert.equal(q.check('a').used, 1)
  assert.equal(q.record('a').ok, true)
  assert.equal(q.check('a').used, 2)
})

test('坏文件当空账本读，不抛', () => {
  const f = tmpFile()
  writeFileSync(f, '{{{not json', 'utf8')
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  assert.equal(q.check('a').used, 0)
  assert.equal(q.record('a').ok, true) // 坏文件被覆盖成好账本
  const q2 = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  assert.equal(q2.check('a').used, 1)
})

test('结构不对的账本（对象套数组）也当空账本', () => {
  const f = tmpFile()
  writeFileSync(f, JSON.stringify({ a: { hits: 'oops' }, b: [1, 2] }), 'utf8')
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  assert.equal(q.check('a').used, 0)
  assert.equal(q.check('b').used, 0)
})

test('并发 record 不丢计数（同 key 连续打满）', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 10, windowMs: 1000, now: () => t })
  for (let i = 0; i < 10; i++) q.record('a')
  const st = q.check('a')
  assert.equal(st.used, 10)
  assert.equal(st.ok, false)
})

test('不同 key 各自计数互不干扰', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 2, windowMs: 1000, now: () => t })
  q.record('a'); q.record('a')
  assert.equal(q.record('b').ok, true) // b 还有额度
  assert.equal(q.check('a').used, 2)
  assert.equal(q.check('b').used, 1)
})

test('stats(key) 只读快照不写盘不清理', () => {
  const f = tmpFile()
  let t = 1000
  const q = makeHourQuota({ file: f, limit: 3, windowMs: 1000, now: () => t })
  q.record('a')
  const st = q.stats('a')
  assert.equal(st.used, 1)
  assert.equal(st.windowMs, 1000)
  // stats 不产生副作用：再 check 一次还是 1
  assert.equal(q.check('a').used, 1)
})

test('非法参数直接抛错（fail fast）', () => {
  assert.throws(() => makeHourQuota({}))
  assert.throws(() => makeHourQuota({ file: tmpFile(), limit: 0 }))
  assert.throws(() => makeHourQuota({ file: tmpFile(), windowMs: -1 }))
})

// ── 产品接线（库写得再好，不接等于没写）────────────────────────────
test('index.js 的看画面路径真的走了小时闸', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ makeHourQuota \} from '\.\/lib\/quota-hour\.mjs'/, 'index.js 没 import 小时配额')
  assert.match(src, /const hourQuota = makeHourQuota\(\{/, 'index.js 没建小时配额单例')
  assert.match(src, /function gateLook\(bvid, exec, kind\)/, '没有统一闸 gateLook')
  // 小时必须在日配额之前判：先看 hourQuota.check 的调用位置，再找 originQuota.judge
  const iHour = src.indexOf('const h = hourQuota.check(kind)')
  const iDay = src.indexOf("const g = originQuota.judge({ bvid, who: String(exec?.sessionId ?? ''), kind, source: 'tool' })")
  assert.ok(iHour > 0 && iDay > iHour, '闸的顺序不对：小时检查必须在日配额之前')
  // 两处看画面入口都必须换到 gateLook，不能再裸调 originQuota.judge
  assert.equal((src.match(/gateLook\(bvid, exec, '(look|debrief)'\)/g) || []).length, 2, 'look/debrief 两处入口没都改成 gateLook')
  assert.equal((src.match(/originQuota\.judge\('/g) || []).length, 0, '还有裸调 originQuota.judge 的入口')
})
