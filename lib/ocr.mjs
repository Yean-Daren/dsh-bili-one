// ══════ bili_ocr：把视频画面里的字读出来（R-16 T2）══════
// 复用 vendor/dsh-video-storyboard 的 ocr.js（rapidocr bridge：ocrPython / detectSubtitleBand / readBand）
// + lib/watch.mjs 的 download 缓存与 storyboard 抽帧；单秒抽帧走 ffmpeg（-ss at）。
import { dirname, join } from 'path'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { execFileSync } from 'child_process'
import { ocrPython, detectSubtitleBand, readBand } from '../vendor/dsh-video-storyboard/src/ocr.js'
import { download, storyboard, findFfmpegDir, run } from './watch.mjs'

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
  // 多帧：一串时间点各抽一帧（吸收自 dsh-bilibili 的选帧结果 / Agent 指定的 timestamps）
  if (Array.isArray(timestamps) && timestamps.length) {
    const plan = timestamps
      .map((t) => Math.floor(Number(t)))
      .filter((t) => Number.isFinite(t) && t >= 0)
      .slice(0, 30)
    if (!plan.length) return { ok: false, file, error: 'timestamps 里没有有效秒数' }
    const shots = []
    for (const t of plan) {
      const out = join(dirname(file), `${bvid}-at${t}.png`)
      const g = await grabFrame(file, t, out)
      if (!g.ok) return { ok: false, file, error: g.error, at: t, ...(g.detail ? { detail: g.detail } : {}) }
      shots.push({ at: t, image: g.image })
    }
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
      ...(band0 != null ? { band: band0 } : {}),
      frames: framesOut,
      texts: framesOut.map((x) => x.text).filter(Boolean),
      file,
    }
  }
  if (at != null) {
    const out = join(dirname(file), `${bvid}-at${Math.round(Number(at))}.png`)
    const g = await grabFrame(file, at, out)
    if (!g.ok) return { ok: false, file, error: g.error, ...(g.detail ? { detail: g.detail } : {}) }
    images = [g.image]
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
    ...(band != null ? { band } : {}),
    texts,
    ...(texts.length ? { items } : {}),
    file,
  }
}
