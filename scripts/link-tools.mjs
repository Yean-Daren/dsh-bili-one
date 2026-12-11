/**
 * 把外部的 ffmpeg / ffprobe / yt-dlp 收进本包 tools/ 下。
 *
 * 为什么是硬链接：三件加起来 350MB 上下，硬链接不占第二份空间，又让包里真的"有"
 * 这三个文件（拷到别的机器上照样能用，因为那时它就是真文件）。跨卷 / 硬链接失败时
 * 自动退回真拷贝。
 *
 * 这三个二进制不进 git（GitHub 单文件 100MB 上限），只随 npm 包分发。
 * 所以从 git clone 下来的人要跑一次这个脚本，或者自备 ffmpeg。
 *
 *   node scripts/link-tools.mjs
 *   FFMPEG_SRC_DIR=/path/to/ffmpeg/bin node scripts/link-tools.mjs
 *   node scripts/link-tools.mjs --ytdlp /path/to/yt-dlp.exe
 *
 * 查找顺序：命令行参数 → 环境变量 → ~/.dsh/tools/ffmpeg/bin → PATH
 */
import { existsSync, mkdirSync, linkSync, copyFileSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const WIN = process.platform === 'win32'
const EXE = WIN ? '.exe' : ''

/** 命令行 --flag value 取值 */
function argOf(flag) {
  const i = process.argv.indexOf(flag)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : null
}

/** 在几个候选目录里找一个可执行文件 */
function findIn(dirs, name) {
  for (const d of dirs) {
    if (!d) continue
    const p = join(d, name + EXE)
    if (existsSync(p)) return p
  }
  return null
}

/** 交给 PATH：where/which 找不到就返回 null */
function findOnPath(name) {
  try {
    const out = execFileSync(WIN ? 'where' : 'which', [name + EXE], { encoding: 'utf8' })
    const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0]
    return first && existsSync(first) ? first : null
  } catch {
    return null
  }
}

// 探测范围刻意收窄：只认 DSH 自己那份。给 PATH 上随便一个 ffmpeg 会抓到版本不配套的组合
// （ffmpeg 6.0 + ffprobe 4.0.2 这种），宁可让它报缺、由人显式指定。
const ffDirs = [
  argOf('--ffmpeg-dir'),
  process.env.FFMPEG_SRC_DIR,
  join(homedir(), '.dsh', 'tools', 'ffmpeg', 'bin'),
]
const ytDirs = [
  process.env.YTDLP_SRC ? dirname(process.env.YTDLP_SRC) : null,
  join(homedir(), '.dsh', 'tools', 'yt-dlp'),
  join(homedir(), '.dsh', 'bin'),
]

const WANT = [
  // [源, 目标]
  [findIn(ffDirs, 'ffmpeg'), join(PKG, 'tools/ffmpeg/bin/ffmpeg' + EXE)],
  [findIn(ffDirs, 'ffprobe'), join(PKG, 'tools/ffmpeg/bin/ffprobe' + EXE)],
  [argOf('--ytdlp') || (process.env.YTDLP_SRC && existsSync(process.env.YTDLP_SRC) ? process.env.YTDLP_SRC : null) || findIn(ytDirs, 'yt-dlp'), join(PKG, 'tools/yt-dlp/yt-dlp' + EXE)],
]

let ok = 0
let miss = 0

for (const [from, to] of WANT) {
  if (!from) {
    console.log(`skip  ${to}（没找到来源，可用 --ffmpeg-dir / --ytdlp 指定）`)
    continue
  }
  if (!existsSync(from)) {
    console.log(`skip  ${from}（没有这个文件）`)
    continue
  }
  mkdirSync(dirname(to), { recursive: true })
  // 目标已存在就绝不动它。此前的逻辑是"大小不同就覆盖"，结果一次误跑把包内
  // 配套的 ffmpeg/ffprobe 换成了别处的旧版本（ffprobe 4.0.2）。要替换请显式 --force。
  const toSize = existsSync(to) ? statSync(to).size : 0
  if (toSize > 0 && !argOf('--force')) {
    console.log(`已有  ${to}（${toSize} 字节，未覆盖；要换用 --force）`)
    ok++
    continue
  }
  try {
    linkSync(from, to)
    console.log(`硬链  ${to}  ←  ${from}`)
  } catch (e) {
    copyFileSync(from, to)
    console.log(`拷贝  ${to}  ←  ${from}（硬链接不行：${e.code}）`)
  }
  ok++
}

const need = WANT.map(([, to]) => to)
console.log('')
for (const p of need) {
  if (existsSync(p)) console.log(`✅ ${p}  ${statSync(p).size} 字节`)
  else {
    console.log(`❌ 缺 ${p}`)
    miss++
  }
}
console.log('')
console.log(miss ? `还差 ${miss} 个 —— 指定来源再跑一次，或手动放进去` : `包内工具齐了（本包自包含，换机器也能直接用）`)
process.exit(miss ? 1 : 0)
