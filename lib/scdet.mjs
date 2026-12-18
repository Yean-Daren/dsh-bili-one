/**
 * 分镜兜底：有 ffmpeg、但没装 dsh-video-storyboard 时自己抽帧拼图。
 *
 * 为什么需要这一层：
 *   `lib/watch.mjs` 的分镜首路是第三方包 `dsh-video-storyboard`，
 *   它在 <profile>/node_modules 里，换台机器 clone 下来通常没有。
 *   原来的兜底是官方雪碧图（B 站预生成的整段均匀网格），
 *   但雪碧图只有在线、且粒度固定 —— 想要「按场景切」必须自己动 ffmpeg。
 *
 * 所以这一层的定位是「比雪碧图准、比没有强」：
 *   · 有 ffmpeg → 先用 scdet 滤镜找切点，再在切点附近取帧；找不到切点就均匀取
 *   · 没 ffmpeg → 明确 ok:false，交给上层继续往雪碧图回落
 *
 * 刻意不引第三方依赖：ffmpeg 是包内 tools/ 里的二进制，参数全都走 CLI。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, delimiter, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { runExecFileSync } from './exec.mjs'
import { hsvSceneTimes } from './vendor/watch/scene-hsv.mjs'

const WIN = process.platform === 'win32'
const FFMPEG_BIN = WIN ? 'ffmpeg.exe' : 'ffmpeg'
// 包内工具目录（<包>/tools）—— 和 lib/watch.mjs 同一套位置，换机器 clone 下来也在
const PKG_TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools')
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

/**
 * 找 ffmpeg：调用方给的最优先，其次包内 tools、$DSH_HOME/tools，最后扫 PATH。
 *
 * 为什么必须自带这一层：`lib/watch.mjs` 那条链会显式传 exe，但任何**外部**调用方
 * （含 `bili_danmaku` 传 cuts、E2E 脚本、以后的 CLI）直接 `sceneCuts(file)` 时没人给它，
 * 于是统统返回 no-ffmpeg —— 这条兜底就白写了（2026-12-12 真跑才发现）。
 */
export function resolveFfmpeg(candidates = []) {
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  for (const p of [join(PKG_TOOLS, 'ffmpeg', 'bin', FFMPEG_BIN), join(DSH_HOME, 'tools', 'ffmpeg', 'bin', FFMPEG_BIN)]) {
    if (existsSync(p)) return p
  }
  for (const d of String(process.env.PATH || '').split(delimiter)) {
    if (d && existsSync(join(d, FFMPEG_BIN))) return join(d, FFMPEG_BIN)
  }
  return null
}

/**
 * 均匀采样点：把 [0, duration) 切成 count 份，取每份中点。
 * 取中点而不是端点，理由和 `lib/watch-window.mjs` 一样 ——
 * 0 秒常是黑场或台标，末尾常是黑场或推荐位，两端取帧等于白给。
 */
export function pickEvenly(duration, count) {
  const d = Number(duration)
  const n = Math.floor(Number(count))
  if (!Number.isFinite(d) || d <= 0) return []
  if (!Number.isFinite(n) || n <= 0) return []
  const step = d / n
  const out = []
  for (let i = 0; i < n; i += 1) out.push(round2(step * (i + 0.5)))
  return out
}

/**
 * 从切点里挑 want 个帧时间。
 *
 * 为什么不直接用全部切点：片长 3 小时能检出一两百个切点，全抽会拼成几十张图，
 * 模型看不过来、token 也扛不住。均匀**按索引**抽样（不是按时间），
 * 保证每个时间段都被代表到 —— 按时间等距会在长镜头密集处反复取同一段。
 *
 * `lead`：切点本身是「第一帧已换画面」的那个时刻，有的转录器把该帧算在新场景里、
 * 有的算旧的。+40ms 让帧落在新画面内，避开切换瞬间的残影/交叉溶解。
 */
export function pickCuts(cuts, want, { duration, lead = 0.04 } = {}) {
  const list = Array.isArray(cuts) ? cuts.filter((t) => Number.isFinite(t) && t >= 0) : []
  const n = Math.floor(Number(want))
  if (!list.length || !Number.isFinite(n) || n <= 0) return []
  const out = []
  if (list.length <= n) {
    for (const t of list) out.push(round2(t + lead))
  } else {
    const step = list.length / n
    for (let i = 0; i < n; i += 1) out.push(round2(list[Math.floor(i * step)] + lead))
  }
  const max = Number(duration)
  return out.filter((t) => (!Number.isFinite(max) || max <= 0 ? true : t < max))
}

/**
 * 从 ffmpeg showinfo 的 stderr 里抠切点时间。
 *
 * showinfo 每命中一帧打一行，形如：
 *   [Parsed_showinfo_2 @ 0000...] n:  12 pts:  15360 pts_time:1.5 ...
 * 我们只要 pts_time。重复值（同一时刻多行）按 0.05 秒粒度去重，
 * 否则一个闪白转场会被记成好几个切点。
 */
export function parseSceneCuts(text, { duration, minGap = 1, skipBefore = 0.5 } = {}) {
  const s = String(text || '')
  const re = /pts_time:\s*(-?\d+(?:\.\d+)?)/g
  const head = Math.max(0, Number(skipBefore) || 0)
  const hits = []
  let m
  while ((m = re.exec(s)) !== null) {
    const t = Number(m[1])
    if (!Number.isFinite(t) || t < 0) continue
    // 开场 head 秒内的「切点」是台标撤走 / 黑场结束，不是镜头切换。
    // 不过滤的话会切出一个 0.04 秒的格子，下游密度条上显示成「0.0–0.0」。
    if (t < head) continue
    if (Number.isFinite(duration) && duration > 0 && t > duration) continue
    hits.push(t)
  }
  hits.sort((a, b) => a - b)
  const gap = Math.max(0, Number(minGap) || 0)
  const out = []
  for (const t of hits) {
    if (!out.length || t - out[out.length - 1] >= gap) out.push(round2(t))
  }
  return out
}

/**
 * 用 scdet 找场景切点。
 *
 * 滤镜写法：`select='gt(scene,THRESH)',showinfo`
 *   · scene 是 ffmpeg 内置的场景变化分数（0~1），阈值 0.4 对大多数实拍可用
 *   · 输出丢到 null：只借它跑一遍解码，不落盘
 *   · 加 `-an` 关音频、`-f null -` 不产生文件
 *
 * 返回 ok:false 的三种情况要能区分清楚（调用方据此决定是否继续回落）：
 *   no-ffmpeg / ffmpeg-failed / no-cuts（no-cuts 是正常结果，不算错）
 */
export async function sceneCuts(file, { ffmpeg, threshold = 0.4, duration, minGap = 1, timeoutMs = 300_000 } = {}) {
  const bin = resolveFfmpeg([ffmpeg])
  if (!bin) return { ok: false, why: 'no-ffmpeg' }
  const th = clamp01(threshold)
  const args = [
    '-hide_banner',
    '-nostats',
    '-i', file,
    '-an',
    '-filter:v', `select='gt(scene,${th})',showinfo`,
    '-f', 'null',
    '-',
  ]
  const r = await runFfmpeg(bin, args, { timeoutMs })
  const cuts = parseSceneCuts(r.err, { duration, minGap })
  if (!r.ok && !cuts.length) {
    return { ok: false, why: 'ffmpeg-failed', detail: (r.err || '').slice(-500) }
  }
  return { ok: true, cuts, threshold: th, ffmpeg: bin }
}

/**
 * 抽帧 + 拼图。
 *
 * 两段 ffmpeg：
 *   1) 每帧一条 `-ss T -i file -frames:v 1`（逐帧 seek 比 select 精确，
 *      但慢；帧数只有个位数时完全够用）
 *   2) `tile=COLSxROWS` 拼成一张，pad 到 16 的倍数避免个别解码器报错
 *
 * 抽帧失败不抛：返回 ok:false + 已经抽到的帧，让调用方决定用几张。
 */
export async function buildSheet(file, { ffmpeg, dir, frames = 8, duration, times, timeoutMs = 300_000 } = {}) {
  const bin = resolveFfmpeg([ffmpeg])
  if (!bin) return { ok: false, why: 'no-ffmpeg' }
  const list = Array.isArray(times) && times.length ? times : pickEvenly(duration, frames)
  if (!list.length) return { ok: false, why: 'no-times' }

  const cols = Math.ceil(Math.sqrt(list.length))
  const rows = Math.ceil(list.length / cols)
  const tmp = []
  for (let i = 0; i < list.length; i += 1) {
    const out = join(dir, `.scdet-${String(i + 1).padStart(2, '0')}.png`)
    // 第 i 帧取 T 之后的第一帧：`-ss` 放 -i 前面是快速 seek（关键帧级），
    // 对分镜够用；放后面才精确到帧，但慢一个量级，这里不需要。
    const r = await runFfmpeg(
      bin,
      ['-hide_banner', '-nostats', '-ss', String(list[i]), '-i', file, '-frames:v', '1', '-y', out],
      { timeoutMs },
    )
    if (r.ok && existsSync(out)) tmp.push(out)
  }
  if (!tmp.length) return { ok: false, why: 'no-frames' }

  const sheet = join(dir, 'scdet-sheet.png')
  // `-i tmp_%02d.png` 需要连续编号，中途失败会断档 —— 这里用 concat demuxer 更稳
  const listFile = join(dir, '.scdet-list.txt')
  const fs = await import('node:fs')
  fs.writeFileSync(
    listFile,
    tmp.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
    'utf8',
  )
  const r = await runFfmpeg(
    bin,
    [
      '-hide_banner', '-nostats',
      '-f', 'concat', '-safe', '0', '-i', listFile,
      '-vf', `scale=480:-2,tile=${cols}x${rows}:padding=4:margin=4:color=black`,
      '-frames:v', '1', '-y', sheet,
    ],
    { timeoutMs },
  )
  try {
    fs.unlinkSync(listFile)
  } catch {}
  for (const f of tmp) {
    try {
      fs.unlinkSync(f)
    } catch {}
  }
  if (!r.ok || !existsSync(sheet)) {
    return { ok: false, why: 'tile-failed', detail: (r.err || '').slice(-500) }
  }
  return { ok: true, sheet, frames: tmp.length, cols, rows, times: list.slice(0, tmp.length) }
}


/**
 * W1：HSV 网格分补切点（同亮度换色 —— PPT 翻页这类 scdet 会失明）。
 * 带执行器：用 lib/exec.mjs 的 runExecFileSync 作同步 run 喂给 hsvSceneTimes。
 * 失败不抛，返回 { times, ok, why }（与 hsvSceneTimes 同形）。
 */
export function hsvSceneCuts(file, { ffmpeg, th = 0.3, timeoutMs = 300_000, ...rest } = {}) {
  const bin = ffmpeg || resolveFfmpeg()
  if (!bin) return { times: [], ok: false, why: 'no-ffmpeg' }
  try {
    return hsvSceneTimes(file, bin, {
      ...rest,
      th,
      run: (b, args, opts) => runExecFileSync(b, args, { ...opts, timeout: Math.max(1000, Number(timeoutMs) || 300_000) }),
    })
  } catch (e) {
    return { times: [], ok: false, why: `hsv-failed: ${e?.code || e?.message || 'ERR'}` }
  }
}

/* ── 内部 ───────────────────────────────────────────── */

function round2(x) {
  return Math.round(x * 100) / 100
}

function clamp01(x) {
  const n = Number(x)
  if (!Number.isFinite(n)) return 0.4
  return Math.min(0.99, Math.max(0.01, n))
}

function runFfmpeg(bin, args, { timeoutMs = 300_000 } = {}) {
  return new Promise((resolve) => {
    let out = ''
    let err = ''
    let done = false
    const p = spawn(bin, args, { windowsHide: true })
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try {
        p.kill('SIGKILL')
      } catch {}
      resolve({ ok: false, code: -1, out, err: `${err}\n[timeout ${timeoutMs}ms]` })
    }, Math.max(1000, Number(timeoutMs) || 300_000))
    p.stdout?.on('data', (d) => {
      out += d.toString()
    })
    p.stderr?.on('data', (d) => {
      err += d.toString()
    })
    p.on('error', (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok: false, code: -1, out, err: `${err}\n${e.message}` })
    })
    p.on('close', (code) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok: code === 0, code, out, err })
    })
  })
}
