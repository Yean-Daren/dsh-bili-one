// 直接跑 lib/watch.mjs 的参数化链路：BV → 下载 → 抽帧 → 返回图路径
// 不经过 DSH，用真 yt-dlp / 真 ffmpeg / 真 storyboard
import { watch, findYtDlp, findStoryboard } from '../lib/watch.mjs'

const bvid = process.argv[2] || 'BV14anA66Eb9'
const dir = './test/.tmp/media'

console.log('yt-dlp :', findYtDlp()?.path || '(没找到)')
console.log('story  :', findStoryboard() || '(没找到)')

const t0 = Date.now()
const r = await watch(bvid, {
  dir,
  frames: Number(process.argv[3]) || 8,
  strategy: 'compact',
  detail: 'low',
  log: (m) => console.log('  [log]', m),
})
console.log(JSON.stringify(r, null, 2))
console.log('耗时', ((Date.now() - t0) / 1000).toFixed(1) + 's')
process.exit(r.ok ? 0 : 1)
