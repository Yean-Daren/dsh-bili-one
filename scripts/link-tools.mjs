/**
 * 把外部 ffmpeg / ffprobe / yt-dlp 收进本包 tools/ 下。
 *
 * 为什么是硬链接：三件加起来 355MB，而源和目标都在 D 盘 —— 硬链接不占第二份空间，
 * 又让包里真的"有"这三个文件（拷到别的机器上照样能用，因为那时它就是真文件）。
 * 跨卷 / 硬链接失败时自动退回真拷贝。
 *
 *   node scripts/link-tools.mjs
 */
import { existsSync, mkdirSync, linkSync, copyFileSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')

const WANT = [
  // [源, 目标, 说明]
  ['D:/yt-dlp-ffmpeg/world-execute-me-dsh-pv-main/ffmpeg/bin/ffmpeg.exe', join(PKG, 'tools/ffmpeg/bin/ffmpeg.exe')],
  ['D:/yt-dlp-ffmpeg/world-execute-me-dsh-pv-main/ffmpeg/bin/ffprobe.exe', join(PKG, 'tools/ffmpeg/bin/ffprobe.exe')],
  ['D:/yt-dlp-ffmpeg/yt-dlp.exe', join(PKG, 'tools/yt-dlp/yt-dlp.exe')],
  // 已经拷到 ~/.dsh 的那份当第二来源（源目录哪天被清掉也不至于断供）
  ['C:/Users/72357/.dsh/tools/ffmpeg/bin/ffmpeg.exe', join(PKG, 'tools/ffmpeg/bin/ffmpeg.exe')],
  ['C:/Users/72357/.dsh/tools/ffmpeg/bin/ffprobe.exe', join(PKG, 'tools/ffmpeg/bin/ffprobe.exe')],
  ['C:/Users/72357/.dsh/bin/yt-dlp.exe', join(PKG, 'tools/yt-dlp/yt-dlp.exe')],
]

const done = new Set()
let ok = 0
let miss = 0

for (const [from, to] of WANT) {
  if (done.has(to)) continue // 前一来源已经铺好了
  if (!existsSync(from)) {
    console.log(`skip  ${from}（没有这个文件）`)
    continue
  }
  mkdirSync(dirname(to), { recursive: true })
  if (existsSync(to)) {
    const a = statSync(to).size
    const b = statSync(from).size
    if (a === b) {
      console.log(`已有  ${to}（${a} 字节）`)
      done.add(to)
      ok++
      continue
    }
  }
  try {
    linkSync(from, to)
    console.log(`硬链  ${to}  ←  ${from}`)
  } catch (e) {
    copyFileSync(from, to)
    console.log(`拷贝  ${to}  ←  ${from}（硬链接不行：${e.code}）`)
  }
  done.add(to)
  ok++
}

const need = [
  join(PKG, 'tools/ffmpeg/bin/ffmpeg.exe'),
  join(PKG, 'tools/ffmpeg/bin/ffprobe.exe'),
  join(PKG, 'tools/yt-dlp/yt-dlp.exe'),
]
console.log('')
for (const p of need) {
  if (existsSync(p)) {
    console.log(`✅ ${p}  ${statSync(p).size} 字节`)
  } else {
    console.log(`❌ 缺 ${p}`)
    miss++
  }
}
console.log('')
console.log(miss ? `还差 ${miss} 个 —— 手动放进去再跑一次` : `包内工具齐了（本包自包含，换机器也能直接用）`)
process.exit(miss ? 1 : 0)
