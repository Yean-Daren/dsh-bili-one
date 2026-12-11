// test/sprite.mjs —— 雪碧图坐标映射的回归（node --test test/sprite.mjs）
// 覆盖施工单硬要求：秒→格映射、边界（超范围取最后一帧）、index 与 image 对不上时的降级。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeShot, frameAt, fetchShot, spriteFrames } from '../lib/sprite.mjs'

// 一份典型 videoshot data：3 张图、30 帧（每 10s 一帧）、每格 160×90。
const SHOT = normalizeShot({
  image: ['u1.jpg', 'u2.jpg', 'u3.jpg'],
  index: Array.from({ length: 30 }, (_, i) => i * 10),
  img_x_size: 160,
  img_y_size: 90,
})

test('normalizeShot: 官方形状归一化，字段齐', () => {
  assert.equal(SHOT.images.length, 3)
  assert.equal(SHOT.index.length, 30)
  assert.equal(SHOT.imgX, 160)
  assert.equal(SHOT.imgY, 90)
})

test('normalizeShot: data 为空/非对象 → null', () => {
  assert.equal(normalizeShot(null), null)
  assert.equal(normalizeShot('x'), null)
})

test('normalizeShot: image 缺失 → null（没有图就什么都算不了）', () => {
  assert.equal(normalizeShot({ index: [0, 10] }), null)
})

test('frameAt: sec 落在两帧之间取前帧（15s → 帧 1）', () => {
  const f = frameAt(SHOT, 15)
  assert.equal(f.imgUrl, 'u1.jpg') // 帧 1 在第 0 张
  assert.equal(f.x, 160)           // 第 1 列
  assert.equal(f.y, 0)
  assert.equal(f.w, 160)
  assert.equal(f.h, 90)
})

test('frameAt: sec=0 → 第 0 张第 0 格', () => {
  const f = frameAt(SHOT, 0)
  assert.equal(f.imgUrl, 'u1.jpg')
  assert.equal(f.col, 0)
  assert.equal(f.row, 0)
  assert.equal(f.x, 0)
})

test('frameAt: sec 超范围取最后一帧（9999s → 帧 29）', () => {
  const f = frameAt(SHOT, 9999)
  // perImg = ceil(30/3) = 10（每张 10 帧）→ 帧 29 落第 2 张（u3.jpg），inImg = 9
  assert.equal(f.imgUrl, 'u3.jpg')
  assert.equal(f.col, 9)          // 9 % 10
  assert.equal(f.row, 0)          // floor(9/10)
  assert.equal(f.x, 9 * 160)
  assert.equal(f.y, 0)
})

test('frameAt: 跨张（60s → 帧 6 在第 0 张，250s 超界 → 第 0 张最后帧；100 帧样本跨到第 1 张）', () => {
  const big = normalizeShot({
    image: ['a.jpg', 'b.jpg'],
    index: Array.from({ length: 105 }, (_, i) => i * 5), // 105 帧，perImg=ceil(105/2)=53
    img_x_size: 100,
    img_y_size: 50,
  })
  const f = frameAt(big, 280) // 280s → 帧 56 → 第 1 张（56>=53）
  assert.equal(f.imgUrl, 'b.jpg')
  assert.equal(f.col, (56 - 53) % 10)
  assert.equal(f.row, Math.floor((56 - 53) / 10))
})

test('frameAt: sec 为负或非数 → 第 0 帧（负数钳回表头）', () => {
  assert.equal(frameAt(SHOT, -5).col, 0)
  assert.equal(frameAt(SHOT, null), null)
  assert.equal(frameAt(SHOT, 'abc'), null)
})

test('frameAt: index 为空 → 降级第 0 张第 0 格', () => {
  const noIdx = normalizeShot({ image: ['only.jpg'], img_x_size: 100, img_y_size: 100 })
  const f = frameAt(noIdx, 123)
  assert.equal(f.imgUrl, 'only.jpg')
  assert.equal(f.col, 0)
  assert.equal(f.row, 0)
})

test('frameAt: index 与 image 对不上（105 帧 3 张）仍给出坐标，不抛', () => {
  const odd = normalizeShot({
    image: ['x.jpg', 'y.jpg', 'z.jpg'],
    index: Array.from({ length: 105 }, (_, i) => i * 3),
    img_x_size: 80,
    img_y_size: 45,
  })
  const f = frameAt(odd, 99999) // 超界 → 最后帧 104
  assert.ok(f.imgUrl === 'z.jpg') // perImg=ceil(105/3)=35 → 帧 104 落第 2 张
  assert.equal(f.col, (104 - 70) % 10)
})

test('frameAt: img 尺寸缺失 → null（画不了格）', () => {
  const noSize = normalizeShot({ image: ['a.jpg'], index: [0, 10] })
  assert.equal(frameAt(noSize, 5), null)
})

test('frameAt: shot 为 null → null 不抛', () => {
  assert.equal(frameAt(null, 10), null)
})

test('fetchShot: mock 网络成功 → 归一化结果', async () => {
  const body = { code: 0, data: { image: ['i.jpg'], index: [0, 10], img_x_size: 10, img_y_size: 10 } }
  const shot = await fetchShot('BV1XX', { fetchImpl: async () => ({ ok: true, json: async () => body }) })
  assert.equal(shot.images[0], 'i.jpg')
})

test('fetchShot: HTTP 非 200 → null 不抛', async () => {
  const shot = await fetchShot('BV1XX', { fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })
  assert.equal(shot, null)
})

test('fetchShot: 网络抛异常 → null 不抛；bvid 缺失 → null', async () => {
  assert.equal(await fetchShot('BV1XX', { fetchImpl: async () => { throw new Error('net') } }), null)
  assert.equal(await fetchShot('', {}), null)
})

test('fetchShot: URL 带上 bvid 与 index=1 参数', async () => {
  let seen = ''
  await fetchShot('BV1abc', { fetchImpl: async (url) => { seen = url; return { ok: true, json: async () => ({}) } } })
  assert.ok(seen.includes('bvid=BV1abc'))
  assert.ok(seen.includes('index=1'))
})

// ── spriteFrames：watch 抽帧失败时的官方雪碧图回落 ─────────────────────────
const shotBody = (data) => ({ ok: true, json: async () => ({ code: 0, data }) })

test('spriteFrames: 正常数据 → 取到 frames 条、秒数递增、带可裁坐标', async () => {
  const data = { image: ['u1.jpg', 'u2.jpg', 'u3.jpg'], index: Array.from({ length: 30 }, (_, i) => i * 10), img_x_size: 160, img_y_size: 90 }
  const frames = await spriteFrames('BV1XX', { frames: 8, fetchImpl: async () => shotBody(data) })
  assert.equal(frames.length, 8)
  for (let i = 1; i < frames.length; i += 1) assert.ok(frames[i].sec > frames[i - 1].sec)
  assert.ok(frames.every((f) => f.imgUrl && Number.isFinite(f.x) && f.w === 160 && f.h === 90))
})

test('spriteFrames: 时刻都落同一批格子时按「图+行列」去重，不会给重复画面', async () => {
  // 只有 3 帧（0/10/20 秒），却要 8 个取样点 → 去重后应远少于 8
  const data = { image: ['u1.jpg'], index: [0, 10, 20], img_x_size: 160, img_y_size: 90 }
  const frames = await spriteFrames('BV1XX', { frames: 8, fetchImpl: async () => shotBody(data) })
  assert.ok(frames.length <= 3, `去重失败：拿到 ${frames.length} 条`)
  const keys = new Set(frames.map((f) => `${f.imgUrl}#${f.col},${f.row}`))
  assert.equal(keys.size, frames.length, '仍有重复格')
})

test('spriteFrames: 网络失败 / 无 index / 无图 → 空数组，不抛', async () => {
  assert.deepEqual(await spriteFrames('BV1XX', { fetchImpl: async () => { throw new Error('net') } }), [])
  assert.deepEqual(await spriteFrames('BV1XX', { fetchImpl: async () => shotBody({ image: ['u.jpg'], img_x_size: 10, img_y_size: 10 }) }), [])
  assert.deepEqual(await spriteFrames('BV1XX', { fetchImpl: async () => shotBody({ index: [0, 10], img_x_size: 10, img_y_size: 10 }) }), [])
  assert.deepEqual(await spriteFrames('', {}), [])
})

test('spriteFrames: frames 参数越界被钳住（1→1 条，999→≤64）', async () => {
  const data = { image: ['u1.jpg'], index: Array.from({ length: 200 }, (_, i) => i * 5), img_x_size: 10, img_y_size: 10 }
  const one = await spriteFrames('BV1XX', { frames: 1, fetchImpl: async () => shotBody(data) })
  assert.equal(one.length, 1)
  const many = await spriteFrames('BV1XX', { frames: 999, fetchImpl: async () => shotBody(data) })
  assert.ok(many.length > 1 && many.length <= 64, `钳位失败：${many.length}`)
})

// —— 接线断言：spriteOnly 真的接进了 bili_watch，且不依赖 ffmpeg/storyboard ——
test('index.js 的 bili_watch 有 spriteOnly 分支，且该分支在 findStoryboard 之前', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(/import \{ spriteFrames \} from '\.\/lib\/sprite\.mjs'/.test(src), '没 import spriteFrames')
  assert.ok(/spriteOnly: \{ type: 'boolean'/.test(src), 'spriteOnly 没进参数表')
  const iBranch = src.indexOf('if (args.spriteOnly === true)')
  const iSb = src.indexOf('const sb = findStoryboard()')
  assert.ok(iBranch > 0, '没有 spriteOnly 分支')
  assert.ok(iSb > 0 && iBranch < iSb, 'spriteOnly 分支必须在 findStoryboard 之前，否则没装 storyboard 的机器还是用不了')
})

test('协议相对 URL（//bimp...）被补成 https:', () => {
  const shot = normalizeShot({ image: ['//bimp.hdslb.com/a.jpg'], index: [0], img_x_size: 480, img_y_size: 270 })
  assert.equal(shot.images[0], 'https://bimp.hdslb.com/a.jpg')
  const at = frameAt(shot, 0)
  assert.match(at.imgUrl, /^https:\/\//)
  // 已经是完整 URL 的原样保留
  const s2 = normalizeShot({ image: ['https://x/y.jpg'], index: [0], img_x_size: 1, img_y_size: 1 })
  assert.equal(s2.images[0], 'https://x/y.jpg')
})
