// ══════ bili_ocr：把视频画面里的字读出来（R-16 T2）══════
// 复用 vendor/dsh-video-storyboard 的 ocr.js（rapidocr bridge：ocrPython / detectSubtitleBand / readBand）
// + lib/watch.mjs 的 download 缓存与 storyboard 抽帧；单秒抽帧走 ffmpeg（-ss at）。
import { dirname, join } from 'path'
import { homedir } from 'os'
import * as fs from 'fs'
import { existsSync, readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { execFileSync } from 'child_process'
import { ocrPython, detectSubtitleBand, readBand } from '../vendor/dsh-video-storyboard/src/ocr.js'
import { download, storyboard, findFfmpegDir, run } from './watch.mjs'
import { makeFrameCache } from './frame-cache.mjs'

const WIN = process.platform === 'win32'

/**
 * 挑一个能 import rapidocr_onnxruntime 的 python。
 * vendor 的 ocrPython() 只猜 D:/asr-local 与 Python313，本机是 Python310（PATH 里），猜不中。
 * 顺序：DSH_OCR_PYTHON → 本插件 venv → PATH 的 python → vendor 的猜测。
 */
function pickPython() {
  const env = process.env
  const exe = WIN ? 'python.exe' : 'python3'
  const venvPy = join(dirname(fileURLToPath(import.meta.url)), '..', 'deps', '.venv-asr', WIN ? join('Scripts', 'python.exe') : join('bin', 'python3'))
  const cands = []
  if (env.DSH_OCR_PYTHON) cands.push({ path: env.DSH_OCR_PYTHON })
  cands.push({ path: venvPy })
  cands.push({ cmd: WIN ? 'python' : 'python3' })
  const v = ocrPython()
  if (v) cands.push({ path: v })
  for (const c of cands) {
    if (c.path) { if (existsSync(c.path)) return c.path; continue }
    try { execFileSync(WIN ? 'where' : 'which', [c.cmd], { stdio: 'ignore' }); return c.cmd } catch { /* 不在 PATH */ }
  }
  return null
}

/** 就绪状态探测（op bili_ocr_ready 用）——async：探包走 run() 不阻塞事件循环（2026-12-10 大肥鱼单）。 */
export async function ocrReady() {
  const python = pickPython()
  if (!python) {
    return {
      ok: true,
      ready: false,
      hint: 'OCR 未就绪：pip install rapidocr_onnxruntime（装到默认 python），或设 DSH_OCR_PYTHON 指向可用 python',
    }
  }
  // ready 语义「python + 包可导入」—— rapidocr_onnxruntime 模型随 pip 包自带
  // （实测 readFrames 真跑 ok:true n:1，无需 faster-whisper 式首跑下载），包可导入即可用。
  // 每次调用都探一次 import（几十毫秒），不缓存——缓存会掩盖装包中途的假阳性。
  const r = await run(python, ['-c', 'import rapidocr_onnxruntime'], { timeoutMs: 20_000 })
  if (r.code !== 0) {
    return {
      ok: true,
      ready: false,
      python,
      hint: 'python 在但 rapidocr_onnxruntime 没装上（' + String(r.err || r.out || '').slice(-120) + '）：pip install rapidocr_onnxruntime',
    }
  }
  return { ok: true, ready: true, python }
}

/** 单秒抽帧：ffmpeg -ss {at} -i video -frames:v 1 out.png（T6 字幕驱动关键帧用） */
async function grabFrame(videoFile, at, outPath) {
  const dir = findFfmpegDir()
  if (!dir) return { ok: false, error: '没找到 ffmpeg（包内与 DSH_HOME/tools 都没有）' }
  const exe = join(dir, WIN ? 'ffmpeg.exe' : 'ffmpeg')
  const r = await run(exe, ['-ss', String(at), '-i', videoFile, '-frames:v', '1', '-y', outPath], { timeoutMs: 120_000 })
  if (r.code !== 0) return { ok: false, error: `ffmpeg 抽帧失败（退出码 ${r.code}）`, detail: (r.err || '').slice(-300) }
  return { ok: true, image: outPath }
}

// ══════ 帧缓存（§5.2「三键一致性 + 跨进程等锁」）══════
// 复用 lib/frame-cache.mjs：键 = bvid + cid + at（at 量化到 0.1 秒）。
// cid 位这里传「视频文件指纹 size-mtimeMs」—— 分P 或清晰度任一变化都换键，
// 比只按 cid 区分更严，能防「同一分P换了清晰度」串台。
// 落盘走 put（tmp+rename 原子），抽帧段套 withFrameLock（跨进程互斥；等不到锁就降级直抽，不卡死）。
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
let _frameCache = null
function frameCache() {
  if (_frameCache) return _frameCache
  const cacheDir = process.env.DSH_FRAME_CACHE_DIR || join(DSH_HOME, 'bili-one', 'frames')
  // TTL 默认 7 天（BILI_FRAME_TTL_HOURS 可调）；进程首次建缓存时顺手清一次过期帧，失败不影响出图
  const ttlHours = Number(process.env.BILI_FRAME_TTL_HOURS || 168)
  _frameCache = makeFrameCache({ fs, cacheDir, ttlMs: (Number.isFinite(ttlHours) && ttlHours > 0 ? ttlHours : 168) * 3600_000 })
  try { _frameCache.prune() } catch { /* 清理失败不影响出图 */ }
  return _frameCache
}

/** 视频文件指纹：内容一变（重新下载 / 换清晰度 / 换分P）就换缓存键 */
function frameFingerprint(file) {
  try {
    const st = fs.statSync(file)
    return `${st.size}-${Math.round(st.mtimeMs)}`
  } catch {
    return 'unknown'
  }
}

/**
 * 取一帧（带缓存 + 跨进程锁）。命中直接返回路径，不调 ffmpeg。
 * @returns {Promise<{ok:boolean, image?:string, fromCache?:boolean, degradedLock?:string, error?:string, detail?:string}>}
 */
async function frameAt({ bvid, file, at }) {
  const fc = frameCache()
  const fp = frameFingerprint(file)
  const sec = Math.round(Number(at))
  const hit = fc.get({ bvid, cid: fp, at: sec })
  if (hit.hit) return { ok: true, image: hit.path, fromCache: true }
  const out = join(dirname(file), `${bvid}-at${sec}.png`)
  const locked = await fc.withFrameLock(bvid, async () => {
    // 双检：等锁期间别人可能已经把这帧写好了
    const again = fc.get({ bvid, cid: fp, at: sec })
    if (again.hit) return { ok: true, image: again.path, fromCache: true }
    const g = await grabFrame(file, at, out)
    if (!g.ok) return g
    try { fc.put({ bvid, cid: fp, at: sec, data: readFileSync(g.image) }) } catch { /* 缓存写失败不影响出图 */ }
    return { ok: true, image: g.image, fromCache: false }
  })
  if (locked.locked) return locked.result
  // 等锁超时（别的进程正抽同一视频）：降级直抽，不进缓存，绝不卡死
  const g = await grabFrame(file, at, out)
  return g.ok ? { ...g, degradedLock: locked.why } : g
}

/**
 * 批量取帧：一次拿锁、锁内并发抽，比逐帧 `frameAt` 少等 N-1 次锁、少串行 N-1 段 ffmpeg。
 *
 * 为什么不能在调用方直接并发（`.all(plan.map(t => frameAt(...)))`）：`frameAt` 内部是**跨进程文件锁**
 * （`openSync(lock,'wx')`），同一 bvid 的第 2、3 个调用会 EEXIST 卡到 `lockWaitMs` 超时才降级直抽，
 * 不但没并发，还把缓存写丢了。所以锁只拿一次，锁内自己排队。
 * @returns {Promise<{ok:boolean, shots:Array<{at:number, image:string|null, fromCache?:boolean, error?:string, detail?:any, degradedLock?:string}>}>}
 */
async function framesAt({ bvid, file, ts, concurrency = 3 }) {
  const fc = frameCache()
  const fp = frameFingerprint(file)
  const shots = ts.map((t) => ({ at: t, image: null }))
  // 先全部查缓存（命中越多，后面 ffmpeg 越少）
  ts.forEach((t, i) => {
    const hit = fc.get({ bvid, cid: fp, at: Math.round(t) })
    if (hit.hit) shots[i] = { at: t, image: hit.path, fromCache: true }
  })
  const todo = shots.map((x, i) => ({ i, t: x.at, image: x.image })).filter((x) => !x.image)
  if (!todo.length) return { ok: true, shots }

  const outPath = (t) => join(dirname(file), `${bvid}-at${Math.round(t)}.png`)
  const locked = await fc.withFrameLock(bvid, async () => {
    let cur = 0
    const worker = async () => {
      for (;;) {
        const k = cur++
        if (k >= todo.length) return
        const { i, t } = todo[k]
        const sec = Math.round(t)
        // 双检：等锁期间别的进程可能已经把这帧写好了
        const again = fc.get({ bvid, cid: fp, at: sec })
        if (again.hit) { shots[i] = { at: t, image: again.path, fromCache: true }; continue }
        const g = await grabFrame(file, t, outPath(t))
        if (!g.ok) { shots[i] = { at: t, image: null, error: g.error, detail: g.detail }; continue }
        try { fc.put({ bvid, cid: fp, at: sec, data: readFileSync(g.image) }) } catch { /* 缓存写失败不影响出图 */ }
        shots[i] = { at: t, image: g.image, fromCache: false }
      }
    }
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), todo.length) }, worker))
  })
  if (locked.locked) return { ok: true, shots }

  // 等锁超时（别的进程正抽同一视频）：串行降级直抽，不进缓存，绝不卡死
  for (const x of shots) {
    if (x.image || x.error) continue
    const g = await grabFrame(file, x.at, outPath(x.at))
    if (g.ok) { x.image = g.image; x.degradedLock = locked.why } else { x.error = g.error; x.detail = g.detail }
  }
  return { ok: true, shots }
}

/**
 * 读画面里的字。
 * @param {string} bvid BV 号
 * @param {{at?: number, frames?: number, dir?: string, strategy?: string}} opts
 *   - at：抽「第 at 秒」单帧（T6：点字幕句看那一秒的画面）
 *   - 否则整段 storyboard 抽帧（默认 8 帧）
 * @returns {Promise<{ok:boolean, bvid?:string, n?:number, images?:string[], band?:number[], texts?:string[], items?:Array, file?:string, error?:string, hint?:string}>}
 */
export async function readFrames({ bvid, at, timestamps, frames, dir, strategy = 'compact' } = {}) {
  const dl = await download(bvid, { dir })
  if (!dl.ok) return { ok: false, error: dl.why, hint: dl.hint }
  const file = dl.file

  const python = pickPython()
  if (!python) return { ok: false, file, ...(() => { const r = ocrReady(); return { error: 'OCR 未就绪', hint: r.hint } })() }

  let images = []
  let cacheHit = false
  // 多帧：一串时间点各抽一帧（吸收自 dsh-bilibili 的选帧结果 / Agent 指定的 timestamps）
  if (Array.isArray(timestamps) && timestamps.length) {
    const plan = timestamps
      .map((t) => Math.floor(Number(t)))
      .filter((t) => Number.isFinite(t) && t >= 0)
      .slice(0, 30)
    if (!plan.length) return { ok: false, file, error: 'timestamps 里没有有效秒数' }
    // 批量取：一次拿锁、锁内 3 路并发，比逐帧串行少等 N-1 次锁 + N-1 段 ffmpeg
    const batched = await framesAt({ bvid, file, ts: plan })
    const bad = batched.shots.find((x) => x.error)
    if (bad) return { ok: false, file, error: bad.error, at: bad.at, ...(bad.detail ? { detail: bad.detail } : {}) }
    const shots = batched.shots.map((x) => ({ at: x.at, image: x.image, ...(x.fromCache ? { fromCache: true } : {}) }))
    images = shots.map((x) => x.image)
    // 逐帧读字后按时间点回填，调用方才知道哪句字属于哪一秒
    const d0 = await detectSubtitleBand({ python, frames: images.slice(0, 3) })
    const band0 = d0?.band ?? null
    const items0 = (await readBand({ python, images })) ?? []
    const framesOut = shots.map((x, i) => ({
      at: x.at,
      image: x.image,
      text: String(items0[i]?.text ?? '').trim(),
    }))
    return {
      ok: true, bvid, n: images.length, images,
      ...(shots.every((x) => x.fromCache) ? { fromCache: true } : {}),
      ...(band0 != null ? { band: band0 } : {}),
      frames: framesOut,
      texts: framesOut.map((x) => x.text).filter(Boolean),
      file,
    }
  }
  if (at != null) {
    const g = await frameAt({ bvid, file, at })
    if (!g.ok) return { ok: false, file, error: g.error, ...(g.detail ? { detail: g.detail } : {}) }
    images = [g.image]
    if (g.fromCache) cacheHit = true
  } else {
    const sb = await storyboard(file, { dir: dirname(file), frames: Math.max(1, Math.min(30, Number(frames) || 8)), strategy })
    if (!sb.ok) return { ok: false, file, error: sb.why, ...(sb.hint ? { hint: sb.hint } : {}) }
    images = sb.sheetList || [sb.sheet]
  }

  // 字幕带检测（前三帧够用）+ 逐帧读字
  const d = await detectSubtitleBand({ python, frames: images.slice(0, 3) })
  const band = d?.band ?? null
  const items = (await readBand({ python, images })) ?? []
  const texts = items.map((i) => String(i.text ?? '').trim()).filter(Boolean)
  return {
    ok: true, bvid, n: images.length, images,
    ...(cacheHit ? { fromCache: true } : {}),
    ...(band != null ? { band } : {}),
    texts,
    ...(texts.length ? { items } : {}),
    file,
  }
}
