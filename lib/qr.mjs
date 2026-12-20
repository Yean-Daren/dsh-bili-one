import { deflateSync } from 'node:zlib'
// lib/qr.mjs —— 零依赖纯 JS 二维码编码器（矩阵 :278）
// 字节模式（UTF-8）+ 版本 1..10 自动挑 + 纠错 L/M/Q/H + 8 种 mask 自动按罚分挑；
// 输出位矩阵（modules: (0|1)[][]，无静区）/ SVG / data URL。不引任何 npm 包。
// 算法照 QR 规范（ISO/IEC 18004）：RS 纠错走 GF(256) 0x11D，格式位 0x537 / 掩码 0x5412，版本位 0x1F25。

export const QR_MAX_VERSION = 10

// 下标 [ecl][version-1]
const ECC_PER_BLOCK = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
}
const NUM_BLOCKS = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8],
}
const FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 }

const PENALTY_N1 = 3
const PENALTY_N2 = 3
const PENALTY_N3 = 40
const PENALTY_N4 = 10

function rawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2
    result -= (25 * numAlign - 10) * numAlign - 55
    if (ver >= 7) result -= 36
  }
  return result
}

function dataCodewords(ver, ecl) {
  return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver - 1] * NUM_BLOCKS[ecl][ver - 1]
}

function alignPositions(ver) {
  if (ver === 1) return []
  const size = ver * 4 + 17
  const numAlign = Math.floor(ver / 7) + 2
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2
  const result = new Array(numAlign)
  result[0] = 6
  for (let i = numAlign - 1, pos = size - 7; i >= 1; i--, pos -= step) result[i] = pos
  return result
}

// ---------- GF(256) Reed-Solomon ----------
function gfMul(x, y) {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

function rsDivisor(degree) {
  const result = new Array(degree).fill(0)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root)
      if (j + 1 < degree) result[j] ^= result[j + 1]
    }
    root = gfMul(root, 0x02)
  }
  return result
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0)
  for (const b of data) {
    const factor = b ^ result.shift()
    result.push(0)
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMul(divisor[i], factor)
  }
  return result
}

function addEccAndInterleave(data, ver, ecl) {
  const numBlocks = NUM_BLOCKS[ecl][ver - 1]
  const blockEccLen = ECC_PER_BLOCK[ecl][ver - 1]
  const rawCodewords = Math.floor(rawDataModules(ver) / 8)
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks)
  const shortBlockLen = Math.floor(rawCodewords / numBlocks)
  const blocks = []
  const rsDiv = rsDivisor(blockEccLen)
  let k = 0
  for (let i = 0; i < numBlocks; i++) {
    const take = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1)
    const dat = data.slice(k, k + take)
    k += dat.length
    const ecc = rsRemainder(dat, rsDiv)
    const block = dat.concat(new Array(Math.max(0, shortBlockLen - blockEccLen - dat.length)).fill(0))
    if (i < numShortBlocks) block.push(0)
    blocks.push(block.concat(ecc))
  }
  const result = []
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(blocks[j][i])
    }
  }
  return result
}

// ---------- 数据段（字节模式 0100） ----------
function encodeDataCodewords(bytes, ver, ecl) {
  const bits = []
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1) }
  pushBits(0b0100, 4)
  pushBits(bytes.length, ver <= 9 ? 8 : 16)
  for (const b of bytes) pushBits(b, 8)
  const capacity = dataCodewords(ver, ecl) * 8
  // 终止符（最多 4 个 0）
  const term = Math.min(4, capacity - bits.length)
  for (let i = 0; i < term; i++) bits.push(0)
  // 补齐到字节
  while (bits.length % 8 !== 0) bits.push(0)
  const out = []
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    out.push(b)
  }
  const pads = [0xec, 0x11]
  let pi = 0
  while (out.length < dataCodewords(ver, ecl)) out.push(pads[pi++ % 2])
  return out
}

function pickVersion(byteLen, ecl) {
  for (let ver = 1; ver <= QR_MAX_VERSION; ver++) {
    const ccBits = ver <= 9 ? 8 : 16
    if (ver <= 9 && byteLen > 255) continue
    if (4 + ccBits + byteLen * 8 <= dataCodewords(ver, ecl) * 8) return ver
  }
  throw new RangeError(`二维码内容太长（${byteLen} 字节，纠错 ${ecl}），本编码器支持到版本 ${QR_MAX_VERSION}`)
}

// ---------- 矩阵 ----------
function buildMatrix(ver, ecl, allCodewords, mask) {
  const size = ver * 4 + 17
  const modules = Array.from({ length: size }, () => new Array(size).fill(0))
  const isFn = Array.from({ length: size }, () => new Array(size).fill(false))
  const setFn = (x, y, dark) => { modules[y][x] = dark ? 1 : 0; isFn[y][x] = true }

  // 寻像图形 + 分隔符
  const drawFinder = (x, y) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || xx >= size || yy < 0 || yy >= size) continue
        const dist = Math.max(Math.abs(dx), Math.abs(dy))
        setFn(xx, yy, dist !== 2 && dist !== 4)
      }
    }
  }
  drawFinder(3, 3)
  drawFinder(size - 4, 3)
  drawFinder(3, size - 4)

  // 定时图形
  for (let i = 0; i < size; i++) {
    if (!isFn[6][i]) setFn(i, 6, i % 2 === 0 ? 1 : 0)
    if (!isFn[i][6]) setFn(6, i, i % 2 === 0 ? 1 : 0)
  }

  // 校正图形
  const ap = alignPositions(ver)
  for (let i = 0; i < ap.length; i++) {
    for (let j = 0; j < ap.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) continue
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy))
          setFn(ap[i] + dx, ap[j] + dy, dist !== 1)
        }
      }
    }
  }

  // 格式信息（先占位 mask=0，最后再填真正的 mask）
  const drawFormat = (m) => {
    const data = (FORMAT_BITS[ecl] << 3) | m
    let rem = data
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    const bits = ((data << 10) | rem) ^ 0x5412
    const bit = (i) => (bits >>> i) & 1
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(i))
    setFn(8, 7, bit(6))
    setFn(8, 8, bit(7))
    setFn(7, 8, bit(8))
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i))
    setFn(8, size - 8, 1)
  }
  drawFormat(0)

  // 版本信息（v>=7）
  if (ver >= 7) {
    let rem = ver
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const bits = (ver << 12) | rem
    for (let i = 0; i < 18; i++) {
      const b = (bits >>> i) & 1
      const a = size - 11 + (i % 3)
      const c = Math.floor(i / 3)
      setFn(a, c, b)
      setFn(c, a, b)
    }
  }

  // 数据位按蛇形排布
  let i = 0
  const totalBits = allCodewords.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const upward = ((right + 1) & 2) === 0
        const y = upward ? size - 1 - vert : vert
        if (!isFn[y][x] && i < totalBits) {
          modules[y][x] = (allCodewords[i >>> 3] >>> (7 - (i & 7))) & 1
          i++
        }
      }
    }
  }

  // 应用 mask
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFn[y][x]) continue
      let inv = false
      switch (mask) {
        case 0: inv = (x + y) % 2 === 0; break
        case 1: inv = y % 2 === 0; break
        case 2: inv = x % 3 === 0; break
        case 3: inv = (x + y) % 3 === 0; break
        case 4: inv = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; break
        case 5: inv = ((x * y) % 2) + ((x * y) % 3) === 0; break
        case 6: inv = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break
        case 7: inv = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break
      }
      if (inv) modules[y][x] ^= 1
    }
  }

  drawFormat(mask)
  return { size, modules, isFn }
}

// 罚分（四规则）：对齐 npm qrcode 的取值法，选出的 mask 才能与它一致
function penalty(mods) {
  const size = mods.length
  let points = 0
  for (let y = 0; y < size; y++) {
    let runColor = null, runLen = 0
    for (let x = 0; x < size; x++) {
      const v = mods[y][x]
      if (v === runColor) runLen++
      else { if (runLen >= 5) points += PENALTY_N1 + (runLen - 5); runColor = v; runLen = 1 }
    }
    if (runLen >= 5) points += PENALTY_N1 + (runLen - 5)
  }
  for (let x = 0; x < size; x++) {
    let runColor = null, runLen = 0
    for (let y = 0; y < size; y++) {
      const v = mods[y][x]
      if (v === runColor) runLen++
      else { if (runLen >= 5) points += PENALTY_N1 + (runLen - 5); runColor = v; runLen = 1 }
    }
    if (runLen >= 5) points += PENALTY_N1 + (runLen - 5)
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const s = mods[y][x] + mods[y][x + 1] + mods[y + 1][x] + mods[y + 1][x + 1]
      if (s === 4 || s === 0) points += PENALTY_N2
    }
  }
  const pat1 = 0x5d0, pat2 = 0x05d
  for (let y = 0; y < size; y++) {
    let rowBits = 0, colBits = 0
    for (let x = 0; x < size; x++) {
      rowBits = ((rowBits << 1) & 0x7ff) | mods[y][x]
      if (x >= 10 && (rowBits === pat1 || rowBits === pat2)) points += PENALTY_N3
      colBits = ((colBits << 1) & 0x7ff) | mods[x][y]
      if (x >= 10 && (colBits === pat1 || colBits === pat2)) points += PENALTY_N3
    }
  }
  let dark = 0
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark += mods[y][x]
  const k = Math.abs(Math.ceil((dark * 100 / (size * size)) / 5) - 10)
  points += k * PENALTY_N4
  return points
}

const ECL_LEVELS = { L: 0, M: 1, Q: 2, H: 3 }

export function encodeQr(text, opts = {}) {
  const ecl = opts.ecl ?? (typeof opts.errorCorrectionLevel === 'string' ? opts.errorCorrectionLevel : 'M')
  if (!ECL_LEVELS.hasOwnProperty(ecl)) throw new RangeError(`不支持的纠错级别：${ecl}（L/M/Q/H）`)
  const bytes = Buffer.from(String(text ?? ''), 'utf8')
  let ver = opts.version
  if (ver == null) ver = pickVersion(bytes.length, ecl)
  else if (!Number.isInteger(ver) || ver < 1 || ver > QR_MAX_VERSION) throw new RangeError(`二维码版本越界：${ver}（1..${QR_MAX_VERSION}）`)
  else {
    const ccBits = ver <= 9 ? 8 : 16
    if ((ver <= 9 && bytes.length > 255) || 4 + ccBits + bytes.length * 8 > dataCodewords(ver, ecl) * 8) {
      throw new RangeError(`二维码内容太长（${bytes.length} 字节，纠错 ${ecl}），放不进版本 ${ver}`)
    }
  }
  const data = encodeDataCodewords(bytes, ver, ecl)
  const codewords = addEccAndInterleave(data, ver, ecl)
  let best = null
  for (let mask = 0; mask < 8; mask++) {
    const m = buildMatrix(ver, ecl, codewords, mask)
    const p = penalty(m.modules)
    if (!best || p < best.penalty) best = { mask, size: m.size, modules: m.modules, penalty: p }
  }
  return { version: ver, size: best.size, ecl, mask: best.mask, modules: best.modules }
}

export function qrSvg(text, opts = {}) {
  const { modules, size } = encodeQr(text, opts)
  const margin = opts.margin == null ? 2 : opts.margin
  const dark = opts.dark ?? '#000000'
  const light = opts.light ?? '#ffffff'
  const dim = size + margin * 2
  let d = ''
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) d += `M${x + margin} ${y + margin}h1v1h-1z`
    }
  }
  const w = opts.width ? ` width="${opts.width}"` : ''
  const h = opts.width ? ` height="${opts.width}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}"${w}${h} shape-rendering="crispEdges">`
    + `<rect width="${dim}" height="${dim}" fill="${light}"/>`
    + (d ? `<path d="${d}" fill="${dark}"/>` : '')
    + '</svg>'
}

export function qrDataUrl(text, opts = {}) {
  const svg = qrSvg(text, opts)
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64')
}


// ---------- PNG（8-bit 灰度，自带 CRC/zlib，零第三方依赖） ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const t = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
  return Buffer.concat([len, t, data, crc])
}

export function qrPng(text, opts = {}) {
  const { modules, size } = encodeQr(text, opts)
  const margin = opts.margin == null ? 2 : opts.margin
  const dim0 = size + margin * 2
  const scale = opts.scale != null ? opts.scale : (opts.width ? Math.max(1, Math.floor(opts.width / dim0)) : 8)
  const dim = dim0 * scale
  const rowLen = 1 + dim
  const raw = Buffer.alloc(rowLen * dim, 0xff)
  for (let y = 0; y < dim; y++) raw[y * rowLen] = 0
  for (let my = 0; my < size; my++) {
    for (let mx = 0; mx < size; mx++) {
      if (!modules[my][mx]) continue
      for (let dy = 0; dy < scale; dy++) {
        const base = ((my + margin) * scale + dy) * rowLen + 1 + (mx + margin) * scale
        for (let dx = 0; dx < scale; dx++) raw[base + dx] = 0
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(dim, 0)
  ihdr.writeUInt32BE(dim, 4)
  ihdr[8] = 8      // bit depth
  ihdr[9] = 0      // color type: grayscale
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

export function qrPngDataUrl(text, opts = {}) {
  return 'data:image/png;base64,' + qrPng(text, opts).toString('base64')
}
