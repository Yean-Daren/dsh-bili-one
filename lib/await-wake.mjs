/**
 * lib/await-wake.mjs —— 廉价监听叫醒（await）的纯逻辑层。
 * ============================================================================
 * 思路照 dsh-bili-whale tools/commands/comment-await.mjs：
 *   agent 收不到被动事件，但后台任务结束会叫醒它。
 *   → 起一个不调模型的廉价脚本，每 N 秒看一眼「回复我的 / @我的」或私信未读，
 *     一旦有新的就退出（退出 = 后台任务结束 = 叫醒 agent）。
 *   → 没人回我们 → 整晚 0 token。
 *
 * 本模块只做「轮询循环 + 新命中判定」，网络与时钟都由调用方注入（测试不真等）。
 * 边界：
 *   - since > 0（unix 秒）时按 at > since 判新；
 *   - since <= 0 时第一轮只记 baseline（不报旧消息），之后只报未见过的 key。
 *   - 单轮 poll 失败不立刻判死，记录 lastError 继续守；超时返回 timedOut。
 */
export function keyOf(it) {
  return `${it?.kind ?? 'item'}:${it?.id ?? it?.rpid ?? it?.at ?? ''}`
}

/** 从本轮 items 里挑出「新的」。seen 为 Set 时按 key 未见；否则按 at > since。 */
export function feedHits(items, { since = 0, seen = null } = {}) {
  const out = []
  for (const it of items || []) {
    if (!it) continue
    if (seen) {
      if (!seen.has(keyOf(it))) out.push(it)
    } else if (Number(it.at || 0) > since) {
      out.push(it)
    }
  }
  return out
}

export function markSeen(items, seen) {
  for (const it of items || []) if (it) seen.add(keyOf(it))
}

/**
 * 守护循环。
 * @param {object} o
 * @param {() => Promise<{ok:boolean, items?:any[], why?:string}>} o.poll 取一轮
 * @param {() => number} [o.now]
 * @param {(ms:number) => Promise<void>} [o.sleep]
 * @param {number} [o.intervalMs]  轮间间隔（默认 60s）
 * @param {number} [o.minutes]     最多守多少分钟；0 = 一直守（默认 60）
 * @param {number} [o.since]       unix 秒基线；0 = 首轮作 baseline
 * @param {number} [o.maxRounds]   测试用：最多轮询几轮（0/未设 = 不设上限，按 minutes）
 * @returns {Promise<{hit:boolean, items:any[], rounds:number, elapsedMs:number, timedOut:boolean, lastError?:string}>}
 */
export async function watchLoop({
  poll,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  intervalMs = 60_000,
  minutes = 60,
  since = 0,
  maxRounds = 0,
} = {}) {
  const start = now()
  const endAt = minutes > 0 ? start + minutes * 60_000 : Infinity
  const seen = new Set()
  let rounds = 0
  let lastError
  for (;;) {
    rounds += 1
    let res
    try {
      res = await poll()
    } catch (e) {
      lastError = String(e?.message || e)
      res = { ok: false, why: lastError }
    }
    if (res && res.ok) {
      lastError = undefined
      const items = res.items || []
      if (rounds === 1 && since <= 0) {
        markSeen(items, seen)
      } else {
        const hits = since > 0 ? feedHits(items, { since }) : feedHits(items, { seen })
        if (hits.length) {
          return { hit: true, items: hits, rounds, elapsedMs: Math.max(0, now() - start), timedOut: false }
        }
        markSeen(items, seen)
      }
    } else if (res && res.why) {
      lastError = res.why
    }
    if (maxRounds > 0 && rounds >= maxRounds) break
    if (now() >= endAt) break
    const waitMs = Math.max(0, Math.min(intervalMs, endAt - now()))
    if (waitMs > 0) await sleep(waitMs)
  }
  return { hit: false, items: [], rounds, elapsedMs: Math.max(0, now() - start), timedOut: true, lastError }
}
