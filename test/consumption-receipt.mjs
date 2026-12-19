import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONSUMPTION_ID_RE, RECEIPT_PREFIX, CONFIRMED_BY, loadReceipts, saveReceipts, recordConsumption, verifyConsumption, listReceipts, makeConsumptionStore } from '../lib/consumption-receipt.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'index.js'), 'utf8')

const fresh = () => join(mkdtempSync(join(tmpdir(), 'bili-consumption-')), 'consumption.json')

test('合法回执：生成 UUID + consumption: 前缀 + confirmedBy local-human', () => {
  const file = fresh()
  const r = recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 30, duration: 100 }, () => new Date('2026-12-19T05:00:00Z'))
  assert.equal(r.ok, true)
  assert.equal(r.status, 'human_confirmed_consumption')
  assert.match(r.id, CONSUMPTION_ID_RE)
  assert.equal(r.key, RECEIPT_PREFIX + r.id)
  assert.equal(r.receipt.confirmedBy, CONFIRMED_BY)
  assert.equal(r.receipt.seconds, 30)
  assert.equal(r.receipt.duration, 100)
  assert.equal(r.receipt.confirmedAt, '2026-12-19T05:00:00.000Z')
})

test('seconds 必须正整数且在时长内', () => {
  const file = fresh()
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 0, duration: 100 }).ok, false)
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: -5, duration: 100 }).ok, false)
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 1.5, duration: 100 }).ok, false)
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: '30', duration: 100 }).ok, false)
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 101, duration: 100 }).ok, false)
  assert.equal(recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 100, duration: 100 }).ok, true)
})

test('缺 bvid 被拒', () => {
  assert.equal(recordConsumption(fresh(), { seconds: 10, duration: 100 }).ok, false)
  assert.equal(recordConsumption(fresh(), { bvid: '  ', seconds: 10, duration: 100 }).ok, false)
})

test('缺 duration / duration 非法被拒（上限校验不可绕过）', () => {
  assert.equal(recordConsumption(fresh(), { bvid: 'BV1xx411c7mD', seconds: 10 }).ok, false)
  assert.equal(recordConsumption(fresh(), { bvid: 'BV1xx411c7mD', seconds: 10, duration: 0 }).ok, false)
  assert.equal(recordConsumption(fresh(), { bvid: 'BV1xx411c7mD', seconds: 10, duration: NaN }).ok, false)
  assert.equal(recordConsumption(fresh(), { bvid: 'BV1xx411c7mD', seconds: 10, duration: '100' }).ok, true)
})

test('verify：合法 id 查到且是 local-human → ok', () => {
  const file = fresh()
  const r = recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 30, duration: 100 })
  const v = verifyConsumption(file, r.id)
  assert.equal(v.ok, true)
  assert.equal(v.receipt.id, r.id)
})

test('verify：非 UUID / 不存在的 id 被拒', () => {
  const file = fresh()
  recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 30, duration: 100 })
  assert.equal(verifyConsumption(file, 'not-a-uuid').ok, false)
  assert.equal(verifyConsumption(file, '00000000-0000-0000-0000-000000000000').ok, false)
  assert.equal(verifyConsumption(file, '').ok, false)
})

test('verify：confirmedBy 被改成别的 → 拒', () => {
  const file = fresh()
  const r = recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 30, duration: 100 })
  const receipts = loadReceipts(file)
  receipts[0].confirmedBy = 'agent'
  saveReceipts(file, receipts)
  assert.equal(verifyConsumption(file, r.id).ok, false)
})

test('verify：seconds 越界/非法 → 拒', () => {
  const file = fresh()
  const r = recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 30, duration: 100 })
  const receipts = loadReceipts(file)
  receipts[0].seconds = 200
  saveReceipts(file, receipts)
  assert.equal(verifyConsumption(file, r.id).ok, false)
})

test('listReceipts 按 bvid 过滤', () => {
  const file = fresh()
  recordConsumption(file, { bvid: 'BV1aaaaaaaaa', seconds: 10, duration: 100 })
  recordConsumption(file, { bvid: 'BV1bbbbbbbbb', seconds: 20, duration: 100 })
  recordConsumption(file, { bvid: 'BV1aaaaaaaaa', seconds: 30, duration: 100 })
  assert.equal(listReceipts(file).total, 3)
  assert.equal(listReceipts(file, 'BV1aaaaaaaaa').items.length, 2)
  assert.equal(listReceipts(file, 'BV1aaaaaaaaa').items[1].seconds, 30)
})

test('坏 JSON / 缺文件 → 当空表；写不进去 → ok:false', () => {
  const file = fresh()
  writeFileSync(file, '{oops', 'utf8')
  assert.deepEqual(loadReceipts(file), [])
  const ok = recordConsumption(file, { bvid: 'BV1xx411c7mD', seconds: 10, duration: 100 })
  assert.equal(ok.ok, true)
  const bad = recordConsumption(join(file, 'sub', 'x.json'), { bvid: 'BV1xx411c7mD', seconds: 10, duration: 100 })
  assert.equal(bad.ok, false) // 父路径是文件 → mkdir 失败 → 写不进去
  assert.equal(recordConsumption('', { bvid: 'BV1xx411c7mD', seconds: 10, duration: 100 }).ok, false)
})

test('工厂：未配置 file → 全部 ok:false', () => {
  const s = makeConsumptionStore({})
  assert.equal(s.record({ bvid: 'BV1', seconds: 1 }).ok, false)
  assert.equal(s.verify('x').ok, false)
  assert.equal(s.list().ok, false)
  assert.equal(s.exists(), false)
})

test('id 正则只认标准 UUID 32+4 位十六进制', () => {
  assert.equal(CONSUMPTION_ID_RE.test('9a0c1e2f-1234-4abc-8def-0123456789ab'), true)
  assert.equal(CONSUMPTION_ID_RE.test('9A0C1E2F-1234-4ABC-8DEF-0123456789AB'), false)
  assert.equal(CONSUMPTION_ID_RE.test('9a0c1e2f12344abc8def0123456789ab'), false)
})

test('接线断言：index.js 有 import + 存储工厂 + 三条路由', () => {
  assert.match(src, /import \{ makeConsumptionStore \} from '\.\/lib\/consumption-receipt\.mjs'/)
  assert.match(src, /const consumptionStore = makeConsumptionStore\(\{ file: join\(paths\.dir, 'consumption\.json'\) \}\)/)
  assert.match(src, /'GET \/consumption': route\('GET', '\/consumption'/)
  assert.match(src, /'POST \/consumption\/record': route\('POST', '\/consumption\/record'/)
  assert.match(src, /'POST \/consumption\/verify': route\('POST', '\/consumption\/verify'/)
  assert.match(src, /consumptionStore\.record\(\{ bvid, cid: body\?\.cid, seconds: body\?\.seconds, duration, readingId: body\?\.readingId \}\)/)
})

test('路由在真时长校验后写回执（duration 从 videoInfo 来）', () => {
  assert.match(src, /const vi = await bili\.videoInfo\(bvid, readCred\(\)\)/)
  assert.match(src, /if \(!vi\?\.ok\) return \{ ok: false, why: '取视频信息失败：' \+ \(vi\?\.why \|\| '未知'\) \}/)
  assert.match(src, /const duration = Number\(vi\.data\?\.duration\)/)
  assert.ok(src.indexOf("'POST /consumption/record'") > src.indexOf('const consumptionStore'))
})

test('只能本机生成：路由走 route()（isTrusted 只放行本机同源）', () => {
  assert.match(src, /if \(!isTrusted\(req\)\) return json\(res, 403, \{ ok: false, error: '只允许本机访问' \}\)/)
  assert.match(src, /'POST \/consumption\/record': route\('POST'/)
})
