// ══════ bili_asr：把视频里「说了什么」转成文字（R-16 T1）══════
// A 路：vendor/dsh-video-storyboard 的 ASR 客户端（OpenAPI 兼容，DSH_ASR_BASE_URL / DSH_ASR_API_KEY）
// B 路：本地 faster-whisper（材料 dsh-bili-watch/deps/_bili-asr.py，--json 输出 {text, segments}）
// 两路都走 lib/watch.mjs 的 download 缓存；先 A 后 B，A 路抛错也降级到 B（R-15 教训：单路不可依赖）。
import { dirname, join } from 'path'
import { existsSync, readdirSync, statSync } from 'fs'
import { freemem } from 'os'
import { fileURLToPath } from 'url'
import { transcribe as vendorTranscribe, canTranscribe, resolveAsrConfig } from '../vendor/dsh-video-storyboard/src/asr.js'
import { download, run, findFfmpegDir } from './watch.mjs'
import { audioDirect } from './bili.mjs'
import { readCred } from './cred.mjs'
import { bcutTranscribe } from './bcut.mjs'

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEPS = join(PKG_ROOT, 'deps')
const ASR_SCRIPT = join(DEPS, '_bili-asr.py')
const WIN = process.platform === 'win32'


/** C 路：必剪 AI 字幕（无 CC 视频的兜底路）。只把音频流 URL 交给必剪接口，不需要本地 ffmpeg/whisper。 */
export async function transcribeByBcut(bvid, opts = {}) {
  const clean = String(bvid || '').trim()
  if (!/^BV[0-9A-Za-z]{10}$/.test(clean)) return { ok: false, why: `不是 BV 号：${clean || '(空)'}` }
  try {
    const au = await audioDirect(clean, '132k', { cred: readCred() })
    if (!au?.ok) return { ok: false, why: `拿不到音频流：${au?.why || '未知'}` }
    const url = au.data?.url
    if (!url) return { ok: false, why: '拿不到音频流：audioDirect 无 url' }
    const r = await bcutTranscribe(url, opts)
    if (!r.ok) return r
    return { ...r, bvid: clean, title: au.data?.title, author: au.data?.author, duration: au.data?.duration }
  } catch (e) {
    return { ok: false, why: `必剪兜底异常：${String(e?.message ?? e).slice(0, 200)}` }
  }
}

/** B 路 python：deps/.venv-asr（脚本旁约定位置），也可用 DSH_ASR_PYTHON 指别处 */
function localPython() {
  const env = process.env.DSH_ASR_PYTHON
  if (env && existsSync(env)) return env
  const p = join(DEPS, '.venv-asr', WIN ? 'Scripts' : 'bin', WIN ? 'python.exe' : 'python')
  return existsSync(p) ? p : null
}

/** ffprobe 音频时长（秒）；探测失败返 0（宽松兜底，不挡转写） */
async function probeAudioSec(file) {
  try {
    const ffDir = findFfmpegDir()
    if (!ffDir) return 0
    const ffprobe = join(ffDir, WIN ? 'ffprobe.exe' : 'ffprobe')
    if (!existsSync(ffprobe)) return 0
    const r = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeoutMs: 30_000 })
    const v = parseFloat(String(r.out ?? '').trim())
    return Number.isFinite(v) ? v : 0
  } catch {
    return 0
  }
}

/** B 路内存/时长闸（材料 dsh-bili-watch lib/engine/asr.mjs:1016-1031 移植；E7-01 教训）。
 * 三段判据：①本地就绪（venv+脚本）②时长 ≤ asrMaxSec（默认 3600s，超长片 whisper 装不下）
 * ③freemem < asrMemMB（默认 2048MB）且 durSec>180 时拒绝——whisper 崩的是长片，
 * 短路片（≤180s）不受内存判据约束（材料原话）。
 * ⚠ TTL 教训（材料 :526）：调用方缓存 TTL 必须 > 最长转写时长，否则缓存先过期、结果没处写。 */
export function canRunAsr(durSec, cfg = {}) {
  const ready = asrReady()
  if (!ready.local) return { ok: false, reason: 'asr-not-ready', hint: ready.hint }
  const dur = Number(durSec) || 0
  const maxSec = Number(cfg.asrMaxSec) > 0 ? Number(cfg.asrMaxSec) : 3600
  if (dur > maxSec) return { ok: false, reason: 'asr-too-long', durSec: dur, maxSec }
  const memMB = Number(cfg.asrMemMB) > 0 ? Number(cfg.asrMemMB) : 2048
  if (dur > 180 && freemem() < memMB * 1024 * 1024) {
    return { ok: false, reason: 'asr-low-memory', durSec: dur, memMB, hint: '关掉大程序或调高 asrMemMB 后重试' }
  }
  return { ok: true }
}

/** 就绪状态探测（op bili_asr_ready 用） */
/** 模型缓存落点：机器若已设 HF_HOME/HF_HUB_CACHE（如 D:\AI\hf-cache），脚本 setdefault 不生效——按环境变量优先拼（2026-12-09 大肥鱼 m09816）。拼不出返回 undefined，不谎报。 */
function modelCachePath(model) {
  const hfHome = process.env.HF_HOME || process.env.HF_HUB_CACHE || join(PKG_ROOT, 'deps', '.hf-home')
  try {
    const hub = join(hfHome, 'hub', `models--Systran--faster-whisper-${model}`)
    if (!existsSync(hub)) return undefined
    const snaps = join(hub, 'snapshots')
    const hash = readdirSync(snaps)[0]
    if (!hash) return undefined
    return join(snaps, hash, 'model.bin')
  } catch { return undefined }
}

/** 就绪状态探测（op bili_asr_ready 用）。local 语义 = venv + 脚本 + 模型都在（缺模型不算就绪，免得真跑时空转——2026-12-09 大肥鱼 m09807）。 */
export function asrReady() {
  const cfg = resolveAsrConfig()
  const cloud = canTranscribe(cfg)
  const model = process.env.BILI_ASR_MODEL || 'small'
  const device = process.env.BILI_ASR_DEVICE || 'auto'
  const modelPath = modelCachePath(model)
  const modelCached = modelPath ? existsSync(modelPath) && statSync(modelPath).size > 1024 * 1024 : undefined
  const venvOk = Boolean(localPython() && existsSync(ASR_SCRIPT))
  const local = Boolean(venvOk && modelCached)
  return {
    ok: true,
    cloud,
    local,
    model,
    device,
    modelCached,
    modelPath: modelPath || undefined,
    cloudTarget: cloud ? (cfg.baseUrl || '') : undefined,
    localPython: venvOk ? localPython() : undefined,
    script: existsSync(ASR_SCRIPT) ? ASR_SCRIPT : undefined,
    hint: cloud
      ? undefined
      : local
        ? undefined
        : venvOk && modelCached === false
          ? `venv 和脚本就绪，但 whisper 模型没下（model.bin 缺失）。自动拉取会走 HF（被墙易断流），推荐手动：
            HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_SSL_VERIFY=1 deps/.venv-asr/Scripts/python.exe -c "from huggingface_hub import snapshot_download; print(snapshot_download('Systran/faster-whisper-${model}'))"
            或把模型放进 ${(process.env.HF_HOME || process.env.HF_HUB_CACHE || join(PKG_ROOT, 'deps', '.hf-home'))}\hub\。
            注：有 NVIDIA 卡但缺 cublas64_12.dll 时会自动降 CPU，慢 3-5 倍属正常。`
          : '两路都未就绪。A 路：设 DSH_ASR_BASE_URL + DSH_ASR_API_KEY（OpenAPI 兼容转写服务）；B 路：python -m venv deps/.venv-asr && deps/.venv-asr/Scripts/pip install faster-whisper，并确认 deps/_bili-asr.py 存在',
  }
}

/**
 * GPU 运行库探针（`deps/_bili-asr.py --probe-gpu`，exit 0=可用 / 1=不可用，无 JSON）。
 * 结果进程内缓存：同一进程里问多次只付一次 0.2s。
 * 为什么要它：`device` 报的是 env 值 `auto`，看不出**真会**走 cuda 还是 cpu；
 * 有 N 卡但缺 cublas64_12/cudnn64_9 时会静默降 CPU（慢 3-5 倍），用户只看到「怎么这么慢」。
 */
/**
 * GPU 运行库探针（`deps/_bili-asr.py --probe-gpu`，exit 0=可用 / 1=不可用，无 JSON）。
 * 结果进程内缓存：同一进程里问多次只付一次 0.2s。
 * 为什么要它：`device` 报的是 env 值 `auto`，看不出**真会**走 cuda 还是 cpu；
 * 有 N 卡但缺 cublas64_12/cudnn64_9 时会静默降 CPU（慢 3-5 倍），用户只看到「怎么这么慢」。
 */
let _gpuProbe
export async function probeGpu() {
  if (_gpuProbe) return _gpuProbe
  const py = localPython()
  if (!py || !existsSync(ASR_SCRIPT)) {
    _gpuProbe = { ok: false, reason: 'no-venv-or-script' }
    return _gpuProbe
  }
  try {
    const r = await run(py, [ASR_SCRIPT, '--probe-gpu'], { timeoutMs: 15_000 })
    if (r.code === 0) {
      _gpuProbe = { ok: true }
    } else {
      const lines2 = String(r.err || r.out || '').split(String.fromCharCode(10)).map((x) => x.trim()).filter(Boolean)
      _gpuProbe = { ok: false, reason: lines2.slice(-2).join(' ').slice(-240) || ('exit ' + r.code) }
    }
  } catch (e) {
    _gpuProbe = { ok: false, reason: String(e && e.message ? e.message : e).slice(-240) }
  }
  return _gpuProbe
}

/**
/** 给 op 用的深探测：在 asrReady() 基础上补「实际会走哪条设备」。 */
export async function asrReadyDeep() {
  const base = asrReady()
  const gpu = await probeGpu()
  const willUse = base.device === 'cpu' ? 'cpu' : base.device === 'cuda' ? (gpu.ok ? 'cuda' : 'cuda(会失败→降级 cpu)') : gpu.ok ? 'cuda' : 'cpu'
  const notes = []
  if (base.device === 'cuda' && !gpu.ok) notes.push(`BILI_ASR_DEVICE=cuda 但 GPU 运行库不可用（${gpu.reason}），转写会报错或降级`)
  if (base.device !== 'cpu' && gpu.ok) notes.push('GPU 可用：自动走 CUDA（同条音频实测 99.7s vs CPU 305.7s）')
  if (base.device !== 'cpu' && !gpu.ok && base.local) notes.push(`GPU 不可用（${gpu.reason}），自动降 CPU——慢 3-5 倍属正常，不是 bug`)
  return { ...base, gpu, willUse, notes: notes.length ? notes : undefined }
}

/**
 * 转写一条视频。
 * @param {string} bvid BV 号
 * @param {{dir?: string, lang?: string, asrMaxSec?: number, asrMemMB?: number, quota?: object, asrPerDay?: number}} opts
 *   quota = lib/asr-quota.mjs 造的每日熔断账本（矩阵 :232，只拦本地 whisper）；asrPerDay=0 不限
 * @returns {Promise<{ok:boolean, source?:'asr-api'|'asr-local', text?:string, segments?:Array, n?:number, model?:string, language?:string, file?:string, error?:string, hint?:string}>}
 */
export async function transcribe(bvid, { dir, lang, asrMaxSec, asrMemMB, quota, asrPerDay } = {}) {
  const model = process.env.BILI_ASR_MODEL || 'small'
  const device = process.env.BILI_ASR_DEVICE || 'auto'
  const dl = await download(bvid, { dir })
  if (!dl.ok) {
    const bc = await transcribeByBcut(bvid)
    if (bc.ok) return bc
    return { ok: false, error: dl.why, hint: dl.hint, bcutError: bc.why }
  }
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
  // R-17 B：内存/时长闸收口在 transcribe 入口（调用方不用各记一遍）；A 路远程转写不受本机内存约束，闸只挡 B 路。
  const durSec = await probeAudioSec(file)
  const gate = canRunAsr(durSec, { asrMaxSec, asrMemMB })
  if (!gate.ok) {
    const bc = await transcribeByBcut(bvid)
    if (bc.ok) return bc
    return { ok: false, error: `ASR 跳过（${gate.reason}）`, reason: gate.reason, ...(gate.hint ? { hint: gate.hint } : {}), ...(apiErr ? { apiError: apiErr } : {}), bcutError: bc.why, file }
  }
  // 每日熔断（矩阵 :232，吸收自 dsh-bili-pond transcribePerDay）：只拦本地 whisper（B 路），
  // 远程 ASR / 必剪不吃本机算力，不计数。到上限先试必剪，不成再把熔断原因直接告诉调用方。
  if (quota) {
    const q = quota.check(asrPerDay)
    if (!q.ok) {
      const bc = await transcribeByBcut(bvid)
      if (bc.ok) return bc
      return {
        ok: false,
        error: `ASR 跳过（每日熔断：今天已转写 ${q.used} 次、上限 ${q.limit} 次）`,
        reason: q.reason, used: q.used, limit: q.limit,
        hint: '今天本地 whisper 的额度用完了；可在设置里调高「本地 ASR 每日上限（asrPerDay）」，或明天自动解除',
        ...(apiErr ? { apiError: apiErr } : {}), bcutError: bc.why, file,
      }
    }
  }
  const py = localPython()
  if (py && existsSync(ASR_SCRIPT)) {
    const r = await run(py, [ASR_SCRIPT, file, '--json', '--lang', lang || 'zh', '--model', model, '--device', device], { timeoutMs: 900_000 })
    // 本地 whisper 真跑过就记一次（成败都算——算力已经花了），供每日熔断用
    try { if (quota) quota.record(1) } catch {}
    if (r.code === 0 && r.out) {
      try {
        const j = JSON.parse(r.out.trim().split(/\r?\n/).pop())
        const segs = Array.isArray(j.segments) ? j.segments : []
        const text = String(j.text ?? segs.map((s) => String(s.text ?? '').trim()).join('')).trim()
        if (text || segs.length) {
          return { ok: true, bvid, source: 'asr-local', text, segments: segs, n: segs.length, model, device, file }
        }
      } catch {
        // --json 解析失败：stdout 就当纯文本用（脚本 --json 只多打印一行 JSON）
      }
    }
    const bc = await transcribeByBcut(bvid)
    if (bc.ok) return bc
    return {
      ok: false, error: `本地 ASR 失败（退出码 ${r.code}）`,
      detail: (r.err || r.out || '').slice(-600), bcutError: bc.why, file,
    }
  }

  const bc = await transcribeByBcut(bvid)
  if (bc.ok) return bc
  const ready = asrReady()
  return {
    ok: false, error: 'ASR 未就绪', ...(apiErr ? { apiError: apiErr } : {}), bcutError: bc.why, file, hint: ready.hint,
  }
}

/**
 * 本机文件同链（矩阵 :169）：给一个本机音视频文件路径，走和线上视频同一套降级链
 * （A 路远程 ASR → B 路本地 whisper，B 路受 canRunAsr 时长/内存闸 + 每日熔断）。
 * 不做下载、不走必剪（必剪要 BV 号）。
 */
export async function transcribeLocal(file, { lang, asrMaxSec, asrMemMB, quota, asrPerDay } = {}) {
  const f = String(file ?? '').trim()
  if (!f) return { ok: false, error: '缺 file（本机音视频文件路径）' }
  if (!existsSync(f)) return { ok: false, error: `本机文件不存在：${f}`, hint: '给绝对路径，或相对当前目录的路径' }
  try {
    if (!statSync(f).isFile()) return { ok: false, error: `不是文件：${f}` }
  } catch (e) {
    return { ok: false, error: `读不到本机文件：${String(e?.message ?? e).slice(0, 200)}` }
  }
  const model = process.env.BILI_ASR_MODEL || 'small'
  const device = process.env.BILI_ASR_DEVICE || 'auto'

  // A 路：远程 ASR（配了 key 才走；不受本机内存约束）
  let apiErr = null
  try {
    const cfg = resolveAsrConfig()
    if (canTranscribe(cfg)) {
      const ffDir = findFfmpegDir()
      const r = await vendorTranscribe({
        input: f,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        ffmpegPath: ffDir ? join(ffDir, WIN ? 'ffmpeg.exe' : 'ffmpeg') : undefined,
      })
      if (r && Array.isArray(r.segments) && r.segments.length) {
        const text = r.segments.map((s) => String(s.text ?? '').trim()).join('')
        return { ok: true, file: f, source: 'asr-api', text, segments: r.segments, n: r.segments.length, model: r.model, language: r.language }
      }
    }
  } catch (e) {
    apiErr = String(e?.message ?? e).slice(0, 300)
  }

  // B 路：本地 whisper（时长/内存闸 + 每日熔断都照旧生效）
  const durSec = await probeAudioSec(f)
  const gate = canRunAsr(durSec, { asrMaxSec, asrMemMB })
  if (!gate.ok) {
    return { ok: false, file: f, error: `ASR 跳过（${gate.reason}）`, reason: gate.reason, ...(gate.hint ? { hint: gate.hint } : {}), ...(apiErr ? { apiError: apiErr } : {}) }
  }
  if (quota) {
    const q = quota.check(asrPerDay)
    if (!q.ok) {
      return { ok: false, file: f, error: `ASR 跳过（每日熔断：今天已转写 ${q.used} 次、上限 ${q.limit} 次）`, reason: q.reason, used: q.used, limit: q.limit, ...(apiErr ? { apiError: apiErr } : {}) }
    }
  }
  const py = localPython()
  if (py && existsSync(ASR_SCRIPT)) {
    const r = await run(py, [ASR_SCRIPT, f, '--json', '--lang', lang || 'zh', '--model', model, '--device', device], { timeoutMs: 900_000 })
    try { if (quota) quota.record(1) } catch {}
    if (r.code === 0 && r.out) {
      try {
        const j = JSON.parse(r.out.trim().split(String.fromCharCode(10)).pop())
        const segs = Array.isArray(j.segments) ? j.segments : []
        const text = String(j.text ?? segs.map((s) => String(s.text ?? '').trim()).join('')).trim()
        if (text || segs.length) {
          return { ok: true, file: f, source: 'asr-local', text, segments: segs, n: segs.length, model, device, durSec }
        }
      } catch { /* --json 解析失败：落到下面按失败返回 */ }
    }
    return { ok: false, file: f, error: `本地 ASR 失败（退出码 ${r.code}）`, detail: (r.err || r.out || '').slice(-600), ...(apiErr ? { apiError: apiErr } : {}) }
  }
  const ready = asrReady()
  return { ok: false, file: f, error: 'ASR 未就绪', ...(apiErr ? { apiError: apiErr } : {}), hint: ready.hint }
}
