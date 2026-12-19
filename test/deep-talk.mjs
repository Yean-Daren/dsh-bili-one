/**
 * test/deep-talk.mjs —— 深聊审查（矩阵 :351，lib/deep-talk.mjs）
 * node --test test/deep-talk.mjs
 * 纯逻辑 + 临时目录真读写 + 假 ask；最后几条读源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  DEEP_TALK_LIMIT, FAREWELL_FALLBACK, FAREWELL_MAX,
  buildReviewPrompt, parseReviewVerdict, reviewConversation, cleanFarewell, makeFarewell, makeDeepTalk,
} from '../lib/deep-talk.mjs'
import { isIgnored, addIgnored } from '../lib/ignore.mjs'
import { guardPromptPart } from '../lib/reply-guard.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const tmpDir = () => mkdtempSync(join(tmpdir(), 'deep-talk-'))

const verdict = (o) => JSON.stringify(o)
const rows = (n, extra = {}) => Array.from({ length: n }, () => ({ ok: true, type: 'reply', bvid: 'BV1a', toUid: '42', ...extra }))

test('常量：默认 10 轮、告别兜底句非空、上限 60', () => {
  assert.equal(DEEP_TALK_LIMIT, 10)
  assert.ok(FAREWELL_FALLBACK.length > 0)
  assert.equal(FAREWELL_MAX, 60)
})

test('buildReviewPrompt：带标题/轮数/双方原话 + 三条标准 + JSON 输出要求', () => {
  const p = buildReviewPrompt({ title: '测试视频', rounds: 12, theirLines: ['你好', '再来一句'], myLines: ['回你了'] })
  assert.ok(p.system.includes('有营养'))
  assert.ok(p.system.includes('像真人'))
  assert.ok(p.system.includes('有推进'))
  assert.ok(p.system.includes('JSON'))
  assert.ok(p.user.includes('测试视频'))
  assert.ok(p.user.includes('12 轮'))
  assert.ok(p.user.includes('再来一句'))
  assert.ok(p.user.includes('回你了'))
  const empty = buildReviewPrompt({})
  assert.ok(empty.user.includes('（未知）'))
  assert.ok(empty.user.includes('（没有）'))
})

test('buildReviewPrompt：长文本截断（标题 120 / 单句 200 / 只取最近 5 句）', () => {
  const p = buildReviewPrompt({
    title: '标'.repeat(500),
    theirLines: ['1', '2', '3', '4', '5', '6', '7'].map((x) => x + '句'.repeat(300)),
    myLines: [],
  })
  assert.ok(!p.user.includes('标'.repeat(121)))
  assert.ok(!p.user.includes('句'.repeat(201)))
  assert.ok(!p.user.includes('2句'), '没只取最近 5 句（最早两条应被丢掉）')
  assert.ok(p.user.includes('3句'))
  assert.ok(p.user.includes('7句'))
})

test('parseReviewVerdict：合法 JSON（可带 ``` 围栏）解析出 stop/reason/score', () => {
  const v = parseReviewVerdict('```json\n{"stop":true,"reason":"没营养","score":3}\n```')
  assert.deepEqual(v, { stop: true, reason: '没营养', score: 3 })
  assert.equal(parseReviewVerdict(verdict({ stop: false, reason: '还行' })).stop, false)
  assert.equal(parseReviewVerdict(verdict({ stop: false, reason: '还行' })).score, null)
})

test('parseReviewVerdict：score 夹到 0–10；reason 缺省按 stop 给一句；坏输入 null', () => {
  assert.equal(parseReviewVerdict(verdict({ stop: true, score: 99 })).score, 10)
  assert.equal(parseReviewVerdict(verdict({ stop: false, score: -5 })).score, 0)
  assert.ok(parseReviewVerdict(verdict({ stop: true })).reason.length > 0)
  assert.equal(parseReviewVerdict('不是 JSON'), null)
  assert.equal(parseReviewVerdict(verdict({ reason: '缺 stop' })), null)
  assert.equal(parseReviewVerdict(verdict({ stop: 'yes' })), null)
  assert.equal(parseReviewVerdict(''), null)
  assert.equal(parseReviewVerdict(null), null)
})

test('reviewConversation：ask 判 stop → 透传；失败/异常/看不懂一律保守继续', async () => {
  const ok = await reviewConversation({ ask: async () => ({ ok: true, text: verdict({ stop: true, reason: '复读', score: 2 }) }), title: 't', theirLines: ['啊'], rounds: 10 })
  assert.deepEqual({ stop: ok.stop, reason: ok.reason, score: ok.score, reviewed: ok.reviewed }, { stop: true, reason: '复读', score: 2, reviewed: true })
  const failed = await reviewConversation({ ask: async () => ({ ok: false, text: '' }), rounds: 10 })
  assert.equal(failed.stop, false)
  assert.equal(failed.reviewed, false)
  const thrown = await reviewConversation({ ask: async () => { throw new Error('boom') }, rounds: 10 })
  assert.equal(thrown.stop, false)
  assert.ok(thrown.reason.includes('保守继续'))
  const garbage = await reviewConversation({ ask: async () => ({ ok: true, text: '我觉得还行' }), rounds: 10 })
  assert.equal(garbage.stop, false)
  assert.equal(garbage.reviewed, false)
  const none = await reviewConversation({})
  assert.equal(none.stop, false)
  assert.equal(none.reviewed, false)
})

test('cleanFarewell：去 @ / 链接 / 引号 / 换行，截到 60 字', () => {
  const s = cleanFarewell('  “@张三 别回了\n看这个 https://b23.tv/xxx 吧”  ')
  assert.ok(!s.includes('@'))
  assert.ok(!s.includes('http'))
  assert.ok(!s.includes('\n'))
  assert.ok(!s.includes('“'))
  assert.ok(s.startsWith('别回了'))
  assert.ok(cleanFarewell('字'.repeat(200)).length === FAREWELL_MAX)
  assert.equal(cleanFarewell('   '), '')
  assert.equal(cleanFarewell(null), '')
})

test('makeFarewell：模型写了就用（洗净）；空/失败/没有 ask → 兜底句', async () => {
  const used = await makeFarewell({ ask: async () => ({ ok: true, text: '@他 行了，就到这吧。' }), rounds: 10, reason: '复读' })
  assert.ok(used.length > 0)
  assert.ok(!used.includes('@'))
  assert.ok(used.length <= FAREWELL_MAX)
  assert.equal(await makeFarewell({ ask: async () => ({ ok: true, text: '  ' }) }), FAREWELL_FALLBACK)
  assert.equal(await makeFarewell({ ask: async () => ({ ok: false, text: 'x' }) }), FAREWELL_FALLBACK)
  assert.equal(await makeFarewell({ ask: async () => { throw new Error('x') } }), FAREWELL_FALLBACK)
  assert.equal(await makeFarewell({}), FAREWELL_FALLBACK)
})

test('makeDeepTalk.check：没聊满 limit 不调模型，直接放行', async () => {
  const dir = tmpDir()
  try {
    let calls = 0
    const dt = makeDeepTalk({ dir, ledger: () => rows(3), ask: async () => { calls += 1; return { ok: true, text: verdict({ stop: true }) } }, limit: 10 })
    const r = await dt.check({ bvid: 'BV1a', uid: 42 })
    assert.equal(r.stop, false)
    assert.equal(r.skip, false)
    assert.equal(r.rounds, 3)
    assert.equal(r.limit, 10)
    assert.equal(calls, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeDeepTalk.check：聊满 limit 判 stop=false → 放行且记 reviewed/score', async () => {
  const dir = tmpDir()
  try {
    let calls = 0
    const dt = makeDeepTalk({ dir, ledger: () => rows(10), ask: async () => { calls += 1; return { ok: true, text: verdict({ stop: false, reason: '还在聊', score: 7 }) } }, limit: 10 })
    const r = await dt.check({ bvid: 'BV1a', uid: 42, title: 't', theirLines: ['x'] })
    assert.equal(r.stop, false)
    assert.equal(r.reviewed, true)
    assert.equal(r.score, 7)
    assert.equal(r.reason, '还在聊')
    assert.equal(calls, 1)
    assert.equal(isIgnored(dir, 'BV1a', '42'), null)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeDeepTalk.check：聊满 limit 判 stop=true → 给最后一句 + 立刻记进 ignored.json（本地，不碰 B 站）', async () => {
  const dir = tmpDir()
  try {
    let n = 0
    const dt = makeDeepTalk({
      dir, ledger: () => rows(10), limit: 10,
      ask: async ({ system }) => {
        n += 1
        if (system.includes('三条标准')) return { ok: true, text: verdict({ stop: true, reason: '纯复读', score: 1 }) }
        return { ok: true, text: '就这样吧，不聊了。' }
      },
    })
    const r = await dt.check({ bvid: 'BV1a', uid: 42, uname: '小明' })
    assert.equal(r.stop, true)
    assert.equal(r.skip, false)
    assert.equal(r.farewell, '就这样吧，不聊了。')
    assert.equal(r.ignored, true)
    assert.equal(n, 2)
    const rec = isIgnored(dir, 'BV1a', '42')
    assert.ok(rec)
    assert.equal(rec.rounds, 10)
    assert.ok(rec.reason.includes('纯复读'))
    const again = await dt.check({ bvid: 'BV1a', uid: '42' })
    assert.equal(again.skip, true)
    assert.equal(again.stop, true)
    assert.equal(n, 2, '已拉进名单的人不该再调模型')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeDeepTalk.check：limit 0 = 关；缺 bvid/uid 不审；不同视频/不同人互不影响', async () => {
  const dir = tmpDir()
  try {
    let calls = 0
    const ask = async () => { calls += 1; return { ok: true, text: verdict({ stop: true }) } }
    const off = makeDeepTalk({ dir, ledger: () => rows(99), ask, limit: 0 })
    const r0 = await off.check({ bvid: 'BV1a', uid: 42 })
    assert.equal(r0.limit, 0)
    assert.equal(r0.stop, false)
    const lim = makeDeepTalk({ dir, ledger: () => rows(7), ask, limit: 5 })
    assert.equal((await lim.check({ bvid: '', uid: 42 })).rounds, 0)
    assert.equal((await lim.check({ bvid: 'BV1a', uid: 0 })).stop, false)
    assert.equal(calls, 0)
    // 话题隔离：另一个视频 / 另一个人，轮数都从 0 起
    assert.equal((await lim.check({ bvid: 'BV1b', uid: 42 })).rounds, 0)
    assert.equal((await lim.check({ bvid: 'BV1a', uid: 43 })).rounds, 0)
    assert.equal(calls, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('makeDeepTalk.check：limit 可传函数（读实时配置）；已忽略的人直接 skip', async () => {
  const dir = tmpDir()
  try {
    let lim = 100
    const dt = makeDeepTalk({ dir, ledger: () => rows(10), ask: async () => ({ ok: true, text: verdict({ stop: true }) }), limit: () => lim })
    assert.equal((await dt.check({ bvid: 'BV1a', uid: 42 })).stop, false)
    lim = 10
    assert.equal((await dt.check({ bvid: 'BV1a', uid: 42, uname: '小明' })).stop, true)
    addIgnored(dir, { bvid: 'BV9', uid: 7 })
    const sk = await dt.check({ bvid: 'BV9', uid: 7 })
    assert.equal(sk.skip, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('countRounds 认 guard-log 的 type 字段（bili_reply 账本行），toUid 字符串/数字都认', async () => {
  const dir = tmpDir()
  try {
    const dt = makeDeepTalk({ dir, ledger: () => [{ ok: true, type: 'reply', bvid: 'BV1a', toUid: '' }, { ok: true, type: 'reply', bvid: 'BV1a', toUid: '42' }], ask: async () => ({ ok: false }), limit: 2 })
    // 只有一条 toUid=42 的能算；没填 toUid 的旧账本行不能算到别人头上
    const r = await dt.check({ bvid: 'BV1a', uid: 42 })
    assert.equal(r.rounds, 1)
    assert.equal(r.stop, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('guardPromptPart：候选带 toUid；深聊到头时给最后一句提示', () => {
  const p = guardPromptPart([{ kind: 'comment', rpid: 42, mid: 7, content: '嗯', bvid: 'BV1a', deepTalk: { stop: true, rounds: 10, farewell: '就这样吧。' } }])
  assert.ok(p.includes('toUid=7'))
  assert.ok(p.includes('就这样吧。'))
  assert.ok(p.includes('深聊到头'))
})

test('接线：index.js 静默导入 makeDeepTalk、bili_guard 里调 deepTalk.check、账本写 toUid、配置有 deepTalkLimit', () => {
  const idx = read('index.js')
  assert.ok(/import\s*\{[^}]*makeDeepTalk[^}]*\}\s*from\s*'\.\/lib\/deep-talk\.mjs'/.test(idx), 'index.js 没导入 makeDeepTalk')
  assert.ok(idx.includes('deepTalk.check('), 'bili_guard 没调 deepTalk.check')
  assert.ok(idx.includes('toUid: String(args.toUid ?? \'\')'), 'bili_reply 账本没写 toUid')
  assert.ok(idx.includes('limit: () => Number(cfg.deepTalkLimit ?? 10)'), 'deepTalk 没读实时配置')
  const cfg = read('lib/config.mjs')
  assert.ok(cfg.includes('deepTalkLimit: 10'), 'config 缺 deepTalkLimit 默认值')
  assert.ok(cfg.includes('c.deepTalkLimit = clampInt('), 'config 缺 deepTalkLimit 归一')
  const rg = read('lib/reply-guard.mjs')
  assert.ok(rg.includes('toUid=${it.mid}'), 'guardPromptPart 没带 toUid')
  assert.ok(rg.includes('深聊到头'), 'guardPromptPart 没给深聊到头提示')
})
