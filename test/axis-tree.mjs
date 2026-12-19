import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AXIS_TREE, AXIS_BASE, SYNONYMS, FALLBACK, mergeNode, nodeFor, makeAxisTreeStore,
} from '../lib/axis-tree.mjs'
import { AXIS_PRESETS } from '../lib/axis-presets.mjs'
import { rankCandidates } from '../lib/pool.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const indexSrc = readFileSync(join(root, 'index.js'), 'utf8')
const discSrc = readFileSync(join(root, 'lib/ops/discover.mjs'), 'utf8')
const poolSrc = readFileSync(join(root, 'lib/pool.mjs'), 'utf8')

const tmpStore = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-axistree-'))
  return { dir, file: join(dir, 'axis-tree.json'), make: () => makeAxisTreeStore({ file: join(dir, 'axis-tree.json') }) }
}

test('出厂树：30 个分区预设 + 4 根手写 = 34 根；同名以手写为准', () => {
  assert.equal(Object.keys(AXIS_PRESETS).length, 30)
  assert.deepEqual(Object.keys(AXIS_TREE), ['deepseek', '时政', '科技测评', '健身教程'])
  assert.equal(Object.keys(AXIS_BASE).length, 34)
  assert.equal(AXIS_BASE.deepseek, AXIS_TREE.deepseek)
  assert.deepEqual(AXIS_BASE.deepseek.search, ['deepseek', 'dsh', '深度求索'])
  assert.deepEqual(AXIS_BASE.时政.subs[0], { name: '中东', terms: ['以色列', '哈马斯', '伊朗', '中东', '加沙'] })
})

test('没定义的轴走 FALLBACK：轴词 + 同义词（deepseek / 时政 / 科技测评 / 健身教程）', () => {
  const n = FALLBACK('deepseek')
  assert.deepEqual(n.search, ['deepseek', 'dsh', '深度求索', 'deepseek harness'])
  assert.deepEqual(n.groups, [n.search])
  assert.deepEqual(n.subs, [])
  const unk = FALLBACK('随便一个没见过的轴')
  assert.deepEqual(unk.search, ['随便一个没见过的轴'])
  assert.deepEqual(nodeFor('随便一个没见过的轴'), unk)
  assert.ok(SYNONYMS.deepseek.includes('深度求索'))
})

test('mergeNode：search 追加去重、第一组追加、同名子簇 terms 合并、cats/none 追加', () => {
  const base = { search: ['a', 'b'], groups: [['a'], ['x']], subs: [{ name: 'S', terms: ['t1'] }], cats: ['c1'], none: ['n1'] }
  const add = { search: ['b', 'c'], groups: [['b'], ['y']], subs: [{ name: 'S', terms: ['t2', 't1'] }, { name: 'T', terms: ['t3'] }], cats: ['c2'], none: ['n2'] }
  const m = mergeNode(base, add)
  assert.deepEqual(m.search, ['a', 'b', 'c'])
  assert.deepEqual(m.groups, [['a', 'b'], ['x']])
  assert.deepEqual(m.subs, [{ name: 'S', terms: ['t1', 't2'] }, { name: 'T', terms: ['t3'] }])
  assert.deepEqual(m.cats, ['c1', 'c2'])
  assert.deepEqual(m.none, ['n1', 'n2'])
  // 不改原对象
  assert.deepEqual(base.search, ['a', 'b'])
  assert.deepEqual(base.subs, [{ name: 'S', terms: ['t1'] }])
})

test('nodeFor：用户增量叠加到内置；无用户树时直接给内置', () => {
  const u = { 时政: { subs: [{ name: '亚洲', terms: ['日本', '韩国'] }] } }
  const n = nodeFor('时政', u)
  assert.ok(n.subs.some((s) => s.name === '亚洲' && s.terms.includes('日本')))
  assert.ok(n.subs.some((s) => s.name === '中东'))
  assert.equal(n.search.includes('时政'), true)
  const same = nodeFor('时政')
  assert.equal(same.subs.some((s) => s.name === '亚洲'), false)
})

test('edit 参数校验：缺 axis / 缺名字词 / 缺 word / 不认识的动作', () => {
  const { make } = tmpStore()
  const s = make()
  assert.deepEqual(s.edit('', 'addSub', { name: 'x', terms: ['y'] }), { ok: false, error: '缺 axis' })
  assert.deepEqual(s.edit('deepseek', 'addSub', { name: 'x', terms: [] }), { ok: false, error: '子簇要名字和词' })
  assert.deepEqual(s.edit('deepseek', 'addSub', { name: '', terms: ['y'] }), { ok: false, error: '子簇要名字和词' })
  assert.deepEqual(s.edit('deepseek', 'delSub', {}), { ok: false, error: '缺 name' })
  assert.deepEqual(s.edit('deepseek', 'addSearch', {}), { ok: false, error: '缺 word' })
  assert.deepEqual(s.edit('deepseek', 'delSearch', {}), { ok: false, error: '缺 word' })
  assert.deepEqual(s.edit('deepseek', 'frobnicate', {}), { ok: false, error: '不认识的动作：frobnicate' })
  assert.deepEqual(s.getUser(), {})
})

test('edit addSub：同名合并去重；新轴新建；term 上限 8、名字截 24 字', () => {
  const { make } = tmpStore()
  const s = make()
  const r1 = s.edit('deepseek', 'addSub', { name: '插件', terms: ['dsh 插件', 'dsh 插件', 'bili'] })
  assert.equal(r1.ok, true)
  assert.deepEqual(r1.node.subs.find((x) => x.name === '插件').terms, ['dsh 插件', 'bili'])
  const r2 = s.edit('deepseek', 'addSub', { name: '插件', terms: ['bili', 'skill'] })
  assert.deepEqual(r2.node.subs.find((x) => x.name === '插件').terms, ['dsh 插件', 'bili', 'skill'])
  const r3 = s.edit('我自建的轴', 'addSub', { name: 'x', terms: ['1','2','3','4','5','6','7','8','9','10'] })
  assert.equal(r3.ok, true)
  assert.equal(r3.node.subs[0].terms.length, 8)
  const r4 = s.edit('deepseek', 'addSub', { name: '一二三四五六七八九十一二三四五六七八九十一二三四五六', terms: ['t'] })
  assert.equal(r4.ok, true)
  assert.equal(r4.node.subs.find((x) => x.name.length === 24).name.length, 24)
})

test('edit delSub：删掉用户子簇；内置子簇仍保留（用户树只存增量）', () => {
  const { make } = tmpStore()
  const s = make()
  s.edit('时政', 'addSub', { name: '非洲', terms: ['非洲'] })
  const r = s.edit('时政', 'delSub', { name: '非洲' })
  assert.equal(r.ok, true)
  assert.equal(r.node.subs.some((x) => x.name === '非洲'), false)
  assert.equal(r.node.subs.some((x) => x.name === '中东'), true)
  const d = s.edit('时政', 'delSub', { name: '中东' })
  assert.equal(d.ok, true)
  assert.equal(d.node.subs.some((x) => x.name === '中东'), true) // 内置删不掉，只能 reset 增量
})

test('edit addSearch / delSearch 去重并可删回；上限 20', () => {
  const { make } = tmpStore()
  const s = make()
  s.edit('deepseek', 'addSearch', { word: 'dsh 插件' })
  s.edit('deepseek', 'addSearch', { word: 'dsh 插件' })
  let n = s.nodeFor('deepseek')
  assert.equal(n.search.filter((w) => w === 'dsh 插件').length, 1)
  s.edit('deepseek', 'delSearch', { word: 'dsh 插件' })
  n = s.nodeFor('deepseek')
  assert.equal(n.search.includes('dsh 插件'), false)
  for (let i = 0; i < 30; i++) s.edit('deepseek', 'addSearch', { word: 'w' + i })
  assert.equal(s.getUser().deepseek.search.length, 20)
})

test('edit reset：清掉该轴的用户增量，回到内置', () => {
  const { make } = tmpStore()
  const s = make()
  s.edit('deepseek', 'addSub', { name: '临时', terms: ['tmp'] })
  assert.deepEqual(s.list().user, ['deepseek'])
  const r = s.edit('deepseek', 'reset')
  assert.equal(r.ok, true)
  assert.equal(r.node.subs.some((x) => x.name === '临时'), false)
  assert.deepEqual(s.getUser(), {})
  assert.deepEqual(s.list().user, [])
})

test('用户树只存增量：文件里不写内置轴，重新打开能读回', () => {
  const { file, dir } = tmpStore()
  const s1 = makeAxisTreeStore({ file })
  s1.edit('时政', 'addSub', { name: '非洲', terms: ['非洲', '埃及'] })
  assert.equal(existsSync(file), true)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(raw), ['时政'])
  assert.deepEqual(raw.时政, { subs: [{ name: '非洲', terms: ['非洲', '埃及'] }], search: [] })
  const s2 = makeAxisTreeStore({ file })
  const n = s2.nodeFor('时政')
  assert.ok(n.subs.some((x) => x.name === '非洲'))
  assert.equal(Object.keys(s2.getUser()).includes('deepseek'), false)
  rmSync(dir, { recursive: true, force: true })
})

test('list：axes = 内置 + 用户轴 + extra 合并去重；presets 只列内置', () => {
  const { make } = tmpStore()
  const s = make()
  s.edit('我的轴', 'addSearch', { word: 'x' })
  const l = s.list(['时政', '配置里的轴'])
  assert.equal(l.presets.length, 34)
  assert.equal(l.axes.includes('我的轴'), true)
  assert.equal(l.axes.includes('配置里的轴'), true)
  assert.equal(l.axes.filter((a) => a === '时政').length, 1)
  assert.deepEqual(l.user, ['我的轴'])
})

test('reset(axis) 单轴清；无 file 时不报错（save 返回 false）', () => {
  const s = makeAxisTreeStore({})
  s.edit('deepseek', 'addSearch', { word: 'x' })
  assert.deepEqual(s.getUser().deepseek, { subs: [], search: ['x'] })
  assert.equal(s.save(), false)
  assert.equal(s.reset('deepseek').ok, true)
  assert.deepEqual(s.getUser(), {})
  assert.equal(s.reset('').ok, false)
})

test('坏文件当空树，不抛', () => {
  const { dir, file } = tmpStore()
  writeFileSync(file, '{not json', 'utf8')
  const s = makeAxisTreeStore({ file })
  assert.deepEqual(s.getUser(), {})
  assert.ok(s.nodeFor('deepseek').search.includes('deepseek'))
  rmSync(dir, { recursive: true, force: true })
})

test('接线：index.js 建店+GET/POST /tree+discover 传 axisNode；discover/pool 吃节点对象', () => {
  assert.match(indexSrc, /import \{ makeAxisTreeStore, AXIS_BASE \} from '\.\/lib\/axis-tree\.mjs'/)
  assert.match(indexSrc, /const axisTreeStore = makeAxisTreeStore\(\{ file: join\(paths\.dir, 'axis-tree\.json'\) \}\)/)
  assert.match(indexSrc, /axisNode: \(w\) => axisTreeStore\.nodeFor\(w\)/)
  assert.match(indexSrc, /'GET \/tree': route\('GET', '\/tree'/)
  assert.match(indexSrc, /'POST \/tree': route\('POST', '\/tree'/)
  assert.match(discSrc, /axisNode/)
  assert.match(discSrc, /\.map\(\(w\) => \(typeof axisNode === 'function' \? axisNode\(w\) : w\)\)/)
  assert.match(poolSrc, /Array\.isArray\(x\.search\) \? x : buildAxis\(x\)/)
})

test('rankCandidates 用轴树节点与用字符串结果一致，且用户子簇能加 fit', () => {
  const now = Date.now() / 1000
  const mk = (title, tags) => ({ bvid: 'BV' + title.length, title, tags, pubdate: now - 3600, stat: { view: 1000, like: 80, coin: 20, favorite: 10, danmaku: 5 } })
  const items = [mk('deepseek 深度求索 dsh 插件开发', ['deepseek']), mk('完全无关的烹饪视频', ['美食'])]
  const a = rankCandidates(items.map((x) => ({ ...x })), { interests: ['deepseek'] })
  const b = rankCandidates(items.map((x) => ({ ...x })), { interests: [nodeFor('deepseek')] })
  assert.deepEqual(a.map((x) => x._score), b.map((x) => x._score))
  assert.ok(b[0]._why.fit > b[1]._why.fit)
  const node = nodeFor('deepseek', { deepseek: { subs: [{ name: '插件', terms: ['插件开发'] }] } })
  assert.ok(node.subs.some((x) => x.name === '插件'))
})
