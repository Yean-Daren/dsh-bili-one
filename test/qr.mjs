import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeQr, qrSvg, qrDataUrl, qrPng, qrPngDataUrl } from '../lib/qr.mjs'
import { qrDataUrl as loginQrDataUrl, renderQrPng } from '../lib/login.mjs'

const finderRow0 = (m, x0, y0) => {
  // 外圈 7 格全暗
  for (let i = 0; i < 7; i++) assert.equal(m[y0][x0 + i], 1, `finder top row ${x0},${y0}+${i}`)
  for (let i = 0; i < 7; i++) assert.equal(m[y0 + 6][x0 + i], 1, `finder bottom row`)
  for (let i = 0; i < 7; i++) assert.equal(m[y0 + i][x0], 1, `finder left col`)
  for (let i = 0; i < 7; i++) assert.equal(m[y0 + i][x0 + 6], 1, `finder right col`)
  // 内圈 3x3 全暗
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) assert.equal(m[y0 + y][x0 + x], 1, `finder inner ${x},${y}`)
  // 中间一圈亮
  assert.equal(m[y0 + 1][x0 + 1], 0)
  assert.equal(m[y0 + 5][x0 + 5], 0)
}

test('短串自动选版本 1（21×21）', () => {
  const r = encodeQr('hello')
  assert.equal(r.version, 1)
  assert.equal(r.size, 21)
  assert.equal(r.modules.length, 21)
  assert.equal(r.modules[0].length, 21)
})

test('三个角的定位图案（finder）形状正确', () => {
  const { modules: m, size } = encodeQr('hello', { ecl: 'M' })
  finderRow0(m, 0, 0)
  finderRow0(m, size - 7, 0)
  finderRow0(m, 0, size - 7)
})

test('版本 2 的校正图案（alignment）落在中心 (18,18) —— 不能画到 (6,6)', () => {
  // 'a'*20 在 M 档放不进 v1（14 字节），应进 v2（26 字节）
  const r = encodeQr('a'.repeat(20), { ecl: 'M' })
  assert.equal(r.version, 2)
  assert.equal(r.size, 25)
  const m = r.modules
  assert.equal(m[18][18], 1, '中心暗')
  assert.equal(m[17][17], 0, '内环亮')
  assert.equal(m[16][16], 1, '外环暗')
  assert.equal(m[16][16], 1, '外环角暗')
  assert.equal(m[20][20], 1, '外环角暗')
  assert.equal(m[18][17], 0, '内环亮')
})

test('四个纠错级别都返回相同尺寸的二维码（短串 v1）', () => {
  const sizes = ['L', 'M', 'Q', 'H'].map((ecl) => encodeQr('hi', { ecl }).size)
  assert.deepEqual(sizes, [21, 21, 21, 21])
})

test('内容越长版本越高', () => {
  const small = encodeQr('a'.repeat(30), { ecl: 'M' })
  const big = encodeQr('a'.repeat(150), { ecl: 'M' })
  assert.ok(big.version > small.version)
  assert.equal(big.size, 17 + 4 * big.version)
})

test('显式版本放不下时抛 RangeError', () => {
  assert.throws(() => encodeQr('a'.repeat(200), { ecl: 'M', version: 1 }), RangeError)
  assert.throws(() => encodeQr('x', { version: 0 }), RangeError)
  assert.throws(() => encodeQr('x', { version: 99 }), RangeError)
})

test('非法纠错级别抛 RangeError', () => {
  assert.throws(() => encodeQr('x', { ecl: 'Z' }), RangeError)
})

test('超长内容抛错（超过版本上限）', () => {
  assert.throws(() => encodeQr('x'.repeat(5000), { ecl: 'M' }), RangeError)
})

test('中文文本按 UTF-8 编码（"中文测试" 12 字节 → v1）', () => {
  const r = encodeQr('中文测试', { ecl: 'M' })
  assert.equal(r.version, 1)
  assert.equal(r.size, 21)
})

test('qrSvg 带 margin，viewBox 尺寸 = size + 2*margin', () => {
  const svg = qrSvg('hello', { margin: 2 })
  assert.match(svg, /<svg[^>]*viewBox="0 0 25 25"/)
  assert.match(svg, /<path /)
  const svg0 = qrSvg('hello', { margin: 0 })
  assert.match(svg0, /viewBox="0 0 21 21"/)
})

test('qrDataUrl 返回 svg data URL', () => {
  const u = qrDataUrl('hello')
  assert.ok(u.startsWith('data:image/svg+xml;base64,'))
})

test('qrPng 输出合法 PNG（签名 + IHDR 尺寸）', () => {
  const png = qrPng('hello', { width: 240, margin: 2 })
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  const w = png.readUInt32BE(16)
  const h = png.readUInt32BE(20)
  assert.equal(w, h)
  assert.equal(w % 25, 0)
  assert.ok(w >= 200 && w <= 250)
  // 结尾 IEND 块
  assert.equal(png.subarray(png.length - 8, png.length - 4).toString('ascii'), 'IEND')
})

test('qrPngDataUrl 返回 png data URL', () => {
  const u = qrPngDataUrl('hello')
  assert.ok(u.startsWith('data:image/png;base64,'))
})

test('qr.mjs 零第三方依赖：只 import node: 内置', () => {
  const src = readFileSync('lib/qr.mjs', 'utf8')
  const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1])
  for (const spec of imports) assert.ok(spec.startsWith('node:'), `第三方依赖：${spec}`)
})

test('login.mjs 接线：qrDataUrl / renderQrPng 走本地 lib/qr.mjs，不再依赖 npm qrcode', () => {
  const src = readFileSync('lib/login.mjs', 'utf8')
  assert.match(src, /from '\.\/qr\.mjs'/)
  assert.ok(!/loadQRCode/.test(src))
  assert.ok(!/from ['"]qrcode['"]/.test(src))
  assert.ok(!/QRCode\.toFile/.test(src))
})

test('login.qrDataUrl 与 renderQrPng 真实产出 PNG', async () => {
  const u = await loginQrDataUrl('https://passport.bilibili.com/h5-app/passport/login/scan')
  assert.ok(u.startsWith('data:image/png;base64,'))
  const dir = mkdtempSync(join(tmpdir(), 'bili-qr-'))
  try {
    const p = join(dir, 'q.png')
    const out = await renderQrPng(p, 'https://example.com/x')
    assert.equal(out, p)
    assert.ok(existsSync(p))
    const buf = readFileSync(p)
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.ok(buf.length > 500)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
