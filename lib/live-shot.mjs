// ══════ 直播画面快照（只读）══════
// 市面横向补格：live_screenshot —— 抓直播间当前画面落盘，路径直接交给视觉模型看。
// 画面源来自 room/v1/Room/get_info 的 keyframe（直播关键帧，约每几分钟刷新）/
// user_cover（房间封面）—— 都不需要登录，也不用拉流。
//
// 纪律：
//   1) URL 一律补协议（// 开头 → https:）；
//   2) 只认 image/*（B 站偶发返回 JSON 错误页，别当图片落盘）；
//   3) 上限 8MB，超大拒绝；
//   4) 落盘文件名带时间戳，不覆盖旧图（视觉模型要对比新旧画面）。
// 文案归调用方（watch 纪律），lib 只做行为并返回结构化结果。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UA } from './wbi.mjs'
import { liveInfo } from './live.mjs'

export const SHOT_MAX_BYTES = 8 * 1024 * 1024

/** 补协议：// 开头 → https:；http(s) 原样；其它返回空串 */
export function normShotUrl(u) {
  const s = String(u ?? '').trim()
  if (!s) return ''
  if (s.startsWith('//')) return `https:${s}`
  if (/^https?:\/\//i.test(s)) return s
  return ''
}

/** 取画面源：keyframe 优先 → user_cover → background。没有返回 null */
export function pickShotUrl(d) {
  for (const [kind, raw] of [['keyframe', d?.keyframe], ['cover', d?.user_cover], ['background', d?.background]]) {
    const url = normShotUrl(raw)
    if (url) return { kind, url }
  }
  return null
}

/** 文件名：live-<roomId>-<时间戳>.<ext> */
export function shotFileName(roomId, contentType, now = Date.now()) {
  const ext = /png/i.test(contentType) ? 'png' : /webp/i.test(contentType) ? 'webp' : 'jpg'
  const id = String(roomId ?? '').replace(/[^\d]/g, '') || 'room'
  return `live-${id}-${now}.${ext}`
}

/**
 * 工厂：createLiveShot({ fetchImpl, saveDir }) → liveShot(room, cred, { now })
 * 返回 { ok:true, room, roomId, title, liveStatus, liveStatusText, kind, url, path, bytes, contentType, fetchedAt }
 * 或 { ok:false, why, message }
 */
export function createLiveShot({ fetchImpl = globalThis.fetch, saveDir, infoImpl = liveInfo } = {}) {
  return async function liveShot(room, cred = null, opts = {}) {
    const info = await infoImpl(room, cred)
    if (!info.ok) return { ok: false, why: info.why, message: info.message }
    const d = info.data
    const picked = pickShotUrl(d)
    if (!picked) return { ok: false, why: 'no-shot', message: `直播间 ${d.roomId} 没有可用的画面地址（keyframe/user_cover 都空）` }
    let res
    try {
      res = await fetchImpl(picked.url, {
        headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/' },
        signal: AbortSignal.timeout(10000),
      })
    } catch (e) {
      return { ok: false, why: 'net', message: `画面下载失败：${e.message}` }
    }
    if (!res.ok) return { ok: false, why: 'http', message: `画面下载被拒（HTTP ${res.status}）` }
    const contentType = String(res.headers.get('content-type') || '')
    if (!/^image\//i.test(contentType)) return { ok: false, why: 'bad-image', message: `下载回来的不是图片（content-type: ${contentType || '空'}）` }
    let buf
    try {
      buf = Buffer.from(await res.arrayBuffer())
    } catch (e) {
      return { ok: false, why: 'net', message: `画面读取失败：${e.message}` }
    }
    if (!buf.length) return { ok: false, why: 'empty', message: '画面是空文件' }
    if (buf.length > SHOT_MAX_BYTES) return { ok: false, why: 'too-big', message: `画面太大（${buf.length} 字节，上限 ${SHOT_MAX_BYTES}）` }
    if (!saveDir) return { ok: false, why: 'no-dir', message: '没有配置落盘目录' }
    mkdirSync(saveDir, { recursive: true })
    const ts = opts.now ?? Date.now()
    const path = join(saveDir, shotFileName(d.roomId, contentType, ts))
    writeFileSync(path, buf)
    return {
      ok: true,
      room: d.room,
      roomId: d.roomId,
      title: d.title,
      liveStatus: d.liveStatus,
      liveStatusText: d.liveStatusText,
      kind: picked.kind,
      url: picked.url,
      path,
      bytes: buf.length,
      contentType,
      fetchedAt: new Date(ts).toISOString(),
    }
  }
}
