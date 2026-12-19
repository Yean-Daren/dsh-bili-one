// lib/visibility.mjs —— 发言可见性核查（矩阵 :352）
// 参考 dsh-bili-eyes src/act.js + src/bili-api.js commentState：
//   发评论接口返回的 reply.state 是乐观值（发完总是 0），不能信；要发完用自己的视角查
//   /x/v2/reply/detail 最多三次：state 0 = 正常公开；17 = 仅自己可见（风控/审核中）；null = 查不到。
// 依赖注入：commentState({bvid, rpid, root}) → {ok, state:number|null, why?}
import { asId } from './id.mjs'

export const VISIBLE_STATE = 0

/** 纯判定：state → { visible, verdict, why } */
export function judgeState(state) {
  if (state === null || state === undefined || Number.isNaN(Number(state))) {
    return { visible: false, verdict: 'unknown', why: '查不到这条评论的状态（可能被删，或接口没回）' }
  }
  const n = Number(state)
  if (n === VISIBLE_STATE) return { visible: true, verdict: 'visible', why: 'state 0 = 正常公开：别人看得到' }
  if (n === 17) return { visible: false, verdict: 'self-only', why: 'state 17 = 仅自己可见（风控/审核中）：别人看不到' }
  return { visible: false, verdict: 'restricted', why: `state ${n} 不是 0：可能被折叠/仅自己可见/审核中，别当「已公开」` }
}

export function makeVisibility({
  commentState,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  sleepMs = 1000,
  tries = 3,
} = {}) {
  /**
   * @param {{bvid:string, rpid:string|number, root?:string|number}} w
   * @returns {Promise<{ok:boolean, visible:boolean, verdict:string, why:string, state?:number|null, rpid?:string, bvid?:string, tries?:number}>}
   */
  async function check(w) {
    const bvid = String(w?.bvid ?? '').trim()
    const want = asId(w?.rpid)
    if (!bvid || !want) return { ok: false, visible: false, verdict: 'bad-args', why: '缺 bvid 或 rpid，没法核可见性' }
    const root = w?.root ?? 0
    const n = Math.max(1, Number(tries) || 1)
    let state = null
    let lastErr = ''
    for (let i = 0; i < n; i++) {
      if (i > 0) { try { await sleep(sleepMs * i) } catch { /* 硬等下一轮 */ } }
      try {
        const r = await commentState({ bvid, rpid: want, root })
        if (r && r.ok === false) { lastErr = String(r.why || ''); continue }
        state = r?.state ?? null
        if (state !== null && Number(state) === VISIBLE_STATE) break
      } catch (e) { lastErr = String(e?.message || e) }
    }
    const j = judgeState(state)
    return {
      ok: true,
      ...j,
      state,
      rpid: want,
      bvid,
      tries: n,
      ...(lastErr ? { note: lastErr } : {}),
    }
  }
  return { check }
}
