/**
 * lib/scdet.mjs 的单测。
 * 纯函数为主；最后几项做接线断言 —— 光有模块不接进 watch 等于白写，
 * 这类「模块写了、路径没走」的漏接在本项目出现过不止一次。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pickEvenly, pickCuts, parseSceneCuts, resolveFfmpeg, hsvSceneCuts } from '../lib/scdet.mjs'
import { rgbToHsv, hsvGridHistogram, hsvFrameDistance } from '../lib/vendor/watch/scene-hsv.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

test('pickEvenly：取每等份中点，不取端点', () => {
  // 100 秒切 4 份 → 每份 25 秒，中点 12.5 / 37.5 / 62.5 / 87.5
  assert.deepEqual(pickEvenly(100, 4), [12.5, 37.5, 62.5, 87.5])
})

test('pickEvenly：首点不是 0（0 秒常是黑场）', () => {
  const out = pickEvenly(60, 3)
  assert.notEqual(out[0], 0)
  assert.ok(out[0] > 0)
})

test('pickEvenly：末点不贴片尾', () => {
  const out = pickEvenly(60, 3)
  assert.ok(out[out.length - 1] < 60)
})

test('pickEvenly：duration 非法返回空数组', () => {
  for (const bad of [0, -1, NaN, null, undefined, 'abc']) {
    assert.deepEqual(pickEvenly(bad, 4), [])
  }
})

test('pickEvenly：count 非法返回空数组', () => {
  for (const bad of [0, -3, NaN, null]) {
    assert.deepEqual(pickEvenly(100, bad), [])
  }
})

test('pickEvenly：小数位数不超过两位', () => {
  for (const t of pickEvenly(97.3, 7)) {
    const dec = String(t).split('.')[1]
    assert.ok((dec ? dec.length : 0) <= 2, `小数位过多：${t}`)
  }
})

test('pickCuts：切点比要的少时全取，并加 lead 偏移', () => {
  const out = pickCuts([10, 30], 8, { duration: 100 })
  assert.deepEqual(out, [10.04, 30.04])
})

test('pickCuts：切点比要的多时按索引均匀抽样', () => {
  const cuts = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
  const out = pickCuts(cuts, 4, { duration: 100 })
  // step = 10/4 = 2.5 → 索引 0, 2, 5, 7
  assert.deepEqual(out, [0.04, 20.04, 50.04, 70.04])
})

test('pickCuts：按索引而不是按时间抽样（长镜头密集处不重复取）', () => {
  // 前半段 9 个点挤在 0-10 秒，后半段 9 个点撒在 10-100 秒
  const cuts = [...Array(9)].map((_, i) => i).concat([...Array(9)].map((_, i) => 10 + i * 10))
  const out = pickCuts(cuts, 2, { duration: 100 })
  // 按索引：取 index 0 和 index 9 → 0 和 10（不是按时间取 0 和 95）
  assert.deepEqual(out, [0.04, 10.04])
})

test('pickCuts：超过时长的切点被滤掉', () => {
  assert.deepEqual(pickCuts([10, 200], 5, { duration: 100 }), [10.04])
})

test('pickCuts：空输入 / want 非法返回空数组', () => {
  assert.deepEqual(pickCuts([], 4, { duration: 100 }), [])
  assert.deepEqual(pickCuts(null, 4, { duration: 100 }), [])
  assert.deepEqual(pickCuts([1, 2], 0, { duration: 100 }), [])
})

test('pickCuts：lead 可调，0 时不加偏移', () => {
  assert.deepEqual(pickCuts([5], 1, { duration: 10, lead: 0 }), [5])
})

test('parseSceneCuts：从 showinfo 文本里抠 pts_time', () => {
  const log = [
    '[Parsed_showinfo_2 @ 0000a] n:   0 pts:      0 pts_time:0   duration:512',
    '[Parsed_showinfo_2 @ 0000a] n:   1 pts:  15360 pts_time:1.5 duration:512',
    '[Parsed_showinfo_2 @ 0000a] n:   2 pts:  30720 pts_time:3 duration:512',
  ].join('\n')
  // 0 秒那一刀是开场黑场结束，被 skipBefore（默认 0.5s）滤掉
  assert.deepEqual(parseSceneCuts(log, { duration: 10 }), [1.5, 3])
  assert.deepEqual(parseSceneCuts(log, { duration: 10, skipBefore: 0 }), [0, 1.5, 3])
})

test('parseSceneCuts：skipBefore 滤掉开场台标切换，避免 0.04 秒的退化格', () => {
    const log = ['pts_time:0.04 x', 'pts_time:2.5 x', ''].join(String.fromCharCode(10))
  assert.deepEqual(parseSceneCuts(log, { duration: 10 }), [2.5])
  assert.deepEqual(parseSceneCuts(log, { duration: 10, skipBefore: 0.01 }), [0.04, 2.5])
})

test('parseSceneCuts：minGap 去掉过密的抖点', () => {
  const log = 'pts_time:1.0 x\npts_time:1.1 x\npts_time:1.2 x\npts_time:5.0 x\n'
  assert.deepEqual(parseSceneCuts(log, { duration: 10, minGap: 1 }), [1, 5])
})

test('parseSceneCuts：负值与超时长被滤掉', () => {
  const log = 'pts_time:-2 x\npts_time:3 x\npts_time:999 x\n'
  assert.deepEqual(parseSceneCuts(log, { duration: 10 }), [3])
})

test('parseSceneCuts：空文本 / 非字符串返回空数组', () => {
  assert.deepEqual(parseSceneCuts('', { duration: 10 }), [])
  assert.deepEqual(parseSceneCuts(null, { duration: 10 }), [])
})

test('parseSceneCuts：返回结果升序', () => {
  const log = 'pts_time:7 x\npts_time:2 x\npts_time:4 x\n'
  assert.deepEqual(parseSceneCuts(log, { duration: 10, minGap: 0 }), [2, 4, 7])
})

test('resolveFfmpeg：假候选不会原样返回，没货时给 null 或真实存在的路径', () => {
  // 2026-12-12 起 resolveFfmpeg 自带自动探测（包内 tools → $DSH_HOME/tools → PATH），
  // 所以本机有 ffmpeg 时不该再是 null —— 但绝不能把 '/nope/ffmpeg' 这种假路径当结果。
  for (const got of [resolveFfmpeg(['/nope/ffmpeg', '', null]), resolveFfmpeg()]) {
    assert.ok(got === null || existsSync(got), `返回了一个不存在的路径: ${got}`)
  }
})

test('接线：lib/watch.mjs 真的引了 scdet 并在缺分镜包时兜底', () => {
  const src = readFileSync(join(ROOT, 'lib', 'watch.mjs'), 'utf8')
  assert.match(src, /from '\.\/scdet\.mjs'/, '没 import scdet.mjs')
  assert.match(src, /function scdetFallback/, '没有 scdetFallback')
  assert.match(src, /const fb = await scdetFallback\(/, '找不到分镜包时没调兜底')
  // 兜底必须在「返回失败」之前 —— 否则等于没接
  const iCall = src.indexOf('const fb = await scdetFallback(')
  const iFail = src.indexOf("why: '没找到 dsh-video-storyboard")
  assert.ok(iCall > 0 && iFail > iCall, '兜底调用在失败返回之后，等于没接')
})

test('接线：scdetFallback 先摸 ffmpeg，宁可返回 no-ffmpeg 也不编结果', () => {
  const src = readFileSync(join(ROOT, 'lib', 'watch.mjs'), 'utf8')
  const i = src.indexOf('async function scdetFallback')
  const body = src.slice(i, i + 900)
  assert.match(body, /findFfmpegDir\(\)/, '没找 ffmpeg 目录')
  assert.match(body, /why: 'no-ffmpeg'/, '没 ffmpeg 时没明确报 no-ffmpeg')
  assert.match(body, /probeDuration\(/, '没探时长')
})

test('逃生阀：DSH_NO_STORYBOARD=1 时 findStoryboard 当没装，好走 scdet 链', async () => {
  const { findStoryboard } = await import('../lib/watch.mjs')
  const old = process.env.DSH_NO_STORYBOARD
  process.env.DSH_NO_STORYBOARD = '1'
  try {
    assert.equal(findStoryboard(), null, '钩子没生效，兜底链在这台机器上永远测不到')
  } finally {
    if (old === undefined) delete process.env.DSH_NO_STORYBOARD
    else process.env.DSH_NO_STORYBOARD = old
  }
  // 钩子必须在扫描 profile 之前就短路，否则装了的机器上照样返回包
  const src = readFileSync(join(ROOT, 'lib', 'watch.mjs'), 'utf8')
  const iHook = src.indexOf("DSH_NO_STORYBOARD === '1'")
  const iScan = src.indexOf("join(DSH_HOME, 'profiles')")
  assert.ok(iHook > 0 && iScan > iHook, '短路在扫描之后，等于没接')
})

test('W1 HSV：rgbToHsv 纯红=0/1/1，白=0/0/1，灰 S=0', () => {
  assert.deepEqual(rgbToHsv(255, 0, 0), [0, 1, 1])
  assert.deepEqual(rgbToHsv(255, 255, 255), [0, 0, 1])
  const [h, s, v] = rgbToHsv(128, 128, 128)
  assert.equal(s, 0); assert.ok(v > 0.49 && v < 0.51)
})

test('W1 HSV：同亮度换色（纯红→纯绿）每格距离 1/3，能被阈 0.15 抓住', () => {
  const W = 8, H = 8
  const red = Buffer.alloc(W * H * 3); const green = Buffer.alloc(W * H * 3)
  for (let i = 0; i < W * H; i++) { red[i*3] = 255; green[i*3+1] = 255 }
  const a = hsvGridHistogram(red, W, H, 4, 8), b = hsvGridHistogram(green, W, H, 4, 8)
  const d = hsvFrameDistance(a, b, 0.15, 4, 8)
  assert.equal(d.cells, 16)
  assert.equal(d.changed, 16)
  assert.ok(Math.abs(d.mean - 1/3) < 1e-6, `mean=${d.mean}`)
})

test('W1 接线：scdet.mjs 走了 scene-hsv 且 watch.mjs 在 scdet 无切点时回落 hsv', () => {
  const sc = readFileSync(join(ROOT, 'lib', 'scdet.mjs'), 'utf8')
  const w = readFileSync(join(ROOT, 'lib', 'watch.mjs'), 'utf8')
  assert.match(sc, /hsvSceneTimes?/, 'scdet 没引 scene-hsv')
  assert.match(sc, /export function hsvSceneCuts/, '没导出 hsvSceneCuts')
  assert.match(sc, /runExecFileSync/, '没走统一执行器')
  assert.match(w, /hsvSceneCuts\(file/, 'watch 没调 hsvSceneCuts')
  const iS = w.indexOf('await sceneCuts(file')
  const iH = w.indexOf('hsvSceneCuts(file')
  assert.ok(iS > 0 && iH > iS, 'hsv 应在 scdet 之后')
  assert.match(w, /route = 'hsv'/, '没记 route=hsv')
})

test('W1：hsvSceneCuts 无 ffmpeg 时 ok=false 不抛', () => {
  const r = hsvSceneCuts('no-such-file.mp4', { ffmpeg: 'no-such-ffmpeg-binary' })
  assert.equal(r.ok, false)
})
