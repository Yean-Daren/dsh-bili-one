import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  makeWatchdog,
  judge,
  withDeadline,
  DeadlineError,
  DEADLINE_KINDS,
  DEFAULT_READ_MS,
  DEFAULT_WRITE_MS,
} from '../lib/deadline.mjs'

/** 假的快照，用来把三类判据钉死（不依赖真实定时器抖动） */
const snap = (over = {}) => ({ heartbeatMs: 250, beats: 1, maxGap: 0, sinceLastBeat: 0, ...over })
const fakeWd = (over) => ({ snapshot: () => snap(over), stop() {} })

test('makeWatchdog：注入时钟能造出心跳间隔，并记住最大间隔', () => {
  let now = 0
  const wd = makeWatchdog({ clock: () => now, heartbeatMs: 250 })
  try {
    now = 100
    wd.beat()
    now = 200
    wd.beat()
    const s = wd.snapshot()
    assert.equal(s.beats, 2)
    assert.equal(s.maxGap, 100)
    assert.equal(s.heartbeatMs, 250)
  } finally {
    wd.stop()
  }
})

test('makeWatchdog：真实定时器下心跳会自己走（250ms 内至少一拍）', async () => {
  const wd = makeWatchdog({ heartbeatMs: 20 })
  try {
    // 真实定时器在机器忙时会晚拍：轮询到 2 拍为止，最多等 1500ms（不是固定 sleep）
    const until = Date.now() + 1500
    while (wd.snapshot().beats < 2 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.ok(wd.snapshot().beats >= 2, `beats=${wd.snapshot().beats}`)
  } finally {
    wd.stop()
  }
})

test('judge：心跳健康 → net-slow（不管有没有请求在飞）', () => {
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 100, sinceLastBeat: 100 }), inFlight: 1 }), 'net-slow')
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 100, sinceLastBeat: 100 }), inFlight: 0 }), 'net-slow')
})

test('judge：卡了且有请求陪着停 → event-loop-stuck', () => {
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 5000, sinceLastBeat: 20 }), inFlight: 1 }), 'event-loop-stuck')
})

test('judge：卡了但没有请求在飞 → frozen', () => {
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 5000, sinceLastBeat: 20 }), inFlight: 0 }), 'frozen')
})

test('judge：距上一拍就超限也算卡（sinceLastBeat 这条腿）', () => {
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 10, sinceLastBeat: 9000 }), inFlight: 1 }), 'event-loop-stuck')
  assert.equal(judge({ watchdog: fakeWd({ maxGap: 10, sinceLastBeat: 9000 }), inFlight: 0 }), 'frozen')
})

test('judge：没有心跳就不瞎猜，按 net-slow', () => {
  assert.equal(judge({ watchdog: null, inFlight: 3 }), 'net-slow')
})

test('withDeadline：正常完成不抛，原值透传', async () => {
  const r = await withDeadline(async () => ({ ok: true, v: 7 }), { ms: 50, op: 'x' })
  assert.deepEqual(r, { ok: true, v: 7 })
})

test('withDeadline：超时抛 DeadlineError，心跳健康时归 net-slow', async () => {
  // 用假看门狗钉判定：真实定时器在并行满负载时会被拖到 >4× 间隔，误报 event-loop-stuck（全量跑时抓到过）
  const wd = fakeWd({ heartbeatMs: 20, maxGap: 5, sinceLastBeat: 5 })
  try {
    await assert.rejects(
      () => withDeadline(() => new Promise(() => {}), { ms: 40, op: 'bili_search', watchdog: wd, inFlight: () => 1 }),
      (e) => {
        assert.ok(e instanceof DeadlineError)
        assert.equal(e.biliCode, 'DEADLINE')
        assert.equal(e.retryable, true)
        assert.equal(e.deadline.kind, 'net-slow')
        assert.equal(e.deadline.op, 'bili_search')
        assert.equal(e.deadline.timeoutMs, 40)
        assert.ok(e.deadline.elapsedMs >= 40)
        assert.match(e.hint, /重试|缓存/)
        return true
      },
    )
  } finally {
    wd.stop()
  }
})

test('withDeadline：心跳卡死且有请求 → event-loop-stuck，文案指向主线程', async () => {
  await assert.rejects(
    () => withDeadline(() => new Promise(() => {}), { ms: 30, op: 'bili_watch', watchdog: fakeWd({ maxGap: 4000, sinceLastBeat: 3000 }), inFlight: () => 1 }),
    (e) => {
      assert.equal(e.deadline.kind, 'event-loop-stuck')
      assert.match(e.message, /主线程被同步代码占住/)
      assert.match(e.hint, /同步循环/)
      return true
    },
  )
})

test('withDeadline：心跳卡死但没有请求 → frozen，文案指向调度', async () => {
  await assert.rejects(
    () => withDeadline(() => new Promise(() => {}), { ms: 30, op: 'bili_me', watchdog: fakeWd({ maxGap: 4000, sinceLastBeat: 3000 }), inFlight: () => 0 }),
    (e) => {
      assert.equal(e.deadline.kind, 'frozen')
      assert.match(e.message, /没被调度到/)
      assert.match(e.hint, /内存|挂起|睡了/)
      return true
    },
  )
})

test('withDeadline：ms 非正/非有限 = 不设时限，直接跑', async () => {
  for (const ms of [0, -1, NaN, Infinity, undefined]) {
    const r = await withDeadline(async () => 'ok', { ms })
    assert.equal(r, 'ok')
  }
})

test('withDeadline：signal 已经 abort 就立刻抛 ABORTED，不等到超时', async () => {
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(
    () => withDeadline(() => new Promise(() => {}), { ms: 60_000, signal: ac.signal }),
    (e) => {
      assert.equal(e.name, 'AbortError')
      assert.equal(e.biliCode, 'ABORTED')
      assert.equal(e.retryable, false)
      return true
    },
  )
})

test('withDeadline：跑的过程中被 abort，也抛 ABORTED', async () => {
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 20)
  await assert.rejects(
    () => withDeadline(() => new Promise(() => {}), { ms: 60_000, signal: ac.signal }),
    (e) => e.biliCode === 'ABORTED',
  )
})

test('常量齐备：三类都有名字，读写默认时限是正的', () => {
  assert.deepEqual(DEADLINE_KINDS, ['net-slow', 'event-loop-stuck', 'frozen'])
  assert.ok(DEFAULT_READ_MS > 0 && DEFAULT_WRITE_MS > 0)
  assert.ok(DEFAULT_READ_MS > DEFAULT_WRITE_MS, '读比写宽松：读没有副作用，可以多等一会儿')
})
