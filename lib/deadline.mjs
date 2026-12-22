// 命令 deadline + 看门狗：超时要能说清是哪一类卡，而不是只甩一个 timeout。
//
// 三类判据（可观测口径，不是内核级区分）：
//   网络慢     net-slow          —— 请求在飞、心跳健康 → 等的是对面
//   事件循环卡 event-loop-stuck  —— 心跳某段间隔远超设定，且当时有请求在飞 → 主线程被同步代码占住
//   整机冻结   frozen            —— 心跳某段间隔远超设定，但没有请求在飞 → 进程压根没被调度到
//
// 「卡」和「挂起」在内核层面本来就难分。这里按「有没有请求陪着一起停」切：
// 有请求陪着停 = 主线程自己堵了；没请求还停 = 外面把它冻了。够定位是谁的锅。
//
// 一条必须说清的边界：**超时只是不再等，不是取消**。
// 底下走的是 stdio JSON-RPC 桥，没有 abort 通道，被放弃的请求可能还在跑。
// 写操作超时后「发没发出去」是不确定的 —— 调用方要靠 traffic.markUncertain 那套，
// 不许因为超时自动重发。

export const HEARTBEAT_MS = 250
// 心跳间隔超过设定的多少倍才算「卡」。正常 GC 抖动到 1~2 倍很常见，4 倍往上才是真堵。
export const LAG_FACTOR = 4

const monoClock = () => Number(process.hrtime.bigint() / 1_000_000n)

export class DeadlineError extends Error {
  constructor(kind, info) {
    super(info.why)
    this.name = 'DeadlineError'
    this.biliCode = 'DEADLINE'
    this.retryable = true
    this.hint = info.hint
    this.deadline = { kind, op: info.op, timeoutMs: info.timeoutMs, elapsedMs: info.elapsedMs, watchdog: info.watchdog }
  }
}

/** 起一个心跳看门狗。unref 过，不会拖住进程退出。 */
export function makeWatchdog({ clock = monoClock, heartbeatMs = HEARTBEAT_MS, lagFactor = LAG_FACTOR } = {}) {
  let last = clock()
  let maxGap = 0
  let beats = 0
  const beat = () => {
    const now = clock()
    const gap = now - last
    if (gap > maxGap) maxGap = gap
    last = now
    beats += 1
  }
  const timer = setInterval(beat, heartbeatMs)
  if (typeof timer?.unref === 'function') timer.unref()
  return {
    /** 测试用：手动打一拍（不推进真实时间时靠注入 clock 制造间隔） */
    beat,
    snapshot() {
      return { beats, maxGap, sinceLastBeat: clock() - last, heartbeatMs, lagFactor }
    },
    stop() {
      clearInterval(timer)
    },
  }
}

/** 判定这次超时属于哪一类 */
export function judge({ watchdog, inFlight = 0, lagFactor } = {}) {
  const w = watchdog?.snapshot?.()
  // 没心跳就不瞎猜，按最常见的算
  if (!w) return 'net-slow'
  const lf = Number.isFinite(lagFactor) ? lagFactor : (w.lagFactor ?? LAG_FACTOR)
  const limit = w.heartbeatMs * lf
  const stalled = w.maxGap > limit || w.sinceLastBeat > limit
  if (!stalled) return 'net-slow'
  // 陪着一块停的是请求 → 主线程堵；没有请求还停 → 外面冻的
  return inFlight > 0 ? 'event-loop-stuck' : 'frozen'
}

function whyOf(kind, { op, timeoutMs, elapsedMs, watchdog }) {
  const label = op ? `「${op}」` : '这次调用'
  const w = watchdog?.snapshot?.()
  const lag = w ? Math.round(w.maxGap) : '?'
  const beatGap = w ? Math.round(w.sinceLastBeat) : '?'
  if (kind === 'event-loop-stuck') {
    return `${label}超时：上限 ${timeoutMs}ms，实际等了 ${elapsedMs}ms。心跳最长停了 ${lag}ms（当时有请求在飞）—— 本地主线程被同步代码占住了，定时器和请求一起停。不是网络问题。`
  }
  if (kind === 'frozen') {
    return `${label}超时：上限 ${timeoutMs}ms，实际等了 ${elapsedMs}ms。心跳最长停了 ${lag}ms、距上一拍 ${beatGap}ms，而且没有请求在飞 —— 进程没被调度到（整机睡眠 / 被暂停 / 内存吃紧）。不是网络也不是代码。`
  }
  return `${label}超时：上限 ${timeoutMs}ms，实际等了 ${elapsedMs}ms。心跳一直正常（最长 ${lag}ms）—— 请求发出去后对面一直没回，网络或 B 站侧慢。`
}

function hintOf(kind) {
  if (kind === 'event-loop-stuck') return '查这次 op 里的同步循环、超大 JSON parse、同步文件读；别急着重试，重试会再卡一次。'
  if (kind === 'frozen') return '看看机器是不是睡了、内存是不是吃紧、进程有没有被挂起；恢复调度后再试。'
  return '等一会儿重试；连续两次就走缓存或换个来源。'
}

function abortError(signal) {
  const e = new Error('调用被取消（signal aborted）')
  e.name = 'AbortError'
  e.biliCode = 'ABORTED'
  e.retryable = false
  e.hint = '调用方主动取消的，不是超时。'
  e.signal = signal
  return e
}

/**
 * 给一次异步调用套时限。
 * @param {() => Promise<any>} fn 实际要跑的活（超时后**不会**被取消，只是不再等它）
 * @param {{ms?:number, op?:string, watchdog?:object, signal?:AbortSignal, inFlight?:()=>number, clock?:()=>number}} opts
 *   ms 非正数/非有限 = 不设时限，直接跑
 *   inFlight 返回「此刻有几个请求在飞」，用于区分三类卡法
 */
export async function withDeadline(fn, opts = {}) {
  const { ms, op = '', watchdog, signal, inFlight = () => 0, clock = monoClock, lagFactor } = opts
  if (signal?.aborted) throw abortError(signal)
  if (!Number.isFinite(ms) || ms <= 0) return fn()

  const t0 = clock()
  let done = false
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (done) return
      const elapsedMs = clock() - t0
      const kind = judge({ watchdog, inFlight: inFlight(), lagFactor })
      reject(new DeadlineError(kind, { op, timeoutMs: ms, elapsedMs, watchdog, why: whyOf(kind, { op, timeoutMs: ms, elapsedMs, watchdog }), hint: hintOf(kind) }))
    }, ms)
    if (typeof timer?.unref === 'function') timer.unref()
  })

  const running = Promise.resolve().then(fn)
  const racers = [running, deadline]
  if (signal) {
    racers.push(
      new Promise((_, reject) => {
        const onAbort = () => reject(abortError(signal))
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      }),
    )
  }

  try {
    return await Promise.race(racers)
  } finally {
    done = true
    clearTimeout(timer)
  }
}

export const DEADLINE_KINDS = ['net-slow', 'event-loop-stuck', 'frozen']
export const DEFAULT_READ_MS = 120_000
export const DEFAULT_WRITE_MS = 60_000
