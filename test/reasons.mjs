// 推荐理由（矩阵 :268 一句话理由 / :269 /explain 长理由）：提示词 / 清洗 / 缓存裁剪 /
// 直连优先回落宿主 / 批量上限 / 接线断言。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const R = await import('../lib/reasons.mjs')
const { DEFAULTS } = await import('../lib/config.mjs')

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-reasons-'))
  return path.join(dir, 'reasons.json')
}

const ITEM = {
  bvid: 'BV1Eqnb6AEsM',
  title: '【测试】三分钟看懂推荐算法',
  author: '测试UP',
  duration: 185,
  typeName: '知识',
  tags: ['算法', '推荐'],
  play: 12000,
  pct: { like: 0.0812, coin: 0.0123, fav: 0.045 },
  axis: '知识',
  sub: '算法',
}

test('常量与默认值', () => {
  assert.equal(R.MAX_ENTRIES, 800)
  assert.equal(R.SHORT_MAX, 160)
  assert.equal(R.LONG_MAX, 260)
  assert.equal(R.SHORT_TOKENS, 1200)
  assert.equal(R.LONG_TOKENS, 1600)
  assert.equal(R.BATCH_MAX, 6)
  assert.equal(R.DEFAULT_BASE, 'https://api.deepseek.com')
  assert.equal(R.DEFAULT_MODEL, 'deepseek-chat')
})

test('normalizeBase：补 /v1，不重复补', () => {
  assert.equal(R.normalizeBase(''), 'https://api.deepseek.com/v1')
  assert.equal(R.normalizeBase('https://api.deepseek.com'), 'https://api.deepseek.com/v1')
  assert.equal(R.normalizeBase('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1')
  assert.equal(R.normalizeBase('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1')
})

test('cleanReason：去首尾引号/空白、压空白、截断', () => {
  assert.equal(R.cleanReason('  “一句话理由”  '), '一句话理由')
  assert.equal(R.cleanReason('a\n  b'), 'a b')
  assert.equal(R.cleanReason('x'.repeat(500)).length, R.SHORT_MAX)
  assert.equal(R.cleanReason('x'.repeat(500), 10).length, 10)
})

test('buildShortPrompt：含标题/命中轴/风格；空风格用默认', () => {
  const p = R.buildShortPrompt(ITEM, '')
  assert.match(p.system, /40–70 字/)
  assert.match(p.system, new RegExp(R.DEFAULT_REASON_STYLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(p.user, /三分钟看懂推荐算法/)
  assert.match(p.user, /命中/)
  const p2 = R.buildShortPrompt(ITEM, '像损友一样说话')
  assert.match(p2.system, /像损友一样说话/)
})

test('buildLongPrompt：100–160 字 + why 行', () => {
  const p = R.buildLongPrompt({ ...ITEM, why: '讲得清楚' }, '')
  assert.match(p.system, /100–160 字/)
  assert.match(p.user, /一句话理由：讲得清楚/)
})

test('factLines：百分比保留一位小数，缺字段不编造', () => {
  const lines = R.factLines(ITEM).join('\n')
  assert.match(lines, /播放 12000/)
  assert.match(lines, /点赞率 8\.1%/)
  assert.match(lines, /投币率 1\.2%/)
  assert.match(lines, /收藏率 4\.5%/)
  assert.match(lines, /3 分钟/)
  const bare = R.factLines({ title: 't' }).join('\n')
  assert.match(bare, /播放 \?/)
})

test('deepseekChat：请求形状（thinking disabled / /v1/chat/completions）与成功解析', async () => {
  let seen = null
  const fake = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), auth: init.headers.authorization }
    return new Response(JSON.stringify({ choices: [{ message: { content: '理由正文' }, finish_reason: 'stop' }], usage: { total_tokens: 5 } }), { status: 200 })
  }
  const r = await R.deepseekChat({ base: 'https://api.deepseek.com', key: 'sk-test', model: 'deepseek-chat', system: 's', user: 'u', fetchImpl: fake })
  assert.equal(r.ok, true)
  assert.equal(r.text, '理由正文')
  assert.equal(r.finish, 'stop')
  assert.equal(seen.url, 'https://api.deepseek.com/v1/chat/completions')
  assert.equal(seen.auth, 'Bearer sk-test')
  assert.equal(seen.body.model, 'deepseek-chat')
  assert.equal(seen.body.max_tokens, R.SHORT_TOKENS)
  assert.deepEqual(seen.body.thinking, { type: 'disabled' })
})

test('deepseekChat：无 key / HTTP 错 / 空响应', async () => {
  const noKey = await R.deepseekChat({ key: '', system: 's', user: 'u' })
  assert.equal(noKey.ok, false)
  assert.match(noKey.error, /没配 apiKey/)
  const bad = await R.deepseekChat({ key: 'k', system: 's', user: 'u', fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 400 }) })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /HTTP 400/)
  assert.match(bad.error, /boom/)
  const empty = await R.deepseekChat({ key: 'k', system: 's', user: 'u', fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }), { status: 200 }) })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /空响应/)
})

test('trimReasonStore：按 at 新到旧留 N 条', () => {
  const store = {}
  for (let i = 1; i <= 5; i++) store['BV' + i] = { text: 't' + i, at: i }
  const out = R.trimReasonStore(store, 3)
  assert.deepEqual(Object.keys(out).sort(), ['BV3', 'BV4', 'BV5'])
})

test('short：直连优先，命中缓存不再调用；落盘可由新实例读回', async () => {
  const file = tmpFile()
  let calls = 0
  const directCall = async () => { calls += 1; return { ok: true, text: '直连写法' } }
  const hostCall = async () => '宿主写法'
  const r = R.makeReasons({ file, cfgGet: () => ({ apiKey: 'k', reasonStyle: '风格' }), directCall, hostCall, now: () => 111 })
  assert.equal(await r.short(ITEM), '直连写法')
  assert.equal(await r.short(ITEM), '直连写法')
  assert.equal(calls, 1)
  const r2 = R.makeReasons({ file, cfgGet: () => ({ apiKey: 'k' }), directCall, hostCall })
  assert.equal(r2.store()['BV1Eqnb6AEsM'].text, '直连写法')
  assert.equal(r2.store()['BV1Eqnb6AEsM'].at, 111)
})

test('short：直连失败 → 回落宿主；两者都失败返回空且不写缓存', async () => {
  const file = tmpFile()
  const r = R.makeReasons({
    file,
    cfgGet: () => ({ apiKey: 'k' }),
    directCall: async () => ({ ok: false, text: '', error: 'HTTP 500' }),
    hostCall: async () => '宿主给的',
  })
  assert.equal(await r.short(ITEM), '宿主给的')
  assert.equal(r.store()['BV1Eqnb6AEsM'].text, '宿主给的')
  const r2 = R.makeReasons({ file: tmpFile(), cfgGet: () => ({}), directCall: async () => ({ ok: false, text: '' }), hostCall: async () => { throw new Error('host down') } })
  assert.equal(await r2.short(ITEM), '')
  assert.match(r2.stats().lastError, /host down/)
})

test('explainItem：不在片单 → 404；在片单 → 长理由 + 缓存 + force 重写', async () => {
  const file = tmpFile()
  let n = 0
  const r = R.makeReasons({
    file,
    cfgGet: () => ({ apiKey: 'sk-test' }),
    directCall: async () => ({ ok: true, text: '长理由' + (++n) }),
    readFeed: () => ({ result: { videos: [ITEM] } }),
    now: () => 222,
  })
  const miss = await r.explainItem({ bvid: 'BV_NOT_THERE' })
  assert.equal(miss.ok, false)
  assert.match(miss.error, /不在当前片单/)
  const a = await r.explainItem({ bvid: ITEM.bvid })
  assert.equal(a.ok, true)
  assert.equal(a.long, '长理由1')
  assert.equal(a.cached, false)
  const b = await r.explainItem({ bvid: ITEM.bvid })
  assert.equal(b.cached, true)
  assert.equal(b.long, '长理由1')
  const c = await r.explainItem({ bvid: ITEM.bvid, force: true })
  assert.equal(c.long, '长理由2')
  assert.equal(n, 2)
})

test('batch：最多补 BATCH_MAX 条，已有 why/缓存复用，返回 style', async () => {
  const videos = []
  for (let i = 0; i < 10; i++) videos.push({ bvid: 'BV' + i, title: 't' + i, duration: 60, why: i === 0 ? '已有' : '' })
  let calls = 0
  const r = R.makeReasons({
    file: tmpFile(),
    cfgGet: () => ({ apiKey: 'sk-test', reasonStyle: '贫嘴' }),
    directCall: async () => ({ ok: true, text: '理由' + (++calls) }),
    readFeed: () => ({ result: { videos } }),
    now: () => 333,
  })
  const out = await r.batch()
  assert.equal(out.ok, true)
  assert.equal(out.style, '贫嘴')
  assert.equal(out.reasons['BV0'], '已有')
  assert.equal(out.generated, R.BATCH_MAX)
  assert.equal(calls, R.BATCH_MAX)
})

test('接线：index.js 接 makeReasons + GET /explain；config 有 explainOn/reasonStyle/apiKey/apiBase/apiModel', () => {
  const idx = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(idx, /import \{ makeReasons \} from '\.\/lib\/reasons\.mjs'/)
  assert.match(idx, /makeReasons\(\{/)
  assert.match(idx, /'GET \/explain': route\('GET', '\/explain'/)
  assert.match(idx, /cfg\.explainOn === false/)
  assert.match(idx, /llm\.prepareCall\(/)
  assert.match(idx, /agentDefaultModel/)
  for (const k of ['explainOn', 'reasonStyle', 'apiKey', 'apiBase', 'apiModel']) {
    assert.equal(typeof DEFAULTS[k], k === 'explainOn' ? 'boolean' : 'string', `DEFAULTS.${k}`)
  }
  const cfgSrc = fs.readFileSync(new URL('../lib/config.mjs', import.meta.url), 'utf8')
  for (const k of ['explainOn', 'reasonStyle', 'apiKey', 'apiBase', 'apiModel']) {
    assert.match(cfgSrc, new RegExp(`${k}: Schemastery`), `schema ${k}`)
  }
})
