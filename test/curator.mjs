// LLM 策展人（矩阵 :267）：去重 / 提示词 / 解析 / 缓存 / 失败不编造 / 接线断言。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const C = await import('../lib/curator.mjs')
const {
  CURATE_MAX_ITEMS, CURATE_DEFAULT_N, CURATE_TTL_MS, CURATE_REASON_MAX,
  dedupeItems, buildCuratePrompt, parseCurateReply, makeCurator,
} = C

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-curator-'))
  return path.join(dir, 'curator.json')
}
const POOL = [
  { bvid: 'BV1AAAAAAAAA', title: '三分钟看懂推荐算法', views: 120000, source: 'auto:recommend' },
  { bvid: 'BV1BBBBBBBBB', title: '手搓一个操作系统', views: 50000, source: 'auto:hot' },
  { bvid: 'BV1CCCCCCCCCC', title: '城市夜骑 4K', views: 8000, source: 'manual' },
  { bvid: 'BV1DDDDDDDDD', title: '猫猫日常', views: 300, source: 'manual' },
  { bvid: 'BV1EEEEEEEEEE', title: '硬核拆解：机械键盘', views: 9000, source: 'auto:rank' },
]

test('常量默认值', () => {
  assert.equal(CURATE_MAX_ITEMS, 24)
  assert.equal(CURATE_DEFAULT_N, 5)
  assert.equal(CURATE_TTL_MS, 6 * 3600 * 1000)
  assert.equal(CURATE_REASON_MAX, 120)
})

test('dedupeItems：去重、丢空、封顶 maxItems', () => {
  const raw = [...POOL, { bvid: 'BV1AAAAAAAAA', title: '重复' }, { bvid: '', title: 'x' }, null]
  const out = dedupeItems(raw)
  assert.equal(out.length, 5)
  assert.equal(out[0].title, '三分钟看懂推荐算法')
  const capped = dedupeItems(POOL.concat([{ bvid: 'BV1FFFFFFFFF', title: 'f' }]), 2)
  assert.equal(capped.length, 2)
})

test('buildCuratePrompt：候选列出、JSON 格式与不可信文本提醒', () => {
  const { system, user } = buildCuratePrompt(POOL, { n: 3, style: '像朋友聊天' })
  assert.match(system, /JSON 数组/)
  assert.match(system, /不可信文本/)
  assert.match(system, /像朋友聊天/)
  assert.match(user, /BV1AAAAAAAAA/)
  assert.match(user, /三分钟看懂推荐算法/)
  assert.match(user, /请挑出最值得看的 3 条/)
})

test('parseCurateReply：合法 JSON 数组', () => {
  const r = parseCurateReply('[{"bvid":"BV1AAAAAAAAA","reason":"算法讲得透"},{"bvid":"BV1EEEEEEEEEE","reason":"拆解够硬核"}]', POOL, { n: 3 })
  assert.equal(r.ok, true)
  assert.equal(r.picks.length, 2)
  assert.equal(r.picks[0].bvid, 'BV1AAAAAAAAA')
  assert.equal(r.picks[1].reason, '拆解够硬核')
})

test('parseCurateReply：容忍代码围栏与前后废话', () => {
  const fenced = '```json\n[{"bvid":"BV1BBBBBBBBB","reason":"动手向"}]\n```'
  assert.equal(parseCurateReply(fenced, POOL).ok, true)
  const prose = '好的，我挑这条：\n[{"bvid":"BV1CCCCCCCCCC","reason":"画质舒服"}]\n希望你喜欢'
  const r = parseCurateReply(prose, POOL)
  assert.equal(r.ok, true)
  assert.equal(r.picks[0].bvid, 'BV1CCCCCCCCCC')
})

test('parseCurateReply：不在候选池的 bvid 丢掉', () => {
  const r = parseCurateReply('[{"bvid":"BV1ZZZZZZZZZ","reason":"瞎编的"},{"bvid":"BV1AAAAAAAAA","reason":"真实存在"}]', POOL)
  assert.equal(r.ok, true)
  assert.equal(r.picks.length, 1)
  assert.equal(r.picks[0].bvid, 'BV1AAAAAAAAA')
})

test('parseCurateReply：重复与空理由丢掉，封顶 n', () => {
  const raw = JSON.stringify([
    { bvid: 'BV1AAAAAAAAA', reason: '一' }, { bvid: 'BV1AAAAAAAAA', reason: '二' },
    { bvid: 'BV1BBBBBBBBB', reason: '  ' }, { bvid: 'BV1CCCCCCCCCC', reason: '三' },
    { bvid: 'BV1DDDDDDDDD', reason: '四' },
  ])
  const r = parseCurateReply(raw, POOL, { n: 2 })
  assert.equal(r.ok, true)
  assert.equal(r.picks.length, 2)
  assert.deepEqual(r.picks.map((p) => p.bvid), ['BV1AAAAAAAAA', 'BV1CCCCCCCCCC'])
})

test('parseCurateReply：非 JSON / 空 / 全非法 → ok:false', () => {
  assert.equal(parseCurateReply('', POOL).ok, false)
  assert.equal(parseCurateReply('我觉得都挺好', POOL).ok, false)
  assert.equal(parseCurateReply('[{"bvid":"nope","reason":"x"}]', POOL).ok, false)
  assert.equal(parseCurateReply('{"picks":"x"}', POOL).ok, false)
})

test('makeCurator：调一次 ask，结果带标题并落缓存', async () => {
  const file = tmpFile()
  let calls = 0
  const cur = makeCurator({
    ask: async ({ system, user }) => { calls++; assert.match(user, /BV1AAAAAAAAA/); return { ok: true, text: '[{"bvid":"BV1AAAAAAAAA","reason":"算法讲得透"}]', via: 'host' } },
    listPool: () => POOL, file, now: () => 1000,
  })
  const r = await cur.curate()
  assert.equal(r.ok, true)
  assert.equal(r.cached, false)
  assert.equal(r.via, 'host')
  assert.equal(r.picks[0].title, '三分钟看懂推荐算法')
  assert.equal(calls, 1)
  const cache = C.loadCurateCache(file)
  assert.equal(cache.hash.includes('BV1AAAAAAAAA'), true)
  assert.equal(cache.picks[0].reason, '算法讲得透')
})

test('makeCurator：同池 TTL 内走缓存不再调 ask；force 重挑', async () => {
  const file = tmpFile()
  let calls = 0
  const cur = makeCurator({
    ask: async () => { calls++; return { ok: true, text: '[{"bvid":"BV1BBBBBBBBB","reason":"动手向"}]' } },
    listPool: () => POOL, file, now: () => 2000,
  })
  await cur.curate()
  const again = await cur.curate()
  assert.equal(again.cached, true)
  assert.equal(calls, 1)
  const forced = await cur.curate({ force: true })
  assert.equal(forced.cached, false)
  assert.equal(calls, 2)
})

test('makeCurator：池子变了缓存失效重调', async () => {
  const file = tmpFile()
  let calls = 0
  let pool = POOL
  const cur = makeCurator({
    ask: async () => { calls++; return { ok: true, text: '[{"bvid":"BV1AAAAAAAAA","reason":"算法讲得透"}]' } },
    listPool: () => pool, file, now: () => 3000,
  })
  await cur.curate()
  pool = POOL.concat([{ bvid: 'BV1FFFFFFFFF', title: '新进来的', views: 1, source: 'manual' }])
  const r = await cur.curate()
  assert.equal(r.cached, false)
  assert.equal(calls, 2)
})

test('makeCurator：LLM 失败/抛错/输出无合法条目 → ok:false，不编理由', async () => {
  const file = tmpFile()
  const mk = (ask) => makeCurator({ ask, listPool: () => POOL, file, now: () => 1 })
  assert.equal((await mk(async () => ({ ok: false, error: 'direct: 401' })).curate()).ok, false)
  const thrown = await mk(async () => { throw new Error('network down') }).curate()
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /network down/)
  const garbage = await mk(async () => ({ ok: true, text: '我觉得都不错' })).curate()
  assert.equal(garbage.ok, false)
  assert.equal(fs.existsSync(file) && C.loadCurateCache(file) !== null, false)
})

test('makeCurator：空池 / 无 ask → ok:false', async () => {
  const cur = makeCurator({ ask: async () => ({ ok: true, text: '[]' }), listPool: () => [] })
  const r = await cur.curate()
  assert.equal(r.ok, false)
  assert.match(r.error, /候选池是空的/)
  const noAsk = makeCurator({ listPool: () => POOL })
  assert.equal((await noAsk.curate()).ok, false)
})

test('makeCurator：n 参数生效，min(5) 不超过池子大小', async () => {
  let seen = ''
  const cur = makeCurator({
    ask: async ({ user }) => { seen = user; return { ok: true, text: JSON.stringify(POOL.slice(0, 3).map((x) => ({ bvid: x.bvid, reason: '理由' }))) } },
    listPool: () => POOL,
  })
  const r = await cur.curate({ n: 3 })
  assert.equal(r.ok, true)
  assert.match(seen, /最值得看的 3 条/)
  assert.equal(r.picks.length, 3) // n=3 → parse 最多收 3 条
})

test('index.js 接线：import / curator 单例 / bili_candidates curate / GET /curate', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'index.js'), 'utf8')
  assert.match(src, /import \{ makeCurator \} from '\.\/lib\/curator\.mjs'/)
  assert.match(src, /const curator = makeCurator\(/)
  assert.match(src, /if \(a === 'curate'\) return curator\.curate\(/)
  assert.match(src, /'GET \/curate': route\('GET', '\/curate'/)
})
