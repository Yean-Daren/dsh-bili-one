// 视频文件从哪来：插件自己从 B站 下（DASH 画面 + 音轨，ffmpeg 合成 mp4），不需要 yt-dlp。
// 吸收自 dsh-bili-eyes src/media.js（2026-12-05 P12 刀2）：yt-dlp 仍是主来源（cfg.ytdlpPath），
// 这里是它的替补——yt-dlp 不在 PATH 时自动走 DASH。
//
// 清晰度按「短边」挑：竖屏视频的 height 是长边，按 height 比会把 1080×1920 当成 1920P。
// 编码优先 HEVC：同样清晰度体积约为 AVC 的 1/3，任何 ffmpeg 都自带解码器（AV1 要看编译选项）。
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { resolveDataDir } from './paths.mjs'
import { getJson } from './bili.mjs'
import { UA } from './wbi.mjs'
import { friendlyNetError } from './net.mjs'

const REFERER = 'https://www.bilibili.com/'
const CODEC_RANK = { hev1: 0, hvc1: 0, avc1: 1, av01: 2 }
const MEDIA_MAX_BYTES = 500 * 1048576 // 媒体缓存上限 500MB，超了从最旧删起（要可配再进 DEFAULTS）
const shortSide = (t) => Math.min(t.width || t.height || 0, t.height || t.width || 0)
const urlsOf = (t) => [t.baseUrl ?? t.base_url, ...(t.backupUrl ?? t.backup_url ?? [])].filter(Boolean)

const mediaDir = () => path.join(resolveDataDir(), 'media')

/** 画面轨：短边不超过 maxShort 的最清楚的；同档按编码排（HEVC>AVC>AV1）。都超了就取最小的。 */
export function pickVideo(tracks, maxShort) {
  const list = (tracks || []).filter((t) => t.baseUrl || t.base_url)
  if (!list.length) return null
  const fit = list.filter((t) => shortSide(t) <= maxShort)
  const pool = fit.length ? fit : list.filter((t) => shortSide(t) === Math.min(...list.map(shortSide)))
  const best = Math.max(...pool.map(shortSide))
  const rank = (t) => CODEC_RANK[String(t.codecs).split('.')[0]] ?? 9
  return pool.filter((t) => shortSide(t) === best).sort((a, b) => rank(a) - rank(b) || a.bandwidth - b.bandwidth)[0] ?? null
}

/** 音轨只用来转写和算音量，挑最小的一条。 */
export function pickAudio(tracks) {
  const list = (tracks || []).filter((t) => t.baseUrl || t.base_url)
  if (!list.length) return null
  return list.sort((a, b) => (a.bandwidth || 0) - (b.bandwidth || 0))[0]
}

/** ffmpeg 能不能跑：缓存 5 分钟（没有 ffmpeg 时直接走 yt-dlp/文字路径，不要慢慢失败）。 */
const ffmpegChecked = new Map()
export function ffmpegReady() {
  const hit = ffmpegChecked.get('ffmpeg')
  if (hit && Date.now() - hit.at < 300_000) return hit.p
  const p = new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 10_000, windowsHide: true }, (err) => resolve(!err))
  })
  ffmpegChecked.set('ffmpeg', { at: Date.now(), p })
  return p
}

async function download(urls, file, signal) {
  let last; let lastUrl
  for (const url of urls) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: REFERER }, signal })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(file))
      return
    } catch (e) { last = e; lastUrl = url; if (signal?.aborted) break }
  }
  throw new Error(`视频下载失败：${friendlyNetError(last, lastUrl)}`)
}

function run(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 << 20 }, (err, _out, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().split('\n').slice(-2).join(' ').slice(0, 200)))
      else resolve()
    })
  })
}

/** 超过容量上限就从最旧的删起（只动本目录下本插件命名的文件）。 */
function prune(dir, maxBytes, keep) {
  let files
  try {
    files = fs.readdirSync(dir).filter((f) => /^BV\w+-p\d+-\d+p\.mp4$/.test(f))
      .map((f) => { const p = path.join(dir, f); const st = fs.statSync(p); return { p, size: st.size, at: st.mtimeMs } })
      .sort((a, b) => a.at - b.at)
  } catch { return }
  let total = files.reduce((n, f) => n + f.size, 0)
  for (const f of files) {
    if (total <= maxBytes) break
    if (f.p === keep) continue
    try { total -= f.size; fs.rmSync(f.p, { force: true }) } catch { /* 下一轮再试 */ }
  }
}

/** playurl（SIGNED_PATHS 自动签名）：拿 dash 流清单。 */
async function fetchDash(bvid, cid, cred) {
  const r = await getJson(`https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&fnval=16&fnver=0`, cred)
  if (!r.ok) throw new Error(r.why || 'playurl 请求失败')
  const dash = r.data?.dash
  if (!dash?.video?.length) throw new Error('该视频没有 DASH 流（可能不支持在线播放）')
  return { dash, duration: Number(r.data.duration || 0) }
}

const inflight = new Map()

/**
 * 确保本地有一份 {bvid} P{page} 的 mp4：有缓存直接返回，没有就 DASH 下载+ffmpeg 合成。
 * 返回 {file,height,codec,bytes,cached}；同一文件并发调用共享同一份任务。
 */
export function ensureVideo(bvid, cid, { page = 1, maxShort = 1080, cred, timeoutMs = 180_000, log = () => {} } = {}) {
  fs.mkdirSync(mediaDir(), { recursive: true })
  const file = path.join(mediaDir(), `BV${bvid.replace(/^BV/, '')}-p${page}-${maxShort}p.mp4`)
  if (fs.existsSync(file) && fs.statSync(file).size > 0) {
    return Promise.resolve({ file, cached: true })
  }
  if (inflight.has(file)) return inflight.get(file)
  const job = (async () => {
    const { dash, duration } = await fetchDash(bvid, cid, cred)
    let v = pickVideo(dash.video, maxShort)
    // 老视频只有 AVC，长片体积会很大：估算超过 200MB 就降一档（eyes media.js 同款）
    while (v && duration * v.bandwidth / 8 > 200 * 1048576) {
      const lower = pickVideo(dash.video, shortSide(v) - 1)
      if (!lower || shortSide(lower) >= shortSide(v)) break
      v = lower
    }
    const a = pickAudio(dash.audio)
    if (!v) throw new Error('没有可用的画面轨')
    const tmp = `${file}.${process.pid}`
    const signal = AbortSignal.timeout(timeoutMs)
    const t0 = Date.now()
    try {
      await Promise.all([download(urlsOf(v), `${tmp}.v`, signal), a ? download(urlsOf(a), `${tmp}.a`, signal) : null])
      await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', `${tmp}.v`, ...(a ? ['-i', `${tmp}.a`] : []),
        '-map', '0:v:0', ...(a ? ['-map', '1:a:0'] : []), '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', tmp], 120_000)
      fs.renameSync(tmp, file)
    } finally {
      for (const f of [`${tmp}.v`, `${tmp}.a`, tmp]) { try { fs.rmSync(f, { force: true }) } catch { /* 尽力清理 */ } }
    }
    const bytes = fs.statSync(file).size
    const codec = String(v.codecs).split('.')[0]
    log(`下载了 ${bvid} P${page}：${shortSide(v)}P ${codec}，${(bytes / 1048576).toFixed(1)} MB，${((Date.now() - t0) / 1000).toFixed(1)} 秒`)
    prune(mediaDir(), MEDIA_MAX_BYTES, file)
    return { file, height: shortSide(v), codec, bytes, cached: false }
  })().finally(() => inflight.delete(file))
  inflight.set(file, job)
  return job
}
