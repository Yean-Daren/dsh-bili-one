// lib/draft-worker.mjs —— 草稿队列 worker（矩阵 :356「模型只产草稿、worker 才发（双层节流）」）
//
// 链路：模型侧（bili_reply dryRun:true / POST /batch-reply dryRun）把回好的句子写进
//   reply-drafts.json（status=pending）；本 worker 由 index.js 定时器按钟叫醒，取最早一条
//   pending，过「双层节流」后调注入的 send(draft) 发出去：
//     ① 间隔闸：两次发送至少隔 cfg.draftGapMin 分钟（每 tick 只发一条）
//     ② 日额度闸：一天最多发 cfg.draftPerDay 条（按本地日期换日清零）
//   send 由 index.js 注入 = call('bili_reply', { draftId, reason }, { write:true, kind:'reply' })，
//   那里还有 traffic 写闸 + autoComment 闸，是第三层（比「双层节流」更靠外）。
// 跨宿主互斥：draft-worker.lock（judgeLock 纸条；过期或持锁 pid 已死才可抢）。
// 默认关：cfg.draftWorkerOn !== true → { ran:false, why:'off' }（不碰任何草稿）。
// 单条失败：state.fails[id] 累加，达到 DRAFT_MAX_FAILS 次后不再自动重试（仍留 pending，人可自己发或弃）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { canTakeLock, takeLock, releaseLock, dayKeyOf } from './dm-watch.mjs'
import { listDrafts } from './reply-draft.mjs'

export const DRAFT_MAX_FAILS = 2

function emptyState() {
  return { day: '', sentToday: 0, sentTotal: 0, lastSendAt: 0, lastId: '', lastWhy: '', fails: {} }
}

function readState(file) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    if (!v || typeof v !== 'object') return emptyState()
    return {
      day: typeof v.day === 'string' ? v.day : '',
      sentToday: Number(v.sentToday) || 0,
      sentTotal: Number(v.sentTotal) || 0,
      lastSendAt: Number(v.lastSendAt) || 0,
      lastId: typeof v.lastId === 'string' ? v.lastId : '',
      lastWhy: typeof v.lastWhy === 'string' ? v.lastWhy : '',
      fails: v.fails && typeof v.fails === 'object' && !Array.isArray(v.fails) ? v.fails : {},
    }
  } catch {
    return emptyState()
  }
}

function writeState(file, st) {
  try { mkdirSync(dirname(file), { recursive: true }) } catch { /* ignore */ }
  try { writeFileSync(file, JSON.stringify(st), 'utf8') } catch { /* ignore */ }
}

export function makeDraftWorker({
  file,            // worker 自身账本：draft-worker.json
  draftFile,       // 草稿落盘文件：reply-drafts.json
  lockFile,        // draft-worker.lock
  cfgGet = () => ({}),
  send,
  now = () => Date.now(),
  log = () => {},
  lockTtlMs = 5 * 60_000,
} = {}) {
  const at = () => Number(typeof now === 'function' ? now() : now()) || 0

  async function tick() {
    const cfg = cfgGet() || {}
    if (cfg.draftWorkerOn !== true) return { ran: false, why: 'off' }

    const t = at()
    const st = readState(file)
    const day = dayKeyOf(t)
    if (st.day !== day) { st.day = day; st.sentToday = 0 }

    const quota = Math.max(0, Number(cfg.draftPerDay) || 0)
    if (quota <= 0 || st.sentToday >= quota) return { ran: true, why: 'quota', sentToday: st.sentToday, quota }

    const gapMs = Math.max(1, Number(cfg.draftGapMin) || 5) * 60_000
    if (st.lastSendAt && t - st.lastSendAt < gapMs) return { ran: false, why: 'gap', nextAt: st.lastSendAt + gapMs }

    if (!canTakeLock(lockFile, { ttlMs: lockTtlMs, pid: process.pid, now: () => t })) return { ran: false, why: 'locked' }
    takeLock(lockFile, { now: () => t })

    try {
      // listDrafts 按时间倒序；旧的先还
      const pending = listDrafts(draftFile, { status: 'pending', limit: 50 }).slice().reverse()
      const pick = pending.find((d) => (Number(st.fails[d.id]) || 0) < DRAFT_MAX_FAILS)
      if (!pick) {
        st.lastWhy = pending.length ? 'all-failed' : 'idle'
        writeState(file, st)
        return { ran: true, why: st.lastWhy, sentToday: st.sentToday, quota }
      }

      const sent = await send(pick)
      if (!sent || sent.ok === false) {
        st.fails[pick.id] = (Number(st.fails[pick.id]) || 0) + 1
        st.lastWhy = 'send-failed'
        writeState(file, st)
        const why = String(sent?.error?.message || sent?.why || sent?.message || 'send failed').slice(0, 120)
        log(`草稿代发失败 ${pick.id}：${why}`)
        return { ran: true, why: 'send-failed', id: pick.id, sentToday: st.sentToday, quota }
      }

      st.sentToday += 1
      st.sentTotal += 1
      st.lastSendAt = t
      st.lastId = pick.id
      st.lastWhy = 'sent'
      delete st.fails[pick.id]
      writeState(file, st)
      return { ran: true, why: 'sent', id: pick.id, sentToday: st.sentToday, quota }
    } finally {
      releaseLock(lockFile, { now: () => t })
    }
  }

  function status() {
    const st = readState(file)
    const cfg = cfgGet() || {}
    return {
      on: cfg.draftWorkerOn === true,
      day: st.day,
      sentToday: st.sentToday,
      sentTotal: st.sentTotal,
      quota: Math.max(0, Number(cfg.draftPerDay) || 0),
      gapMin: Math.max(1, Number(cfg.draftGapMin) || 5),
      lastSendAt: st.lastSendAt,
      lastId: st.lastId,
      lastWhy: st.lastWhy,
      failed: Object.keys(st.fails).filter((k) => (Number(st.fails[k]) || 0) >= DRAFT_MAX_FAILS).length,
      pending: listDrafts(draftFile, { status: 'pending', limit: 100 }).length,
    }
  }

  return { tick, status }
}
