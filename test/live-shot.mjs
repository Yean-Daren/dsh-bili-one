/**
 * bili_live_shot（直播画面快照）测试：normShotUrl / pickShotUrl / shotFileName /
 * createLiveShot（注入假 infoImpl + fetchImpl + 临时 saveDir）+ 接线断言。
 * 背景：2026-12-14 加装（市面横向补格 live_screenshot）。
 * 画面源：room/v1/Room/get_info 的 keyframe → user_cover → background，不拉流。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normShotUrl, pickShotUrl, shotFileName, createLiveShot, SHOT_MAX_BYTES } from '../lib/live-shot.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const INFO_OK = {
  ok: true,
  data: {
    room: 6, roomId: 7734200, title: '测试直播间', liveStatus: 1, liveStatusText: '直播中',
    keyframe: '//i0.hdslb.com/bfs/live-key-frame/kf.jpg',
    user_cover: '//i0.hdslb.com/bfs/live/cover.jpg',
    background: '',
  },
}

function fakeFetch(bytes, contentType = 'image/jpeg', status = 200) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? contentType : null) },
      arrayBuffer: async () => bytes,
    }
  }
  impl.calls = calls
  return impl
}

test('normShotUrl：// 补 https:、http(s) 原样、其它空串', () => {
  assert.equal(normShotUrl('//i0.hdslb.com/x.jpg'), 'https://i0.hdslb.com/x.jpg')
  assert.equal(normShotUrl('https://a/b.jpg'), 'https://a/b.jpg')
  assert.equal(normShotUrl('http://a/b.jpg'), 'http://a/b.jpg')
  assert.equal(normShotUrl(''), '')
  assert.equal(normShotUrl(null), '')
  assert.equal(normShotUrl('ftp://a/b'), '')
  assert.equal(normShotUrl('  //a/b  '), 'https://a/b')
})

test('pickShotUrl：keyframe 优先 → user_cover → background → null', () => {
  assert.deepEqual(pickShotUrl(INFO_OK.data), { kind: 'keyframe', url: 'https://i0.hdslb.com/bfs/live-key-frame/kf.jpg' })
  assert.deepEqual(pickShotUrl({ keyframe: '', user_cover: '//c.jpg' }), { kind: 'cover', url: 'https://c.jpg' })
  assert.deepEqual(pickShotUrl({ background: 'http://bg.jpg' }), { kind: 'background', url: 'http://bg.jpg' })
  assert.equal(pickShotUrl({}), null)
  assert.equal(pickShotUrl(null), null)
})

test('shotFileName：content-type 定扩展名、房间号只留数字、带时间戳', () => {
  assert.equal(shotFileName(7734200, 'image/jpeg', 123), 'live-7734200-123.jpg')
  assert.equal(shotFileName('6', 'image/png; charset=utf-8', 9), 'live-6-9.png')
  assert.equal(shotFileName(7734200, 'image/webp', 5), 'live-7734200-5.webp')
  assert.equal(shotFileName('a/b', 'image/gif', 1), 'live-room-1.jpg')
})

test('createLiveShot：全链路成功——下载、校验、落盘、返回结构', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-shot-'))
  try {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    const fetchImpl = fakeFetch(bytes)
    const shot = createLiveShot({
      fetchImpl,
      saveDir: dir,
      infoImpl: async () => INFO_OK,
    })
    const r = await shot('6', null, { now: 1750000000000 })
    assert.equal(r.ok, true)
    assert.equal(r.roomId, 7734200)
    assert.equal(r.title, '测试直播间')
    assert.equal(r.liveStatusText, '直播中')
    assert.equal(r.kind, 'keyframe')
    assert.equal(r.url, 'https://i0.hdslb.com/bfs/live-key-frame/kf.jpg')
    assert.equal(r.bytes, 4)
    assert.equal(r.contentType, 'image/jpeg')
    assert.equal(r.fetchedAt, new Date(1750000000000).toISOString())
    assert.equal(r.path, join(dir, 'live-7734200-1750000000000.jpg'))
    assert.equal(existsSync(r.path), true)
    assert.deepEqual(readFileSync(r.path), bytes)
    assert.equal(fetchImpl.calls.length, 1)
    assert.equal(fetchImpl.calls[0].url, 'https://i0.hdslb.com/bfs/live-key-frame/kf.jpg')
    assert.equal(fetchImpl.calls[0].init.headers.Referer, 'https://live.bilibili.com/')
    assert.ok(fetchImpl.calls[0].init.signal)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createLiveShot：infoImpl 失败透传', async () => {
  const shot = createLiveShot({ saveDir: tmpdir(), infoImpl: async () => ({ ok: false, why: 'bili-not-found', message: '直播间不存在' }) })
  const r = await shot('999')
  assert.equal(r.ok, false)
  assert.equal(r.why, 'bili-not-found')
  assert.equal(r.message, '直播间不存在')
})

test('createLiveShot：没有画面地址 → no-shot', async () => {
  const shot = createLiveShot({ saveDir: tmpdir(), infoImpl: async () => ({ ok: true, data: { roomId: 1 } }) })
  const r = await shot('1')
  assert.equal(r.ok, false)
  assert.equal(r.why, 'no-shot')
})

test('createLiveShot：网络异常 / HTTP 错 / 非图片 / 空文件 / 超大 都拒绝', async () => {
  const infoImpl = async () => INFO_OK
  const mk = (fetchImpl) => createLiveShot({ saveDir: tmpdir(), infoImpl, fetchImpl })
  let r = await mk(async () => { throw new Error('timeout') })('6')
  assert.equal(r.why, 'net')
  r = await mk(fakeFetch(Buffer.from('x'), 'image/jpeg', 404))('6')
  assert.equal(r.why, 'http')
  r = await mk(fakeFetch(Buffer.from('{}'), 'application/json'))('6')
  assert.equal(r.why, 'bad-image')
  r = await mk(fakeFetch(Buffer.alloc(0), 'image/jpeg'))('6')
  assert.equal(r.why, 'empty')
  r = await mk(fakeFetch(Buffer.alloc(SHOT_MAX_BYTES + 1), 'image/jpeg'))('6')
  assert.equal(r.why, 'too-big')
})

test('createLiveShot：没有 saveDir → no-dir（且不写盘）', async () => {
  const shot = createLiveShot({ infoImpl: async () => INFO_OK, fetchImpl: fakeFetch(Buffer.from([1, 2]), 'image/png') })
  const r = await shot('6')
  assert.equal(r.ok, false)
  assert.equal(r.why, 'no-dir')
})

test('接线断言：index.js 注册 bili_live_shot / 白名单 / 工厂，groups、probe、smoke 同步', () => {
  const idx = read('index.js')
  assert.match(idx, /import \{ createLiveShot \} from '\.\/lib\/live-shot\.mjs'/)
  assert.match(idx, /createLiveShot\(\{ saveDir: join\(paths\.dir, 'live-shots'\) \}\)/)
  assert.match(idx, /name: 'bili_live_shot'/)
  assert.match(idx, /return liveShot\(room, readCred\(\)\)/)
  assert.match(idx, /'bili_live_info',\s*\n\s*'bili_live_shot',/)
  assert.match(read('box/groups.mjs'), /live_shot:\s+\['live'/)
  assert.match(read('scripts/tool-probe.mjs'), /op: 'live_shot'/)
  assert.match(read('test/smoke.mjs'), /ops\.length !== \d+/)
  assert.match(read('test/smoke.mjs'), /'live_shot'/)
  // liveInfo 必须把画面源字段透出来（否则 pickShotUrl 永远拿不到地址 → no-shot，2026-12-14 真踩过）
  for (const k of ['keyframe', 'user_cover', 'background']) assert.match(read('lib/live.mjs'), new RegExp(`${k}: d\.${k}`))
})
