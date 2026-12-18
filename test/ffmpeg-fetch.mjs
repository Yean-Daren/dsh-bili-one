// test/ffmpeg-fetch.mjs —— 矩阵 :196 自带 ffmpeg 安装（下载+解包+sha512 校验）
import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync as readSrc } from 'node:fs'
import {
  untar, integrityOk, localBin, toolsBinDir, parseVersion,
  createFfmpegInstaller, REGISTRIES, PLATFORMS,
} from '../lib/ffmpeg-fetch.mjs'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const INDEX = readSrc(join(ROOT, 'index.js'), 'utf8')
const CLIENT = readSrc(join(ROOT, 'client.js'), 'utf8')

function tarHeader(name, size) {
  const buf = Buffer.alloc(512)
  buf.write(name, 0, 100, 'utf8')
  buf.write('0000755\0', 100)
  buf.write('0000000\0', 108)
  buf.write('0000000\0', 116)
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124)
  buf.write('00000000000\0', 136)
  buf.fill(0x20, 148, 156)
  buf[156] = '0'.charCodeAt(0)
  buf.write('ustar\0', 257)
  buf.write('00', 263)
  let sum = 0
  for (const b of buf) sum += b
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
  return buf
}

function tarEntry(name, content) {
  const data = Buffer.from(content)
  const pad = (512 - (data.length % 512)) % 512
  return Buffer.concat([tarHeader(name, data.length), data, Buffer.alloc(pad)])
}

function tgz(entries) {
  return zlib.gzipSync(Buffer.concat([...entries.map(([n, c]) => tarEntry(n, c)), Buffer.alloc(1024)]))
}

const sha512 = (buf) => 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64')

function resp(body, { ok = true, status = 200 } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  return { ok, status, headers: { get: () => null }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }
}

function makeWorld({ failFirst = false, tamper = false } = {}) {
  const ffTgz = tgz([
    ['package/bin/ffmpeg.exe', 'FFMPEG-BIN'],
    ['package/package.json', '{"name":"@ffmpeg-installer/win32-x64"}'],
  ])
  const fpTgz = tgz([['package/bin/ffprobe.exe', 'FFPROBE-BIN']])
  const seen = []
  const meta = (pkg, tarball, data) => ({
    'dist-tags': { latest: '1.0.0' },
    versions: { '1.0.0': { dist: { tarball, integrity: sha512(tamper ? Buffer.from('bad') : data), size: data.length } } },
  })
  const fetchImpl = async (url) => {
    seen.push(url)
    if (url.includes('@ffmpeg-installer')) {
      if (failFirst && url.startsWith(REGISTRIES[0])) return resp({}, { ok: false, status: 500 })
      return resp(meta('ffmpeg', 'https://cdn.test/ffmpeg.tgz', ffTgz))
    }
    if (url.includes('@ffprobe-installer')) return resp(meta('ffprobe', 'https://cdn.test/ffprobe.tgz', fpTgz))
    if (url === 'https://cdn.test/ffmpeg.tgz') return resp(ffTgz)
    if (url === 'https://cdn.test/ffprobe.tgz') return resp(fpTgz)
    return resp({}, { ok: false, status: 404 })
  }
  return { seen, fetchImpl }
}

async function waitDone(inst, ms = 2000) {
  const t0 = Date.now()
  while (inst.state().running) {
    if (Date.now() - t0 > ms) throw new Error('install timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
  return inst.state()
}

test('untar 解出普通文件并跳过非文件', () => {
  const buf = Buffer.concat([tarEntry('a/b.txt', 'hi'), tarEntry('c.bin', 'xy'), Buffer.alloc(1024)])
  const files = untar(buf)
  assert.equal(files.length, 2)
  assert.equal(files[0].name, 'a/b.txt')
  assert.equal(files[0].data.toString(), 'hi')
})

test('integrityOk 只认 sha512-base64', () => {
  const b = Buffer.from('abc')
  assert.equal(integrityOk(b, sha512(b)), true)
  assert.equal(integrityOk(b, sha512(Buffer.from('abd'))), false)
  assert.equal(integrityOk(b, 'sha256-xxx'), false)
  assert.equal(integrityOk(b, ''), false)
})

test('parseVersion 取 version 后面的版本号', () => {
  assert.equal(parseVersion('ffmpeg version 7.0.2 Copyright'), '7.0.2')
  assert.equal(parseVersion('nothing'), '?')
})

test('toolsBinDir 指到 $DSH_HOME/tools/ffmpeg/bin', () => {
  const dir = toolsBinDir({ dshHome: 'C:/x/.dsh' })
  assert.match(dir.replaceAll('\\', '/'), /C:\/x\/\.dsh\/tools\/ffmpeg\/bin$/)
})

test('localBin 有文件返回路径，没有返回 null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ffbin-'))
  const plat = process.platform
  const f = join(dir, 'ffmpeg' + (plat === 'win32' ? '.exe' : ''))
  assert.equal(localBin('ffmpeg', { dir, platform: plat }), null)
  writeFileSync(f, 'x')
  assert.equal(localBin('ffmpeg', { dir, platform: plat }), f)
})

test('不支持的平台直接报错，不联网', async () => {
  let called = 0
  const inst = createFfmpegInstaller({ platform: 'plan9', arch: 'mips', fetchImpl: async () => { called++; throw new Error('nope') } })
  const st = inst.install()
  assert.equal(st.running, false)
  assert.match(st.error, /没有 plan9-mips 平台的现成包/)
  assert.equal(called, 0)
  assert.equal(PLATFORMS.has('win32-x64'), true)
})

test('完整安装：下载两个包、sha512 校验、落盘、版本自检', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ffinst-'))
  const { seen, fetchImpl } = makeWorld()
  const inst = createFfmpegInstaller({ dir, platform: 'win32', arch: 'x64', fetchImpl, versionOf: async () => '6.1-test' })
  const first = inst.install()
  assert.equal(first.running, true)
  const st = await waitDone(inst)
  assert.equal(st.error, '')
  assert.equal(st.running, false)
  assert.equal(st.done.ffmpeg, '6.1-test')
  assert.equal(st.done.ffprobe, '6.1-test')
  assert.equal(readFileSync(join(dir, 'ffmpeg.exe'), 'utf8'), 'FFMPEG-BIN')
  assert.equal(readFileSync(join(dir, 'ffprobe.exe'), 'utf8'), 'FFPROBE-BIN')
  assert.equal(localBin('ffmpeg', { dir, platform: 'win32' }) !== null, true)
  assert.ok(seen.some((u) => u.includes('registry.npmmirror.com')))
  assert.ok(seen.includes('https://cdn.test/ffmpeg.tgz'))
  rmSync(dir, { recursive: true, force: true })
})

test('第一个源 500 时回落第二个源', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ffinst-'))
  const { seen, fetchImpl } = makeWorld({ failFirst: true })
  const inst = createFfmpegInstaller({ dir, platform: 'win32', arch: 'x64', fetchImpl, versionOf: async () => '6.1' })
  inst.install()
  const st = await waitDone(inst)
  assert.equal(st.error, '')
  assert.equal(st.running, false)
  assert.ok(seen.some((u) => u.includes('registry.npmmirror.com')))
  assert.ok(seen.some((u) => u.includes('registry.npmjs.org')))
  rmSync(dir, { recursive: true, force: true })
})

test('sha512 不匹配：报错且不落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ffinst-'))
  const { fetchImpl } = makeWorld({ tamper: true })
  const inst = createFfmpegInstaller({ dir, platform: 'win32', arch: 'x64', fetchImpl, versionOf: async () => '6.1' })
  inst.install()
  const st = await waitDone(inst)
  assert.equal(st.running, false)
  assert.match(st.error, /sha512 校验不通过/)
  assert.equal(existsSync(join(dir, 'ffmpeg.exe')), false)
  rmSync(dir, { recursive: true, force: true })
})

test('运行中重复 install() 不重新开下载', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ffinst-'))
  const { seen, fetchImpl } = makeWorld()
  const inst = createFfmpegInstaller({ dir, platform: 'win32', arch: 'x64', fetchImpl, versionOf: async () => '6.1' })
  inst.install()
  const again = inst.install()
  assert.equal(again.running, true)
  await waitDone(inst)
  const metaCalls = seen.filter((u) => u.includes('@ffmpeg-installer')).length
  assert.equal(metaCalls, 1)
  rmSync(dir, { recursive: true, force: true })
})

test('接线：index.js 挂 GET/POST /ffmpeg/install 且用 installFfmpeg', () => {
  assert.ok(INDEX.includes("import { installFfmpeg, ffmpegInstallState } from './lib/ffmpeg-fetch.mjs'"))
  assert.ok(INDEX.includes("'GET /ffmpeg/install': route('GET', '/ffmpeg/install'"))
  assert.ok(INDEX.includes("'POST /ffmpeg/install': route('POST', '/ffmpeg/install'"))
  assert.ok(INDEX.includes('findFfmpegDir'))
  const w = readSrc(join(ROOT, 'lib', 'watch.mjs'), 'utf8')
  assert.ok(w.includes("join(DSH_HOME, 'tools', 'ffmpeg', 'bin')"))
})

test('接线：client.js 设置页有「安装 ffmpeg」按钮并打 /ffmpeg/install', () => {
  assert.ok(CLIENT.includes('api("POST", "/ffmpeg/install")'))
  assert.ok(CLIENT.includes('"安装 ffmpeg"'))
})
