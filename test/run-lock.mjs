// 运行锁 run-lock.json + 看门狗（矩阵 :95）— test/run-lock.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeRunLock, judgeLock, readLock, DEFAULT_TTL_MS } from '../lib/run-lock.mjs'

const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const tmp = mkdtempSync(join(tmpdir(), 'bili-runlock-'))
test.after(() => { try { rmSync(tmp, { recursive: true, force: true }) } catch {} })
let seq = 0
const lockPath = () => join(tmp, `lock-${++seq}.json`)
const aliveSet = new Set([4242, 5151])
const pidAlive = (p) => aliveSet.has(Number(p))

test('judgeLock：无锁 / 空锁', () => {
  assert.equal(judgeLock(null, { now: 1000, pid: 1, pidAlive }).reason, 'no-lock')
  assert.equal(judgeLock({ pid: 0, ts: 0 }, { now: 1000, pid: 1, pidAlive }).reason, 'free')
})

test('judgeLock：别人的新鲜锁 + 活着 ⇒ held', () => {
  const v = judgeLock({ pid: 4242, ts: 1000 }, { ttlMs: 600_000, now: 2000, pid: 1, pidAlive })
  assert.equal(v.held, true)
  assert.equal(v.reason, 'other-alive')
})

test('judgeLock：别人的锁但进程已死 ⇒ 不算占用', () => {
  const v = judgeLock({ pid: 9999, ts: 1000 }, { ttlMs: 600_000, now: 2000, pid: 1, pidAlive })
  assert.equal(v.held, false)
  assert.equal(v.stale, true)
  assert.equal(v.reason, 'dead')
})

test('judgeLock：过期（左闭右开 age>=ttl）⇒ stale expired', () => {
  const a = judgeLock({ pid: 4242, ts: 1000 }, { ttlMs: 600_000, now: 601_000, pid: 1, pidAlive })
  assert.equal(a.held, false); assert.equal(a.reason, 'expired')
  const b = judgeLock({ pid: 4242, ts: 1000 }, { ttlMs: 600_000, now: 600_999, pid: 1, pidAlive })
  assert.equal(b.held, true)
})

test('judgeLock：自己的锁 ⇒ mine（不算占着，可重入）', () => {
  const v = judgeLock({ pid: 7, ts: 1000 }, { ttlMs: 600_000, now: 2000, pid: 7, pidAlive })
  assert.equal(v.held, false); assert.equal(v.mine, true); assert.equal(v.reason, 'mine')
})

test('acquire 写纸条 {pid,ts,why}；release 只放自己的，放完是空锁', () => {
  const file = lockPath()
  let t = 5000
  const l = makeRunLock({ file, now: () => t, pid: 7, pidAlive })
  const r = l.acquire('auto')
  assert.equal(r.ok, true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { pid: 7, ts: 5000, why: 'auto' })
  // 别人来抢：这锁是新鲜的、pid 7 活着（pidAlive 没登记 7 → 视为死？用显式 alive 集）
  const other = makeRunLock({ file, now: () => t, pid: 8, pidAlive: () => true })
  const r2 = other.acquire('auto')
  assert.equal(r2.ok, false)
  assert.equal(r2.holder.pid, 7)
  // other 不能放走 l 的锁
  other.release()
  assert.equal(readLock(file).pid, 7)
  // 自己放锁 → pid 0
  l.release()
  assert.deepEqual(readLock(file), { pid: 0, ts: 0 })
  // 空锁不算占用：别人可拿
  assert.equal(other.acquire('auto').ok, true)
})

test('acquire：过期锁被接管（cleared:true）且覆盖为我的 pid', () => {
  const file = lockPath()
  writeFileSync(file, JSON.stringify({ pid: 4242, ts: 0, why: 'old' }), 'utf8')
  const l = makeRunLock({ file, now: () => DEFAULT_TTL_MS + 1, pid: 9, pidAlive })
  const r = l.acquire('auto')
  assert.equal(r.ok, true); assert.equal(r.cleared, true)
  assert.equal(readLock(file).pid, 9)
})

test('acquire：别人的锁但进程已死 ⇒ 照拿', () => {
  const file = lockPath()
  writeFileSync(file, JSON.stringify({ pid: 9999, ts: 1000, why: 'x' }), 'utf8')
  const l = makeRunLock({ file, now: () => 2000, pid: 9, pidAlive })
  const r = l.acquire('auto')
  assert.equal(r.ok, true); assert.equal(r.cleared, true)
})

test('heartbeat：只续自己的锁；会给 ts 刷新', () => {
  const file = lockPath()
  let t = 1000
  const l = makeRunLock({ file, now: () => t, pid: 7, pidAlive })
  l.acquire('auto')
  t = 5000
  assert.equal(l.heartbeat('auto'), true)
  assert.equal(readLock(file).ts, 5000)
  const other = makeRunLock({ file, now: () => t, pid: 8, pidAlive: () => true })
  assert.equal(other.heartbeat('auto'), false)
  assert.equal(readLock(file).pid, 7)
})

test('watchdog：锁新鲜 ⇒ 不动', () => {
  const file = lockPath()
  let t = 1000
  const kills = []
  writeFileSync(file, JSON.stringify({ pid: 4242, ts: 1000, why: 'auto' }), 'utf8')
  const l = makeRunLock({ file, now: () => t, pid: 7, pidAlive, kill: (p, s) => kills.push([p, s]) })
  const r = l.watchdog()
  assert.equal(r.killed, false); assert.equal(r.stale, false); assert.equal(kills.length, 0)
})

test('watchdog：过期 + 进程活着 ⇒ SIGTERM，graceMs 后仍在再 SIGKILL', () => {
  const file = lockPath()
  let t = 700_000
  const kills = []
  const timers = []
  writeFileSync(file, JSON.stringify({ pid: 4242, ts: 0, why: 'auto' }), 'utf8')
  const l = makeRunLock({
    file, now: () => t, pid: 7, pidAlive, graceMs: 5000,
    kill: (p, s) => kills.push([p, s]),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return { unref() {} } },
    clearTimer: () => {},
  })
  const r = l.watchdog()
  assert.equal(r.killed, true); assert.equal(r.pid, 4242); assert.equal(r.reason, 'expired')
  assert.deepEqual(kills, [[4242, 'SIGTERM']])
  assert.equal(timers.length, 1); assert.equal(timers[0].ms, 5000)
  timers[0].fn() // 5 秒后进程还在
  assert.deepEqual(kills, [[4242, 'SIGTERM'], [4242, 'SIGKILL']])
})

test('watchdog：过期 + 进程已死 ⇒ 只清锁，不发信号', () => {
  const file = lockPath()
  const kills = []
  writeFileSync(file, JSON.stringify({ pid: 9999, ts: 0, why: 'auto' }), 'utf8')
  const l = makeRunLock({ file, now: () => 100_000_000, pid: 7, pidAlive, kill: (p, s) => kills.push([p, s]) })
  const r = l.watchdog()
  assert.equal(r.killed, false); assert.equal(r.freed, true)
  assert.equal(kills.length, 0)
  assert.deepEqual(readLock(file), { pid: 0, ts: 0 })
})

test('watchdog：SIGTERM 后进程自己退了 ⇒ 不再 SIGKILL', () => {
  const file = lockPath()
  const kills = []
  const timers = []
  writeFileSync(file, JSON.stringify({ pid: 4242, ts: 0, why: 'auto' }), 'utf8')
  let alive = true
  const l = makeRunLock({
    file, now: () => 100_000_000, pid: 7, pidAlive: () => alive,
    kill: (p, s) => kills.push([p, s]),
    setTimer: (fn, ms) => { timers.push(fn); return { unref() {} } }, clearTimer: () => {},
  })
  l.watchdog()
  alive = false // 进程收到 SIGTERM 后退了
  timers[0]()
  assert.deepEqual(kills, [[4242, 'SIGTERM']])
})

test('fail-open：锁文件写不进（目录不存在）⇒ 照样放行并标 failOpen', () => {
  const file = join(tmp, 'no-such-dir', 'run-lock.json')
  const logs = []
  const l = makeRunLock({ file, pid: 7, pidAlive, log: (m) => logs.push(m) })
  const r = l.acquire('auto')
  assert.equal(r.ok, true); assert.equal(r.failOpen, true)
  assert.ok(logs.some((m) => m.includes('运行锁读写失败')))
})

test('index.js 接线：import + 单例（paths.dir/run-lock.json）+ tick 里 watchdog/acquire/heartbeat/release', () => {
  assert.match(idx, /import \{ makeRunLock \} from '\.\/lib\/run-lock\.mjs'/)
  assert.match(idx, /const runLock = makeRunLock\(\{ file: join\(paths\.dir, 'run-lock\.json'\), log \}\)/)
  const tick = idx.slice(idx.indexOf('async function tick()'), idx.indexOf('async function inboxTick'))
  assert.ok(tick.includes('runLock.watchdog()'), 'tick 里先看门狗')
  assert.ok(tick.includes("runLock.acquire('auto')"), 'tick 里占锁')
  assert.ok(tick.includes("runLock.heartbeat('auto')"), 'tick 里心跳续锁')
  const fin = tick.slice(tick.indexOf('} finally {'))
  assert.ok(fin.includes('runLock.release()'), 'finally 里放锁')
  assert.ok(tick.indexOf('runLock.acquire') < tick.indexOf('await runScheduledRound'), '先占锁再跑')
})
