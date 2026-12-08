// ══════ bili_asr：把视频里「说了什么」转成文字（R-16 T1）══════
// A 路：vendor/dsh-video-storyboard 的 ASR 客户端（OpenAPI 兼容，DSH_ASR_BASE_URL / DSH_ASR_API_KEY）
// B 路：本地 faster-whisper（材料 dsh-bili-watch/deps/_bili-asr.py，--json 输出 {text, segments}）
// 两路都走 lib/watch.mjs 的 download 缓存；先 A 后 B，A 路抛错也降级到 B（R-15 教训：单路不可依赖）。
import { dirname, join } from 'path'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { transcribe as vendorTranscribe, canTranscribe, resolveAsrConfig } from '../vendor/dsh-video-storyboard/src/asr.js'
import { download, run, findFfmpegDir } from './watch.mjs'

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEPS = join(PKG_ROOT, 'deps')
const ASR_SCRIPT = join(DEPS, '_bili-asr.py')
const WIN = process.platform === 'win32'

/** B 路 python：deps/.venv-asr（脚本旁约定位置），也可用 DSH_ASR_PYTHON 指别处 */
function localPython() {
  const env = process.env.DSH_ASR_PYTHON
  if (env && existsSync(env)) return env
  const p = join(DEPS, '.venv-asr', WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python')
  return existsSync(p) ? p : null
}

/** 就绪状态探测（op bili_asr_ready 用） */
export function asrReady() {
  const cfg = resolveAsrConfig()
  const cloud = canTranscribe(cfg)
  const local = Boolean(localPython() && existsSync(ASR_SCRIPT))
  return {
    ok: true,
    cloud,
    local,
    cloudTarget: cloud ? (cfg.baseUrl || '') : undefined,
    localPython: local ? localPython() : undefined,
    script: existsSync(ASR_SCRIPT) ? ASR_SCRIPT : undefined,
    hint: cloud
      ? undefined
      : local
        ? undefined
        : '两路都未就绪。A 路：设 DSH_ASR_BASE_URL + DSH_ASR_API_KEY（OpenAPI 兼容转写服务）；B 路：python -m venv deps/.venv-asr && deps/.venv-asr/Scripts/pip install faster-whisper，并确认 deps/_bili-asr.py 存在',
  }
}

/**
 * 转写一条视频。
 * @param {string} bvid BV 号
 * @param {{dir?: string, lang?: string}} opts
 * @returns {Promise<{ok:boolean, source?:'asr-api'|'asr-local', text?:string, segments?:Array, n?:number, model?:string, language?:string, file?:string, error?:string, hint?:string}>}
 */
export async function transcribe(bvid, { dir, lang } = {}) {
  const dl = await download(bvid, { dir })
  if (!dl.ok) return { ok: false, error: dl.why, hint: dl.hint }
  const file = dl.file

  // ── A 路：远程 ASR（vendor 客户端，返回 null = 云端没配 key / 音轨太短）──
  let apiErr = null
  try {
    const cfg = resolveAsrConfig()
    if (canTranscribe(cfg)) {
      const ffDir = findFfmpegDir()
      const r = await vendorTranscribe({
        input: file,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        ffmpegPath: ffDir ? join(ffDir, WIN ? 'ffmpeg.exe' : 'ffmpeg') : undefined,
      })
      if (r && Array.isArray(r.segments) && r.segments.length) {
        const text = r.segments.map((s) => String(s.text ?? '').trim()).join('')
        return {
          ok: true, bvid, source: 'asr-api', text,
          segments: r.segments, n: r.segments.length,
          model: r.model, language: r.language, file,
        }
      }
    }
  } catch (e) {
    apiErr = String(e?.message ?? e).slice(0, 300) // 记下 A 路死因，失败报告里带上，不静默
  }

  // ── B 路：本地 whisper（_bili-asr.py --json → stdout 一行 {text, segments}）──
  const py = localPython()
  if (py && existsSync(ASR_SCRIPT)) {
    const r = await run(py, [ASR_SCRIPT, file, '--json', '--lang', lang || 'zh'], { timeoutMs: 900_000 })
    if (r.code === 0 && r.out) {
      try {
        const j = JSON.parse(r.out.trim().split(/\r?\n/).pop())
        const segs = Array.isArray(j.segments) ? j.segments : []
        const text = String(j.text ?? segs.map((s) => String(s.text ?? '').trim()).join('')).trim()
        if (text || segs.length) {
          return { ok: true, bvid, source: 'asr-local', text, segments: segs, n: segs.length, file }
        }
      } catch {
        // --json 解析失败：stdout 就当纯文本用（脚本 --json 只多打印一行 JSON）
      }
    }
    return {
      ok: false, error: `本地 ASR 失败（退出码 ${r.code}）`,
      detail: (r.err || r.out || '').slice(-600), file,
    }
  }

  const ready = asrReady()
  return {
    ok: false, error: 'ASR 未就绪', ...(apiErr ? { apiError: apiErr } : {}), file, hint: ready.hint,
  }
}
