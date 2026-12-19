/**
 * lib/consumption-receipt.mjs —— 消费回执 consumption.json（矩阵 §5.2「消费回执」）
 * ============================================================================
 * 吸收自 dsh-bili-humanism lib/writer.mjs:115-131 / :276-292。
 * 语义：`consumption:<uuid>` 只能由「本机的人」确认生成，agent 自己造不出来：
 *   - 生成只走 index.js 的 POST /consumption/record 路由（route() 只放行本机同源）；
 *   - 落盘 confirmedBy = 'local-human'，校验时必须三项齐全才认：
 *       格式合法 + 记录存在 + confirmedBy==='local-human' + seconds 合法。
 * seconds 必须是正整数且不超过视频时长（参考：r.duration 上限）。
 * 读写都兜住：读不到/坏文件当空表；写失败返回 {ok:false, why} 不抛。
 * ============================================================================
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 回执 id 必须是 UUID 形态（参考用的 ^[a-f0-9-]{36}$，这里更严：标准 8-4-4-4-12） */
export const CONSUMPTION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const RECEIPT_PREFIX = 'consumption:'
export const CONFIRMED_BY = 'local-human'

/** 读回执表（不存在/坏 JSON/结构不对 → 空数组） */
export function loadReceipts(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const list = Array.isArray(data) ? data : data?.receipts
    if (Array.isArray(list)) {
      return list.filter((r) => r && typeof r.id === 'string' && typeof r.bvid === 'string')
    }
  } catch { /* 空表 */ }
  return []
}

/** 原子写（tmp+rename）；失败返回 false */
export function saveReceipts(file, receipts) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify({ receipts }, null, 2), 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** seconds 合法性：正整数，且不超过时长（duration 给了才查上限） */
export function checkSeconds(seconds, duration) {
  const d = Number(duration)
  if (!Number.isFinite(d) || d <= 0) return '缺有效的视频时长（duration）'
  if (!Number.isInteger(seconds) || seconds <= 0) return 'seconds 要是正整数'
  if (seconds > d) return `seconds 超过视频时长 ${d}`
  return null
}

/**
 * 记一条消费回执（只该被本机的人工确认路由调用）：
 *   bvid 必填；seconds 必填；duration 给了就查上限；
 *   生成 id = randomUUID()，落盘 { id, key:'consumption:<id>', bvid, cid, seconds, duration, confirmedAt, confirmedBy:'local-human' }
 */
export function recordConsumption(file, entry, now = () => new Date()) {
  const bvid = String(entry?.bvid ?? '').trim()
  if (!bvid) return { ok: false, why: '缺 bvid' }
  const seconds = entry?.seconds
  const duration = entry?.duration
  const bad = checkSeconds(seconds, duration)
  if (bad) return { ok: false, why: bad }
  const id = randomUUID()
  const receipt = {
    id,
    key: RECEIPT_PREFIX + id,
    bvid,
    cid: Number(entry?.cid) || 0,
    seconds,
    duration: Number.isFinite(Number(duration)) ? Number(duration) : null,
    confirmedAt: (now() instanceof Date ? now() : new Date(now())).toISOString(),
    confirmedBy: CONFIRMED_BY,
  }
  const receipts = loadReceipts(file)
  receipts.push(receipt)
  if (!saveReceipts(file, receipts)) return { ok: false, why: 'consumption.json 写不进去' }
  return {
    ok: true,
    id,
    key: receipt.key,
    readingId: String(entry?.readingId ?? ''),
    seconds,
    status: 'human_confirmed_consumption',
    receipt,
  }
}

/**
 * 校验一条回执：id 形态 + 记录存在 + confirmedBy==='local-human' + seconds 合法。
 * 返回 { ok:true, receipt } | { ok:false, why }；调用方还该比 bvid / cid。
 */
export function verifyConsumption(file, id) {
  const sid = String(id ?? '')
  if (!CONSUMPTION_ID_RE.test(sid)) return { ok: false, why: '回执 id 不是合法 UUID' }
  const receipt = loadReceipts(file).find((r) => r.id === sid)
  if (!receipt) return { ok: false, why: '查无此回执' }
  if (receipt.confirmedBy !== CONFIRMED_BY) return { ok: false, why: '回执不是本机人工确认的' }
  const bad = checkSeconds(receipt.seconds, receipt.duration)
  if (bad) return { ok: false, why: '回执内容不合法：' + bad }
  return { ok: true, receipt }
}

/** 列全部回执（可按 bvid 过滤） */
export function listReceipts(file, bvid) {
  const all = loadReceipts(file)
  const items = bvid ? all.filter((r) => r.bvid === String(bvid).trim()) : all
  return { ok: true, total: all.length, items }
}

/** 工厂：makeConsumptionStore({file, now}) → {record, verify, list, load, exists} —— 给 index.js 用 */
export function makeConsumptionStore({ file, now = () => new Date() } = {}) {
  const has = () => typeof file === 'string' && file.length > 0
  return {
    file,
    exists: () => has() && existsSync(file),
    load: () => (has() ? loadReceipts(file) : []),
    record: (entry) => (has() ? recordConsumption(file, entry, now) : { ok: false, why: '未配置 consumption.json 路径' }),
    verify: (id) => (has() ? verifyConsumption(file, id) : { ok: false, why: '未配置 consumption.json 路径' }),
    list: (bvid) => (has() ? listReceipts(file, bvid) : { ok: false, why: '未配置 consumption.json 路径' }),
  }
}
