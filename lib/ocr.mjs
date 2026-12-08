// ══════ bili_ocr：把视频画面里的字读出来（R-16 T2）══════
// 复用 vendor/dsh-video-storyboard 的 ocr.js（rapidocr bridge：ocrPython / detectSubtitleBand / readBand）
// + lib/watch.mjs 的 download 缓存与 storyboard 抽帧；单秒抽帧走 ffmpeg（-ss at）。
import { dirname, join } from 'path'
import { ocrPython, detectSubtitleBand, readBand } from '../vendor/dsh-video-storyboard/src/ocr.js'
import { download, storyboard, findFfmpegDir, run } from './watch.mjs'

const WIN = process.platform === 'win32'

/** 就绪状态探测（op bili_ocr_ready 用） */
export function ocrReady() {
  const python = ocrPython()
  return {
    ok: true,
    ready: Boolean(python),
    python: python || undefined,
    hint: python
      ? undefined
      : 'OCR 未就绪：pip install rapidocr_onnxruntime（装到默认 python），或设 DSH_OCR_PYTHON 指向可用 python',
  }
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
export async function readFrames({ bvid, at, frames, dir, strategy = 'compact' } = {}) {
  const dl = await download(bvid, { dir })
  if (!dl.ok) return { ok: false, error: dl.why, hint: dl.hint }
  const file = dl.file

  const python = ocrPython()
  if (!python) return { ok: false, file, ...(() => { const r = ocrReady(); return { error: 'OCR 未就绪', hint: r.hint } })() }

  let images = []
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
