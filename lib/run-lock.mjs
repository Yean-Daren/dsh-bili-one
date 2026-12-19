// 运行锁 run-lock.json + 看门狗（矩阵 :95）
// 跨宿主互斥：同一台机器可能同时开着网页版和桌面版两个 DSH，各自定时器都到点 ⇒
// 同一分钟两轮并发 ⇒ 同一条视频推两遍。一张带 pid + 时间的纸条：谁先写成谁跑，另一个让开。
// 10 分钟自动过期；过期但占锁进程还活着 ⇒ 看门狗：SIGTERM，graceMs 后仍在则 SIGKILL。
// 锁读写失败 ⇒ fail-open（宁可偶尔重复一次，也不能因为锁坏了就不干活）。
import { readFileSync, writeFileSync } from 'node:fs'

export const LOCK_FILE_NAME = 'run-lock.json'
export const DEFAULT_TTL_MS = 10 * 60_000
export const DEFAULT_GRACE_MS = 5000

/** 进程是否还活着（pid<=0 / 非法 = 不活） */
export function defaultPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try { process.kill(n, 0); return true } catch { return false }
}

export function defaultKill(pid, signal) {
  try { process.kill(Number(pid), signal); return true } catch { return false }
}

/** 读锁纸条；文件没有/坏了都返回 null */
export function readLock(file) {
  try { const v = JSON.parse(readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : null } catch { return null }
}

/** 判断一张锁纸条的状态（纯函数） */
export function judgeLock(lock, { ttlMs = DEFAULT_TTL_MS, now = Date.now(), pid = process.pid, pidAlive = defaultPidAlive } = {}) {
  const t = typeof now === 'function' ? Number(now()) : Number(now)
  if (!lock || typeof lock !== 'object') return { held: false, stale: false, reason: 'no-lock' }
  const holder = Number(lock.pid) || 0
  if (holder <= 0) return { held: false, stale: false, reason: 'free' }
  const ts = Number(lock.ts) || 0
  const age = t - ts
  const fresh = age < ttlMs
  if (holder === Number(pid)) return { held: false, mine: true, stale: !fresh, reason: 'mine', holder, age }
  if (!fresh) return { held: false, stale: true, reason: 'expired', holder, age }
  if (!pidAlive(holder)) return { held: false, stale: true, reason: 'dead', holder, age }
  return { held: true, stale: false, reason: 'other-alive', holder, age }
}

/**
 * makeRunLock({file, ttlMs, now, pid, pidAlive, kill, graceMs, setTimer, clearTimer, log})
 * → { acquire(why), heartbeat(why), release(), watchdog(), status(), ttlMs }
 */
export function makeRunLock({ file, ttlMs = DEFAULT_TTL_MS, now = Date.now, pid = process.pid, pidAlive = defaultPidAlive, kill = defaultKill, graceMs = DEFAULT_GRACE_MS, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} } = {}) {
  let killTimer = null
  const nowMs = () => Number(typeof now === 'function' ? now() : now)

  /** 占锁：拿到 ⇒ ok:true；别人正占着（新鲜 + 进程活着 + 不是我）⇒ ok:false 让开；读写失败 ⇒ fail-open */
  function acquire(why = 'run') {
    try {
      const lock = readLock(file)
      const v = judgeLock(lock, { ttlMs, now: nowMs(), pid, pidAlive })
      if (v.held) {
        log(`这一轮没跑（${why}）：另一个宿主正在跑（pid=${v.holder}，${Math.round(v.age / 60000)} 分钟前占的）⇒ 让给它`)
        return { ok: false, held: true, holder: lock, reason: v.reason, age: v.age }
      }
      writeFileSync(file, JSON.stringify({ pid: Number(pid), ts: nowMs(), why }), 'utf8')
      return { ok: true, pid: Number(pid), cleared: v.stale === true, reason: v.reason }
    } catch (e) {
      log(`运行锁读写失败（这一轮照跑）：${String(e?.message ?? e)}`)
      return { ok: true, failOpen: true, error: String(e?.message ?? e) }
    }
  }

  /** 心跳：只续自己的那张（长跑一轮超过 TTL 也不被别人抢走） */
  function heartbeat(why) {
    try {
      const lock = readLock(file)
      if (lock && Number(lock.pid) === Number(pid)) {
        writeFileSync(file, JSON.stringify({ pid: Number(pid), ts: nowMs(), why: why ?? lock.why }), 'utf8')
        return true
      }
    } catch { /* 续不上靠 TTL 兜底 */ }
    return false
  }

  /** 放锁：只放自己的那张；放完是 {"pid":0,"ts":0}（当作没锁，不算过期） */
  function release() {
    try {
      const lock = readLock(file)
      if (lock && Number(lock.pid) === Number(pid)) writeFileSync(file, JSON.stringify({ pid: 0, ts: 0 }), 'utf8')
      return true
    } catch { return false }
  }

  /** 看门狗：锁过期了但占锁进程还活着 ⇒ 强杀（先 SIGTERM，graceMs 后还在再 SIGKILL） */
  function watchdog() {
    try {
      const lock = readLock(file)
      const v = judgeLock(lock, { ttlMs, now: nowMs(), pid, pidAlive })
      if (!v.stale) return { killed: false, stale: false, reason: v.reason }
      const holder = Number(lock?.pid) || 0
      if (holder > 0 && holder !== Number(pid) && pidAlive(holder)) {
        kill(holder, 'SIGTERM')
        try {
          if (killTimer) clearTimer(killTimer)
          killTimer = setTimer(() => {
            killTimer = null
            if (pidAlive(holder)) kill(holder, 'SIGKILL')
          }, graceMs)
          killTimer?.unref?.()
        } catch { /* 定时器起不来也不影响 SIGTERM 已经发了 */ }
        log(`看门狗：运行锁已过期 ${Math.round(v.age / 60000)} 分钟但 pid=${holder} 还活着 ⇒ SIGTERM，${graceMs}ms 后仍在则 SIGKILL`)
        return { killed: true, stale: true, pid: holder, reason: v.reason, age: v.age }
      }
      if (holder > 0 && holder !== Number(pid)) writeFileSync(file, JSON.stringify({ pid: 0, ts: 0 }), 'utf8')
      return { killed: false, stale: true, freed: holder > 0 && holder !== Number(pid), reason: v.reason }
    } catch (e) {
      return { killed: false, stale: false, error: String(e?.message ?? e) }
    }
  }

  function status() {
    const lock = readLock(file)
    return { ...judgeLock(lock, { ttlMs, now: nowMs(), pid, pidAlive }), lock }
  }

  return { acquire, heartbeat, release, watchdog, status, ttlMs }
}
