import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  resolveDsh, buildDutyArgs, dutyPrompt, makeDutyRunner,
  DEFAULT_DUTY_TIMEOUT_MS, DUTY_LOCK_FILE,
} from '../lib/duty-run.mjs'

function fakeChild(pid = 4242) {
  const c = new EventEmitter()
  c.pid = pid
  c.stdout = new EventEmitter()
  c.stderr = new EventEmitter()
  c.killed = []
  c.kill = (sig) => { c.killed.push(sig) }
  return c
}

test('常量：超时 20 分钟，锁文件名 duty-lock.json', () => {
  assert.equal(DEFAULT_DUTY_TIMEOUT_MS, 20 * 60_000)
  assert.equal(DUTY_LOCK_FILE, 'duty-lock.json')
})

test('resolveDsh: 挑第一个存在的 lib/bin.js；没有 ⇒ missing+hint', () => {
  const r = resolveDsh({ cliCandidates: ['/no/a.js', '/yes/b.js'], exists: (p) => p === '/yes/b.js' })
  assert.equal(r.missing, false)
  assert.equal(r.cli, '/yes/b.js')
  assert.deepEqual(r.args, ['/yes/b.js'])
  const m = resolveDsh({ cliCandidates: ['/no/a.js'], exists: () => false })
  assert.equal(m.missing, true)
  assert.match(m.hint, /找不到 DSH CLI/)
})

test('buildDutyArgs: --profile / --patch / prompt 顺序', () => {
  assert.deepEqual(
    buildDutyArgs({ dshArgs: ['cli.js'], profile: 'bili-duty', overlay: 'ov.yml', prompt: 'hi' }),
    ['cli.js', '--profile', 'bili-duty', '--patch', 'ov.yml', 'hi'],
  )
  assert.deepEqual(buildDutyArgs({ dshArgs: ['cli.js'] }), ['cli.js'])
})

test('dutyPrompt: 带原因，收尾一句', () => {
  const p = dutyPrompt('auto')
  assert.ok(p.includes('auto'))
  assert.ok(p.includes('bili_scan'))
  assert.ok(p.includes('写闸'))
})

test('makeDutyRunner: 无 CLI ⇒ missing，不碰锁、不 spawn', () => {
  let acquires = 0, spawns = 0
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { acquires++; return { ok: true } }, release() {} },
    spawn() { spawns++; return fakeChild() },
    resolve: () => ({ missing: true, hint: 'no cli' }),
    log: () => {},
  })
  const out = r.run('manual')
  assert.equal(out.ok, false)
  assert.equal(out.missing, true)
  assert.match(out.hint, /no cli/)
  assert.equal(acquires, 0)
  assert.equal(spawns, 0)
  assert.equal(r.status().running, false)
})

test('makeDutyRunner: 锁被别人占 ⇒ busy，不 spawn', () => {
  let spawns = 0
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { return { ok: false, holder: { pid: 1 } } }, release() {} },
    spawn() { spawns++; return fakeChild() },
    resolve: () => ({ missing: false, command: 'node', args: ['cli.js'] }),
    log: () => {},
  })
  const out = r.run('auto')
  assert.equal(out.ok, false)
  assert.equal(out.busy, true)
  assert.equal(out.holder.pid, 1)
  assert.equal(spawns, 0)
})

test('makeDutyRunner: 正常跑：spawn 成功 + stdout 进日志 + status running + exit 后释放锁', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-duty-run-'))
  try {
    const logFile = join(dir, 'duty.log')
    const child = fakeChild(777)
    let released = 0, acquired = 0, spawnedArgs = null
    const lock = {
      acquire() { acquired++; return { ok: true } },
      release() { released++ },
      status() { return { ok: true } },
    }
    const r = makeDutyRunner({
      dir, logFile, lock,
      spawn(cmd, args, opts) { spawnedArgs = { cmd, args, opts }; return child },
      resolve: () => ({ missing: false, command: 'node', args: ['cli.js'] }),
      prepare: () => ({ ok: true, profile: 'bili-duty', overlay: 'ov.yml' }),
      setTimer: () => 1, clearTimer: () => {},
      log: () => {},
    })
    const out = r.run('auto')
    assert.equal(out.ok, true)
    assert.equal(out.started, true)
    assert.equal(out.pid, 777)
    assert.equal(acquired, 1)
    assert.deepEqual(spawnedArgs.args.slice(0, 5), ['cli.js', '--profile', 'bili-duty', '--patch', 'ov.yml'])
    assert.ok(r.status().running)
    assert.equal(r.status().pid, 777)
    // 活着时再点 ⇒ busy
    const again = r.run('auto')
    assert.equal(again.ok, false)
    assert.equal(again.busy, true)
    assert.equal(acquired, 1)
    // 输出落日志
    child.stdout.emit('data', Buffer.from('hello duty\n'))
    child.stderr.emit('data', 'err line\n')
    child.emit('exit', 0, null)
    assert.equal(released, 1)
    assert.equal(r.status().running, false)
    assert.match(readFileSync(logFile, 'utf8'), /hello duty/)
    assert.match(readFileSync(logFile, 'utf8'), /err line/)
    assert.equal(r.status().lastExit.code, 0)
    // 退出后再点 ⇒ 可以再起一轮
    const c2 = fakeChild(778)
    const r2 = makeDutyRunner({
      dir, logFile, lock: { acquire() { return { ok: true } }, release() {} },
      spawn() { return c2 },
      resolve: () => ({ missing: false, command: 'node', args: ['cli.js'] }),
      setTimer: () => 1, clearTimer: () => {}, log: () => {},
    })
    assert.equal(r2.run('manual').ok, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeDutyRunner: prepare 失败 ⇒ 释放锁并返回 error', () => {
  let released = 0, spawns = 0
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { return { ok: true } }, release() { released++ } },
    spawn() { spawns++; return fakeChild() },
    resolve: () => ({ missing: false, command: 'node', args: [] }),
    prepare: () => ({ ok: false, error: '没有可用 profile' }),
    log: () => {},
    setTimer: () => 1, clearTimer: () => {},
  })
  const out = r.run('auto')
  assert.equal(out.ok, false)
  assert.equal(out.error, '没有可用 profile')
  assert.equal(released, 1)
  assert.equal(spawns, 0)
})

test('makeDutyRunner: spawn 抛错 ⇒ 释放锁 + 返回 error', () => {
  let released = 0
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { return { ok: true } }, release() { released++ } },
    spawn() { throw new Error('ENOENT') },
    resolve: () => ({ missing: false, command: 'node', args: [] }),
    log: () => {},
    setTimer: () => 1, clearTimer: () => {},
  })
  const out = r.run('auto')
  assert.equal(out.ok, false)
  assert.match(out.error, /ENOENT/)
  assert.equal(released, 1)
})

test('makeDutyRunner: 超时看门狗 SIGTERM → 宽限后 SIGKILL', () => {
  const child = fakeChild(999)
  const timers = []
  let released = 0
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { return { ok: true } }, release() { released++ } },
    spawn() { return child },
    resolve: () => ({ missing: false, command: 'node', args: [] }),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: () => {},
    log: () => {},
  })
  r.run('auto')
  assert.equal(timers[0].ms, DEFAULT_DUTY_TIMEOUT_MS)
  timers[0].fn() // 超时
  assert.deepEqual(child.killed, ['SIGTERM'])
  assert.ok(timers[1], '宽限定时器应已排上')
  timers[1].fn()
  assert.deepEqual(child.killed, ['SIGTERM', 'SIGKILL'])
  child.emit('exit', null, 'SIGKILL')
  assert.equal(released, 1)
  assert.equal(r.status().running, false)
})

test('makeDutyRunner: stop() 对在跑进程发 SIGTERM；没在跑 ⇒ ok:false', () => {
  const child = fakeChild(555)
  const r = makeDutyRunner({
    dir: '/x', logFile: '/x/duty.log',
    lock: { acquire() { return { ok: true } }, release() {} },
    spawn() { return child },
    resolve: () => ({ missing: false, command: 'node', args: [] }),
    setTimer: () => 1, clearTimer: () => {}, log: () => {},
  })
  assert.equal(r.stop().ok, false)
  r.run('manual')
  const s = r.stop()
  assert.equal(s.ok, true)
  assert.deepEqual(child.killed, ['SIGTERM'])
})

test('makeDutyRunner: 产出日志文件（目录存在），返回体带 args', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-duty-run2-'))
  try {
    const logFile = join(dir, 'duty.log')
    const r = makeDutyRunner({
      dir, logFile,
      lock: { acquire() { return { ok: true } }, release() {} },
      spawn() { return fakeChild(11) },
      resolve: () => ({ missing: false, command: 'node', args: ['cli.js'] }),
      setTimer: () => 1, clearTimer: () => {}, log: () => {},
    })
    const out = r.run('manual')
    assert.ok(Array.isArray(out.args))
    assert.ok(out.args.includes('--profile') || out.args.includes('cli.js'))
    assert.ok(existsSync(logFile))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
