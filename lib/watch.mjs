/**
 * watch.mjs —— 让它真的「看」视频，而不只是读字幕。
 * ============================================================================
 * 链路：BV号 → yt-dlp 拉文件 → ffmpeg/ffprobe 扫切点 → 拼一张分镜大图
 *
 * 为什么不是"自己解析 playurl 再下载"：
 *   B站 的 playurl 要 wbi 签名 + 画质分级 + 音视频分离再合流，一遍下来是几百行；
 *   yt-dlp 已经把这些踩完了，而且它对 B站的适配跟得上改动。
 *   所以这里只做**编排**：确保零件在、命令对、产物落到自己的目录、失败说人话。
 *
 * 零件（都在 ~/.dsh 下，找不到会明确报缺哪件，不会假装成功）：
 *   · yt-dlp   → ~/.dsh/bin/yt-dlp.exe → PATH
 *   · ffmpeg/ffprobe → dsh-video-storyboard 自己会按 $DSH_HOME/tools/ffmpeg/bin 找
 *   · storyboard → <profile>/node_modules/dsh-video-storyboard/bin/storyboard.mjs
 * ============================================================================
 */
import { runSpawn } from './exec.mjs'
import { spriteFrames } from './sprite.mjs'
import { pickCuts, pickEvenly, sceneCuts, hsvSceneCuts, buildSheet } from './scdet.mjs'
import { cleanKey } from './vendor/watch/keys.mjs'
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join, basename, dirname, resolve as resolvePath } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const WIN = process.platform === 'win32'
// 包自带的工具目录：ffmpeg / ffprobe / yt-dlp 都躺在 <包>/tools 下（见 scripts/link-tools.mjs）
const PKG_TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools')

/** 探一个 exe：返回路径或 null。区分「没有」和「有但读不到」是本机踩过的坑。 */
function probe(path) {
  try {
    return statSync(path).isFile() ? path : null
  } catch {
    return null
  }
}

export function findYtDlp(explicit) {
  const cands = [
    explicit,
    join(PKG_TOOLS, 'yt-dlp', WIN ? 'yt-dlp.exe' : 'yt-dlp'), // 包自带优先：换机器也能用
    join(DSH_HOME, 'bin', WIN ? 'yt-dlp.exe' : 'yt-dlp'),
    join(PKG_TOOLS, 'ffmpeg', 'bin', WIN ? 'ffmpeg.exe' : 'ffmpeg'), // 顺带把 ffmpeg 也指出来
    join(homedir(), 'AppData', 'Roaming', 'Python', 'Python312', 'Scripts', WIN ? 'yt-dlp.exe' : 'yt-dlp'),
    join(homedir(), 'AppData', 'Roaming', 'Python', 'Python311', 'Scripts', WIN ? 'yt-dlp.exe' : 'yt-dlp'),
  ].filter(Boolean)
  for (const c of cands) {
    const hit = probe(c)
    if (hit) return { path: hit, source: c === explicit ? 'settings' : c.startsWith(PKG_TOOLS) ? 'bundle' : 'auto' }
  }
  // 最后交给 PATH
  return { path: WIN ? 'yt-dlp.exe' : 'yt-dlp', source: 'PATH' }
}

/** 包内 ffmpeg 目录（storyboard 会读 DSH_FFMPEG_DIR，我们的 run() 会把它塞进 env） */
export function findFfmpegDir() {
  const dir = join(PKG_TOOLS, 'ffmpeg', 'bin')
  if (probe(join(dir, WIN ? 'ffmpeg.exe' : 'ffmpeg'))) return dir
  const home = join(DSH_HOME, 'tools', 'ffmpeg', 'bin')
  if (probe(join(home, WIN ? 'ffmpeg.exe' : 'ffmpeg'))) return home
  return null
}

/**
 * 把包内 ffmpeg 交给 storyboard（也塞进 PATH，让它内部任何 `ffmpeg` 裸调用都能命中）。
 * storyboard 的 binaries.js 认 DSH_FFMPEG_DIR / DSH_FFMPEG_PATH / FFMPEG_PATH 三个名，
 * 三个都给上，省得它走自己的候选链去找一个不存在的路径。
 */
function ffmpegEnv() {
  const dir = findFfmpegDir()
  if (!dir) return {}
  const exe = join(dir, WIN ? 'ffmpeg.exe' : 'ffmpeg')
  const probeExe = join(dir, WIN ? 'ffprobe.exe' : 'ffprobe')
  return {
    DSH_FFMPEG_DIR: dir,
    DSH_FFMPEG_PATH: exe,
    FFMPEG_PATH: exe,
    PATH: `${dir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH || ''}`,
    // 顺手把 ffprobe 也指给 yt-dlp（合流时才用得上）
    ...(probe(probeExe) ? { FFPROBE_PATH: probeExe } : {}),
  }
}

/** storyboard 装在 profile 里，全 profile 逐个探（当前 profile 优先，不再硬编码 web/desktop）
 *  —— 原实现跳过当前 profile，web 一卸载就漏报「没找到」（audit-bili-one-r4-gaps 2026-12-05） */
export function findStoryboard() {
  // 逃生阀兼测试钩子：显式说「别用分镜包」就直接当没装，
  // 上层会落到包内 ffmpeg 的 scdet 兜底（包坏了、或要验兜底链时用）。
  if (process.env.DSH_NO_STORYBOARD === '1') return null
  const profilesDir = join(DSH_HOME, 'profiles')
  let names = []
  try {
    names = readdirSync(profilesDir).filter((n) => {
      try {
        return statSync(join(profilesDir, n)).isDirectory()
      } catch {
        return false
      }
    })
  } catch {}
  const cur = process.env.DSH_PROFILE
  if (cur && names.includes(cur)) names = [cur, ...names.filter((n) => n !== cur)]
  const roots = names.map((n) => ({ r: join(profilesDir, n, 'node_modules', 'dsh-video-storyboard'), p: n }))
  roots.push({ r: join(DSH_HOME, 'node_modules', 'dsh-video-storyboard'), p: '(global)' })
  for (const { r, p } of roots) {
    const bin = join(r, 'bin', 'storyboard.mjs')
    if (probe(bin)) return { dir: r, bin, profile: p, foreign: p !== cur }  // cur 空=环境没透传，宁多报借勿漏报（大肥鱼 P21 复核）
  }
  return null
}

/** 用 ffprobe 拿时长（秒）。拿不到返回 null —— 调用方别当 0 用，
 *  0 和「不知道」在分镜里是完全不同的两件事：前者会算出空窗口、后者该回落到别路。 */
async function probeDuration(file) {
  const dir = findFfmpegDir()
  if (!dir) return null
  const bin = join(dir, WIN ? 'ffprobe.exe' : 'ffprobe')
  if (!probe(bin)) return null
  const r = await run(
    bin,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
    { timeoutMs: 60_000 },
  )
  if (r.code !== 0) return null
  const v = Number(String(r.out).trim())
  return Number.isFinite(v) && v > 0 ? v : null
}

/** 分镜兜底：没装 dsh-video-storyboard 时，用包内 ffmpeg 自己抽帧拼图。
 *  scdet 找切点 → 按索引均匀挑 frames 个 → tile 拼一张。
 *  找不到切点就均匀取（长镜头片很常见，这时候均匀反而对）。 */
async function scdetFallback(file, { dir, frames, timeoutMs }) {
  const fdir = findFfmpegDir()
  if (!fdir) return { ok: false, why: 'no-ffmpeg' }
  const exe = join(fdir, WIN ? 'ffmpeg.exe' : 'ffmpeg')
  if (!probe(exe)) return { ok: false, why: 'no-ffmpeg' }
  mkdirSync(dir, { recursive: true })
  const duration = await probeDuration(file)
  if (!duration) return { ok: false, why: 'no-duration' }
  const sc = await sceneCuts(file, { ffmpeg: exe, duration, timeoutMs })
  let times = sc.ok && sc.cuts.length ? pickCuts(sc.cuts, frames, { duration }) : []
  let route = sc.ok && sc.cuts.length ? 'scdet' : 'even'
  let cutsN = sc.ok ? sc.cuts.length : 0
  if (!times.length) {
    // W1：scdet 没找到切点（同亮度换色会失明）→ 用 HSV 网格分再找一圈
    const hv = hsvSceneCuts(file, { ffmpeg: exe, timeoutMs })
    if (hv.ok && hv.times.length) {
      times = pickCuts(hv.times, frames, { duration })
      route = 'hsv'
      cutsN = hv.times.length
    }
  }
  if (!times.length) times = pickEvenly(duration, frames)
  if (!times.length) return { ok: false, why: 'no-times' }
  const built = await buildSheet(file, { ffmpeg: exe, dir, duration, times, timeoutMs })
  if (!built.ok) return { ok: false, why: built.why }
  const stamp = cleanKey(basename(file).replace(/\.[^.]+$/, ''))
  const to = join(dir, `${stamp}-sheet.png`)
  let sheet = built.sheet
  try {
    renameSync(built.sheet, to)
    sheet = to
  } catch {
    /* 改名失败就用手上那张，别为了路径让整条链失败 */
  }
  return {
    ok: true,
    sheet,
    sheetList: [sheet],
    frames: built.frames,
    sheets: 1,
    cuts: cutsN,
    route,
  }
}

/** 用 ffprobe 验有没有音轨。B 站 dash 的纯视频流（常见 av1）会让 faster-whisper 抛
 *  `IndexError: tuple index out of range`（2026-12-08 踩过，白降了一次 PyAV 版本）。
 *  known=false 表示验不了（没 ffprobe / 命令失败）—— 那就别下结论，别把「不确定」说成「没有」。 */
async function probeAudio(file) {
  const dir = findFfmpegDir()
  if (!dir) return { known: false, why: '没找到包内 ffmpeg，跳过音轨检查' }
  const bin = join(dir, WIN ? 'ffprobe.exe' : 'ffprobe')
  if (!probe(bin)) return { known: false, why: 'ffprobe 不在 ffmpeg/bin 里' }
  const r = await run(bin, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file], {
    timeoutMs: 30_000,
  })
  if (r.code !== 0) return { known: false, why: (r.err || '').slice(-200) }
  return { known: true, audio: /\baudio\b/.test(r.out) }
}

/** 跑一条命令，收 stdout/stderr，超时杀掉 */
export function run(cmd, args, { cwd, timeoutMs = 600_000, env } = {}) {
  return new Promise((resolve) => {
    let out = ''
    let err = ''
    let done = false
    const child = runSpawn(cmd, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', ...(env || {}) },
    })
    const timer = setTimeout(() => {
      if (!done) {
        done = true
        try {
          child.kill('SIGKILL')
        } catch {}
        resolve({ code: -1, out, err: err + `\n[超时 ${timeoutMs}ms，已终止]` })
      }
    }, timeoutMs)
    child.stdout?.on('data', (d) => (out += d))
    child.stderr?.on('data', (d) => (err += d))
    child.on('error', (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code: -1, out, err: err + String(e?.message ?? e) })
    })
    child.on('exit', (code) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, out, err })
    })
  })
}

/**
 * 下载一个视频。同 bvid 已有文件就复用（看片手账一轮里会被调好几次，别重复下）。
 * @returns {{ok:true,file:string,fromCache:boolean}|{ok:false,why:string}}
 */
export async function download(bvid, { dir, ytdlpPath, height = 480, timeoutMs = 600_000 } = {}) {
  const clean = String(bvid || '').trim()
  // ⚠️ 必须绝对化：yt-dlp 的 cwd 就是 dir，-o 再给相对路径会被拼两次
  //    （真踩过：文件落到 test/.tmp/media/test/.tmp/media/BVxxx.mp4 里）
  dir = resolvePath(dir || join(DSH_HOME, 'bili-one', 'media'))
  if (!/^BV[0-9A-Za-z]{10}$/.test(clean)) {
    return { ok: false, why: `不是 BV 号：${clean || '(空)'}` }
  }
  mkdirSync(dir, { recursive: true })

  // 缓存：扫目录里已有的 bv14.mp4 之类
  // 门槛 64KB → 256KB：半截下载（yt-dlp 被杀/断网）留下的文件很容易过 64KB，
  // 复用它等于把坏文件喂给 ffmpeg（2026-12-09 体检发现的静默坏路）。480p 十秒也有 500KB+。
  try {
    const lower = clean.toLowerCase()
    for (const f of readdirSync(dir)) {
      const lf = f.toLowerCase()
      if (lf.startsWith(lower) && /\.(mp4|mkv|flv|m4s|webm)$/.test(lf)) {
        const full = join(dir, f)
        try {
          if (statSync(full).size > 256 * 1024) {
            const av = await probeAudio(full)
            if (av.known && av.audio === false) {
              // 缓存命中的坏文件（上轮 av1 纯视频流）：删掉，跳出整个缓存循环走三路重下。
              // 与下载路「无音轨就删换路」语义对齐——原样 return 会让坏缓存永远命中、ASR 永远 IndexError（2026-12-09 大肥鱼审出）。
              try { unlinkSync(full) } catch {}
              break
            }
            return { ok: true, file: full, fromCache: true, hasAudio: av.known ? av.audio : undefined }
          }
        } catch {}
      }
    }
  } catch {}

  const yt = findYtDlp(ytdlpPath)
  // 多路（m11490）：B 站 dash 下 `b` 常挑成 av1 纯视频流（无音轨），ffprobe 只报 `0,av1,video`，
  // faster-whisper 拿不到 audio 就抛 IndexError: tuple index out of range（2026-12-08 踩过）。
  // 第一路就要 +ba；万一还是拿到纯视频（音轨被限/合并失败），删掉换下一路 —— 别把坏文件交出去，
  // 也别留在目录里让下次缓存命中继续喂坏文件（BV1Eqnb6AEsM.mp4 就是这么来的）。
  const formats = [
    `bv*[height<=${height}]+ba/b[height<=${height}]/b`,
    `bv*[height<=${height}]+ba[abr>=64]/b[height<=${height}]+ba/b`,
    `worstvideo+worstaudio/worst`,
  ]
  const attempts = []
  for (let i = 0; i < formats.length; i++) {
    const before = new Set(readdirSync(dir))
    const r = await run(
      yt.path,
      ['--no-warnings', '--no-playlist', '--no-progress', '-f', formats[i], '-o', join(dir, `${clean}.%(ext)s`), `https://www.bilibili.com/video/${clean}`],
      { cwd: dir, timeoutMs },
    )
    if (r.code !== 0) {
      // 半截文件比坏文件更坑：它过缓存门槛、又不完整。这一路产生的全部清掉。
      for (const f of readdirSync(dir)) {
        if (!before.has(f) && f.toLowerCase().startsWith(clean.toLowerCase())) {
          try {
            unlinkSync(join(dir, f))
          } catch {}
        }
      }
      attempts.push({ route: i + 1, fmt: formats[i], why: `yt-dlp 退出码 ${r.code}`, detail: (r.err || r.out || '').slice(-300) })
      continue
    }
    const produced = readdirSync(dir).filter((f) => f.toLowerCase().startsWith(clean.toLowerCase()))
    if (!produced.length) {
      attempts.push({ route: i + 1, fmt: formats[i], why: '说成功了但目录里没有新文件' })
      continue
    }
    const file = join(dir, produced.sort((a, b) => statSync(join(dir, b)).size - statSync(join(dir, a)).size)[0])
    const av = await probeAudio(file)
    const hasAudio = av.known ? av.audio : undefined
    if (hasAudio === false && i < formats.length - 1) {
      try {
        unlinkSync(file)
      } catch {}
      attempts.push({ route: i + 1, fmt: formats[i], why: '拿到纯视频（无音轨），换下一路' })
      continue
    }
    return { ok: true, file, fromCache: false, hasAudio, route: i + 1, attempts: attempts.length ? attempts : undefined }
  }
  return {
    ok: false,
    why: '三路都没下到可用文件',
    attempts,
    hint: yt.source === 'PATH' ? '没在 ~/.dsh/bin 找到 yt-dlp；装一个或把路径写进设置' : undefined,
  }
}

/**
 * 出一张分镜图。storyboard CLI 把图写在 cwd 下的 storyboard.png，
 * 所以 cwd 设成目标目录、跑完改名 —— 别去猜它有没有 --out。
 */
export async function storyboard(videoFile, { dir, frames = 8, strategy = 'compact', detail = 'low', timeoutMs = 600_000 } = {}) {
  dir = resolvePath(dir || join(DSH_HOME, 'bili-one', 'media'))
  const sb = findStoryboard()
  if (!sb) {
    // 先别急着说「没有」：分镜包是 profile 级依赖，换台机器通常没装，
    // 但包内 ffmpeg 是从 git 外部链接进来的，往往在。有 ffmpeg 就能自己切。
    const fb = await scdetFallback(videoFile, { dir, frames, timeoutMs })
    if (fb.ok) return fb
    return {
      ok: false,
      why: '没找到 dsh-video-storyboard（profiles/*/node_modules 里都没有）',
      hint:
        fb.why === 'no-ffmpeg'
          ? '它是视觉插件；装好之后这条链才会通（也没找到包内 ffmpeg，两条路都不通）'
          : `它是视觉插件；装好之后这条链才会通（ffmpeg 兜底也失败：${fb.why}）`,
    }
  }
  mkdirSync(dir, { recursive: true })
  const stamp = cleanKey(basename(videoFile).replace(/\.[^.]+$/, ''))
  const r = await run(
    process.execPath,
    [sb.bin, videoFile, '--frames', String(frames), '--strategy', String(strategy), '--detail', String(detail)],
    // 把包自带的 ffmpeg 交给 storyboard：它认 DSH_FFMPEG_DIR，找不到才回头翻默认路径
    { cwd: dir, timeoutMs, env: ffmpegEnv() },
  )
  // 帧多的时候 CLI 会切成 storyboard-1.png / storyboard-2.png …
  // （踩过：只认 storyboard.png 会在 12 帧时误报"没出图"）
  const producedFiles = readdirSync(dir)
    .filter((f) => /^storyboard(-\d+)?\.png$/i.test(f))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (!producedFiles.length) {
    return { ok: false, why: `storyboard 没出图（退出码 ${r.code}）`, detail: (r.err || r.out || '').slice(-800) }
  }
  const names = []
  const multi = producedFiles.length > 1
  producedFiles.forEach((f, i) => {
    const to = join(dir, multi ? `${stamp}-sheet${i + 1}.png` : `${stamp}-sheet.png`)
    try {
      renameSync(join(dir, f), to)
      names.push(to)
    } catch {
      names.push(join(dir, f))
    }
  })
  // 从日志里抠出帧数/切点，报告给调用方（比让模型数格子准）
  const cuts = /\[scan\]\s*(\d+)\s*帧\s*→\s*(\d+)\s*个切点/.exec(r.out) ?? []
  const plan = /\[plan\]\s*(\d+)\s*帧\s*→\s*(\d+)\s*张/.exec(r.out) ?? []
  return {
    ok: true,
    sheet: names[0],
    sheetList: names,
    scannedFrames: cuts[1] ? Number(cuts[1]) : undefined,
    cuts: cuts[2] ? Number(cuts[2]) : undefined,
    frames: plan[1] ? Number(plan[1]) : frames,
    sheets: names.length,
    log: r.out.trim().split('\n').slice(0, 6).join('\n'),
  }
}

/** 一步到位：BV号 → 分镜图。给工具层用。 */
export async function watch(bvid, { dir, ytdlpPath, height = 480, frames = 8, strategy = 'compact', detail = 'low', log } = {}) {
  const dl = await download(bvid, { dir, ytdlpPath, height })
  if (!dl.ok) {
    log?.(`看片下载失败 ${bvid}：${dl.why}`)
    return dl
  }
  if (dl.hasAudio === false) {
    log?.(`注意：${bvid} 下到的文件没有音轨（B 站 dash 纯视频流常见）。抽帧不受影响，ASR/字幕会失败。`)
  }
  const sb = await storyboard(dl.file, { dir, frames, strategy, detail })
  if (!sb.ok) {
    // 抽帧失败先别放弃：官方本来就有雪碧图 + 帧表，算坐标给模型自己取。
    // 触发场景很具体——新机器 clone 下来 tools/ 是链接的、不在 git 里，
    // 没有 ffmpeg 或没装 dsh-video-storyboard，这条回落能把「看不了」变成「能看」。
    const fb = await spriteFrames(bvid, { frames })
    if (fb.length) {
      log?.(`看片抽帧失败（${sb.why}），回落官方雪碧图 ${fb.length} 格`)
      return {
        ok: true,
        fallback: 'official-sprite',
        why_fallback: sb.why,
        frames: fb,
        note: '这台机器没走 ffmpeg 抽帧。下面每条是「第几秒 → 雪碧图 URL 的第几行第几列」，按 x/y/w/h 裁一格就是那一帧。',
        video: dl.file,
        fromCache: dl.fromCache,
      }
    }
    log?.(`看片抽帧失败 ${bvid}：${sb.why}`)
    return { ...sb, video: dl.file, fromCache: dl.fromCache }
  }
  return { ...sb, video: dl.file, fromCache: dl.fromCache }
}
