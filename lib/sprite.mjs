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
  // B 站给的是协议相对地址（//bimp.hdslb.com/...）；读图的一方多半要完整 URL，这里统一补 https:。
  const images = (Array.isArray(data.image) ? data.image.filter(Boolean) : [])
    .map((u) => (/^\/\//.test(u) ? `https:${u}` : u))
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

/**
 * 一次取齐「N 个等距时刻」在官方雪碧图上的位置。
 *
 * 为什么要这个：bili_watch 正常走 ffmpeg 抽帧；可新机器 clone 下来时
 * `tools/` 目录是 `scripts/link-tools.mjs` 链的、不在 git 里，ffmpeg 就没有。
 * 那时不该直接「看不了」，因为 B 站官方本来就给了一份雪碧图 + 帧表——
 * 我们只要算出「第几秒在第几张图的第几格」，模型自己按坐标取图即可。
 *
 * 只算坐标，不下载、不解码、不落文件。任何异常都返回 []（宁可少给，不抛）。
 * 取样口径：把 index 覆盖的时间轴等分成 frames 段取起点，重复格按
 * `imgUrl+col+row` 去重——帧间隔约 10s 时 8 个取样点常落到同一格，
 * 去重后模型看到的才是「真的不同的画面」。
 */
export async function spriteFrames(bvid, { frames = 8, fetchImpl, cols = DEFAULT_COLS } = {}) {
  const shot = await fetchShot(bvid, { fetchImpl })
  if (!shot || !shot.images.length || !shot.index.length) return []
  const n = Math.max(1, Math.min(Number(frames) || 8, 64))
  const duration = shot.index[shot.index.length - 1]
  if (!Number.isFinite(duration) || duration <= 0) return []

  const out = []
  const seen = new Set()
  for (let i = 0; i < n; i += 1) {
    const sec = (duration * i) / n
    const at = frameAt(shot, sec, { cols })
    if (!at) continue
    const key = `${at.imgUrl}#${at.col},${at.row}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ sec: Math.round(sec * 10) / 10, ...at })
  }
  return out
}
