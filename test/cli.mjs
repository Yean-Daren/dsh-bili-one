/**
 * test/cli.mjs —— 本地命令行（矩阵 :168 / :321）：verify-and-lock
 * 跑法：node test/cli.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { CLI_VERSION, DEFAULT_BASE, CONTROL_FLAGS, SUBS, findSub, parseArgv, checkWriteGate, buildRequest, usageText, runCli } from '../lib/cli.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const IDX = readFileSync(join(ROOT, 'index.js'), 'utf8')
const SCRIPT = join(ROOT, 'scripts', 'bili-cli.mjs')

const results = []
async function test(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok', name) }
  catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '-', e.message) }
}

function fakeFetch(calls, reply) {
  return async (url, init) => {
    calls.push({ url, init })
    if (reply) return reply(url, init)
    return { status: 200, text: async () => JSON.stringify({ ok: true, echo: true }) }
  }
}
function buf() {
  let out = ''
  return { write(s) { out += s }, get text() { return out }, get len() { return out.length } }
}

await test('1. 子命令面：16 只读 + 11 写，名字唯一，路径齐', () => {
  const ro = SUBS.filter((s) => !s.write && s.method !== 'NONE')
  const rw = SUBS.filter((s) => s.write)
  assert.equal(ro.length, 16)
  assert.equal(rw.length, 11)
  assert.equal(new Set(SUBS.map((s) => s.name)).size, SUBS.length)
  for (const s of SUBS) {
    if (s.method === 'NONE') continue
    assert.ok(s.path && s.path.startsWith('/'), s.name + ' path')
    assert.ok(['GET', 'POST'].includes(s.method), s.name + ' method')
  }
  for (const n of ['later-add', 'later-done', 'later-remove', 'like-undo', 'ignore-add', 'ignore-remove', 'config-set', 'probe-ask', 'probe-answer', 'evidence-letter', 'batch-reply']) assert.ok(findSub(n)?.write, n + ' 是写子命令')
  assert.ok(CONTROL_FLAGS.has('dry') && CONTROL_FLAGS.has('go'))
})

await test('2. parseArgv：--k=v / 布尔 / 位置参数 / -- 跳过', () => {
  const p = parseArgv(['search', '猫', '--page=2', '--json', '--', '--x'])
  assert.equal(p.sub, 'search')
  assert.deepEqual(p.pos, ['猫'])
  assert.equal(p.flags.page, '2')
  assert.equal(p.flags.json, true)
  const p2 = parseArgv(['later-add', 'BV1xx411c7xx', '--dry'])
  assert.equal(p2.flags.dry, true)
  const p3 = parseArgv(['--flag', 'status'])
  assert.equal(p3.sub, 'status')
  assert.equal(p3.flags.flag, true)
})

await test('3. help / version 不发请求退 0', async () => {
  const calls = []
  const o = buf(), e = buf()
  assert.equal(await runCli(['help'], { stdout: o.write, stderr: e.write, fetchImpl: fakeFetch(calls) }), 0)
  assert.match(o.text, /16 个 \/ 写子命令 11 个/)
  assert.equal(calls.length, 0)
  const o2 = buf()
  assert.equal(await runCli(['version'], { stdout: o2.write, stderr: e.write, fetchImpl: fakeFetch(calls) }), 0)
  assert.equal(o2.text.trim(), CLI_VERSION)
  assert.equal(calls.length, 0)
  assert.ok(usageText().includes('--dry'))
})

await test('4. 未知子命令退 2 且不调 fetch', async () => {
  const calls = []
  const e = buf()
  assert.equal(await runCli(['nope'], { stdout: () => {}, stderr: e.write, fetchImpl: fakeFetch(calls) }), 2)
  assert.match(e.text, /未知子命令：nope/)
  assert.equal(calls.length, 0)
})

await test('5. 缺参数退 2 且不调 fetch（只读 search / 写 later-add）', async () => {
  const calls = []
  let e = buf()
  assert.equal(await runCli(['search'], { stdout: () => {}, stderr: e.write, fetchImpl: fakeFetch(calls) }), 2)
  assert.match(e.text, /缺参数 <keyword>/)
  e = buf()
  assert.equal(await runCli(['later-add', '--go'], { stdout: () => {}, stderr: e.write, fetchImpl: fakeFetch(calls) }), 2)
  assert.match(e.text, /缺参数 <bvid>/)
  assert.equal(calls.length, 0)
})

await test('6. 写闸：缺 --dry/--go 退 2，两者都带给退 2，均不调 fetch', async () => {
  const calls = []
  for (const argv of [['later-add', 'BV1xx411c7xx'], ['later-add', 'BV1xx411c7xx', '--dry', '--go']]) {
    const e = buf()
    assert.equal(await runCli(argv, { stdout: () => {}, stderr: e.write, fetchImpl: fakeFetch(calls) }), 2)
    assert.match(e.text, /必须二选一/)
  }
  assert.equal(calls.length, 0)
  assert.equal(checkWriteGate(findSub('later-add'), { flags: { dry: true } }).dry, true)
  assert.equal(checkWriteGate(findSub('later-add'), { flags: { go: true } }).dry, false)
  assert.equal(checkWriteGate(findSub('status'), { flags: {} }).ok, true)
})

await test('7. --dry 只打计划不调 fetch；--go 真的 POST', async () => {
  const calls = []
  const o = buf(), e = buf()
  const code = await runCli(['later-add', 'BV1xx411c7xx', '--dry', '--title=标题'], { stdout: o.write, stderr: e.write, fetchImpl: fakeFetch(calls) })
  assert.equal(code, 0)
  assert.equal(calls.length, 0)
  const plan = JSON.parse(o.text)
  assert.equal(plan.dryRun, true)
  assert.equal(plan.method, 'POST')
  assert.equal(plan.url, DEFAULT_BASE + '/later/add')
  assert.deepEqual(plan.body, { bvid: 'BV1xx411c7xx', title: '标题' })

  const o2 = buf()
  const code2 = await runCli(['later-add', 'BV1xx411c7xx', '--go', '--title=标题'], { stdout: o2.write, stderr: e.write, fetchImpl: fakeFetch(calls) })
  assert.equal(code2, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, DEFAULT_BASE + '/later/add')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { bvid: 'BV1xx411c7xx', title: '标题' })
  assert.equal(calls[0].init.headers['content-type'], 'application/json')
})

await test('8. 只读 GET 拼查询串；POST /op 带 op + 参数', async () => {
  const calls = []
  const o = buf()
  assert.equal(await runCli(['feed', '--page=2', '--count=5'], { stdout: o.write, stderr: () => {}, fetchImpl: fakeFetch(calls) }), 0)
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].url, DEFAULT_BASE + '/feed?page=2&count=5')
  assert.equal(calls[0].init.body, undefined)

  const calls2 = []
  assert.equal(await runCli(['search', '猫'], { stdout: () => {}, stderr: () => {}, fetchImpl: fakeFetch(calls2) }), 0)
  assert.equal(calls2[0].url, DEFAULT_BASE + '/op')
  assert.deepEqual(JSON.parse(calls2[0].init.body), { op: 'bili_search', keyword: '猫' })
  const calls3 = []
  await runCli(['comments', 'BV1xx411c7xx', '--sort=hot'], { stdout: () => {}, stderr: () => {}, fetchImpl: fakeFetch(calls3) })
  assert.deepEqual(JSON.parse(calls3[0].init.body), { op: 'bili_comments', bvid: 'BV1xx411c7xx', sort: 'hot' })
})

await test('9. --base / env BILI_ONE_BASE 覆盖；尾斜杠去掉', async () => {
  const b = buildRequest('status', { flags: {} }, { base: 'http://x:1/api/b/' })
  assert.equal(b.ok, true)
  assert.equal(b.url, 'http://x:1/api/b/status')
  const calls = []
  await runCli(['status'], { stdout: () => {}, stderr: () => {}, fetchImpl: fakeFetch(calls), env: { BILI_ONE_BASE: 'http://y:2/base' } })
  assert.equal(calls[0].url, 'http://y:2/base/status')
  const calls2 = []
  await runCli(['status', '--base=http://z:3'], { stdout: () => {}, stderr: () => {}, fetchImpl: fakeFetch(calls2), env: { BILI_ONE_BASE: 'http://y:2/base' } })
  assert.equal(calls2[0].url, 'http://z:3/status')
})

await test('10. --body JSON 合并 + 非法/非对象 JSON 退 2', async () => {
  const b = buildRequest('later-add', { pos: ['BV1xx411c7xx'], flags: { go: true, body: '{"title":"A","extra":1}' } })
  assert.equal(b.ok, true)
  assert.deepEqual(b.body, { bvid: 'BV1xx411c7xx', title: 'A', extra: 1 })
  assert.equal(buildRequest('later-add', { pos: ['BV1'], flags: { go: true, body: '{bad' } }).ok, false)
  assert.equal(buildRequest('later-add', { pos: ['BV1'], flags: { go: true, body: '[1,2]' } }).ok, false)
  assert.equal(buildRequest('later-add', { pos: ['BV1'], flags: { go: true, body: true } }).ok, false)
  const e = buf()
  assert.equal(await runCli(['later-add', 'BV1', '--dry', '--body={bad'], { stdout: () => {}, stderr: e.write, fetchImpl: async () => { throw new Error('no') } }), 2)
  assert.match(e.text, /不是合法 JSON/)
})

await test('11. fetch 抛错退 1；HTTP>=400 退 1', async () => {
  const e = buf()
  const c1 = await runCli(['status'], { stdout: () => {}, stderr: e.write, fetchImpl: async () => { throw new Error('conn refused') } })
  assert.equal(c1, 1)
  assert.match(e.text, /请求失败：conn refused/)
  const e2 = buf()
  const c2 = await runCli(['status'], { stdout: () => {}, stderr: e2.write, fetchImpl: async () => ({ status: 500, text: async () => '{"ok":false}' }) })
  assert.equal(c2, 1)
  assert.match(e2.text, /HTTP 500/)
  assert.equal(await runCli(['status'], { stdout: () => {}, stderr: () => {}, fetchImpl: async () => ({ status: 404, text: async () => 'not found' }) }), 1)
})

await test('12. --json 输出单行 JSON；非 JSON 响应当文本', async () => {
  const o = buf()
  await runCli(['status', '--json'], { stdout: o.write, stderr: () => {}, fetchImpl: async () => ({ status: 200, text: async () => '{"ok":true,"a":1}' }) })
  assert.equal(o.text.trim(), '{"ok":true,"a":1}')
  const o2 = buf()
  await runCli(['status'], { stdout: o2.write, stderr: () => {}, fetchImpl: async () => ({ status: 200, text: async () => 'plain' }) })
  assert.equal(o2.text.trim(), 'plain')
})

await test('13. 接线：CLI 用到的每条路由都在 index.js 里注册', () => {
  const routes = [
    ['GET', '/status'], ['GET', '/me'], ['GET', '/config'], ['GET', '/feed'], ['GET', '/history'], ['GET', '/later'],
    ['GET', '/usage'], ['GET', '/ignored'], ['POST', '/op'], ['POST', '/later/add'], ['POST', '/later/done'],
    ['POST', '/later/remove'], ['POST', '/likes/undo'], ['POST', '/ignored/add'], ['POST', '/ignored/delete'],
    ['POST', '/config'], ['POST', '/probe/ask'], ['POST', '/probe/answer'], ['POST', '/evidence-letter'], ['POST', '/batch-reply'],
  ]
  for (const [m, p] of routes) {
    assert.ok(IDX.includes(`'${m} ${p}': route('${m}', '${p}'`), `route ${m} ${p} 未注册`)
  }
  assert.ok(IDX.includes("'POST /op'") && IDX.includes('OP_HTTP'), 'OP_HTTP 白名单在')
  for (const op of ['bili_search', 'bili_comments', 'bili_subtitle', 'bili_asr', 'bili_ocr', 'bili_danmaku', 'bili_dynamics', 'bili_article']) {
    assert.ok(IDX.includes(op), op + ' 在 index.js')
  }
})

await test('14. scripts/bili-cli.mjs 存在、有 shebang、引用 runCli', () => {
  assert.ok(existsSync(SCRIPT))
  const src = readFileSync(SCRIPT, 'utf8')
  assert.ok(src.startsWith('#!/usr/bin/env node'))
  assert.ok(src.includes("from '../lib/cli.mjs'"))
  assert.ok(src.includes('runCli'))
  assert.ok(src.includes('process.exitCode'))
})

await test('15. 真跑脚本：help 退 0 / 未知命令退 2 / 写子命令缺闸退 2', () => {
  const h = spawnSync(process.execPath, [SCRIPT, 'help'], { encoding: 'utf8' })
  assert.equal(h.status, 0)
  assert.match(h.stdout, /16 个 \/ 写子命令 11 个/)
  const u = spawnSync(process.execPath, [SCRIPT, 'nope'], { encoding: 'utf8' })
  assert.equal(u.status, 2)
  assert.match(u.stderr, /未知子命令/)
  const w = spawnSync(process.execPath, [SCRIPT, 'later-add', 'BV1xx411c7xx'], { encoding: 'utf8' })
  assert.equal(w.status, 2)
  assert.match(w.stderr, /必须二选一/)
  const d = spawnSync(process.execPath, [SCRIPT, 'later-add', 'BV1xx411c7xx', '--dry'], { encoding: 'utf8' })
  assert.equal(d.status, 0)
  assert.equal(JSON.parse(d.stdout).dryRun, true)
})

const pass = results.filter((r) => r[0] === 'ok').length
const fail = results.length - pass
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exitCode = 1
