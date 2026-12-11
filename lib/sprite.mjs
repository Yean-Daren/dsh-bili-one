// lib/sprite.mjs —— 无 ffmpeg 的抽帧回落（2026-12-11 大肥鱼施工单 2）
// ============================================================================
// 病根：bili_watch 的分镜图走本地 ffmpeg（storyboard-N），环境里没有 ffmpeg
// 就一帧都拿不到。B 站官方其实给了一份「雪碧图 + 帧序号表」：
//
//   GET https://api.bilibili.com/x/player/videoshot?bvid=BVID&index=1
//   data.image       雪碧图 URL 数组（每张约 10×10 格）
//   data.index       每帧对应的秒数数组（浮点，帧间隔约 10s）
//   data.img_x_size  每格像素宽
//   data.img_y_size  每格像素高
//
// 本模块只算坐标，不下载图、不碰 ffmpeg——调用方拿到 {imgUrl,col,row,x,y,w,h}
// 自己按需取格（CSS background-position 或裁剪都行）。
// ============================================================================

const VIDEOSHOT_URL = 'https://api.bilibili.com/x/player/videoshot'

/** 官方雪碧图每张固定 10 列；列数可由调用方覆盖。 */
const DEFAULT_COLS = 10

/**
 * 归一化 videoshot 的 data：容忍字段缺失与形状漂移。
 * 返回 {images, index, imgX, imgY} 或 null（连基本形状都没有时）。
 */
export function normalizeShot(data) {
  if (!data || typeof data !== 'object') return null
  const images = Array.isArray(data.image) ? data.image.filter(Boolean) : []
  const index = Array.isArray(data.index)
    ? data.index.map((n) => Number(n)).filter((n) => Number.isFinite(n))
    : []
  if (!images.length) return null
  const imgX = Number(data.img_x_size) || null
  const imgY = Number(data.img_y_size) || null
  return { images, index, imgX, imgY }
}

/**
 * 「秒 → 第几张图第几格」。
 * 返回 { imgUrl, col, row, x, y, w, h }；无法定位（无 index/无图/无格宽高）返回 null。
 * 边界：sec 超出 index 范围取最后一帧；index 为空视为第 0 帧（第 0 张第 0 格）。
 */
export function frameAt(shot, sec, { cols = DEFAULT_COLS } = {}) {
  if (!shot) return null
  const { images, index, imgX, imgY } = shot
  if (!images.length || !imgX || !imgY) return null
  // null/undefined/空串不是合法秒数——显式拒绝，别让 Number(null)=0 静默变第 0 帧。
  if (sec === null || sec === undefined || sec === '') return null
  if (!Number.isFinite(Number(sec))) return null
  const s = Number(sec)

  // index 为空：官方接口偶尔只给图不给帧表——降级到第 0 张第 0 格。
  let frame = 0
  if (index.length) {
    // index 是升序秒数表：找最后一个 <= s 的帧；sec 在表前取第 0 帧，超范围取最后一帧。
    let lo = 0
    let hi = index.length - 1
    if (s <= index[0]) frame = 0
    else if (s >= index[hi]) frame = hi
    else {
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (index[mid] <= s) lo = mid
        else hi = mid - 1
      }
      frame = lo
    }
  }

  // 帧在雪碧图上的分格：每张格数由 index 总帧数与张数推（对不上时是降级口径，不是官方口径）。
  const perImg = index.length ? Math.ceil(index.length / images.length) : 1
  const imgIdx = Math.min(Math.floor(frame / perImg), images.length - 1)
  const inImg = frame - imgIdx * perImg
  const col = inImg % Math.max(1, cols)
  const row = Math.floor(inImg / Math.max(1, cols))

  return {
    imgUrl: images[imgIdx],
    col,
    row,
    x: col * imgX,
    y: row * imgY,
    w: imgX,
    h: imgY,
  }
}

/**
 * 拉取并归一化一份 videoshot。fetchImpl 可注入（测试用 mock），
 * 默认原生 fetch。任何网络/解析失败返回 null，绝不抛。
 */
export async function fetchShot(bvid, { fetchImpl } = {}) {
  try {
    if (!bvid || typeof bvid !== 'string') return null
    const doFetch = fetchImpl ?? fetch
    const res = await doFetch(`${VIDEOSHOT_URL}?bvid=${encodeURIComponent(bvid)}&index=1`)
    if (!res || !res.ok) return null
    const body = await res.json()
    // 官方响应是 {code,data,...}；有的部署把 data 直接当 body 返回——两种都认。
    const data = body && typeof body === 'object' && 'data' in body ? body.data : body
    return normalizeShot(data)
  } catch {
    return null
  }
}
