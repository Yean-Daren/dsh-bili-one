/**
 * bili_article（专栏）测试：slimArticle / slimArticleList 纯函数 + 接线断言。
 * 背景：2026-12-14 加装。实测 api.bilibili.com/x/article/view?id=45123193（影视飓风）
 * code 0，content 是纯文本正文（2362 字）—— 不是 words（words 是字数）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { slimArticle, slimArticleList } from '../lib/bili.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('slimArticle：单篇压出标题/作者/统计/正文', () => {
  const data = {
    id: 45123193,
    title: '一个月38元值吗？Apple Creator Studio软件上手体验',
    summary: '摘要',
    author: { mid: 946974, name: '影视飓风' },
    stats: { view: 1936417, like: 9794, reply: 392, favorite: 496, coin: 72, share: 1, dislike: 0, dynamic: 0 },
    publish_time: 1769748398,
    content: '大家好我是大橙…',
    words: 2362,
  }
  const a = slimArticle(data)
  assert.equal(a.id, 45123193)
  assert.equal(a.title, '一个月38元值吗？Apple Creator Studio软件上手体验')
  assert.equal(a.author.mid, '946974')
  assert.equal(a.author.name, '影视飓风')
  assert.deepEqual(a.stats, { view: 1936417, like: 9794, reply: 392, favorite: 496, coin: 72, share: 1, dislike: 0, dynamic: 0 })
  assert.equal(a.publish_time, 1769748398)
  assert.equal(a.content, '大家好我是大橙…')
})

test('slimArticle：空数据/缺字段不炸', () => {
  const a = slimArticle(null)
  assert.equal(a.id, 0)
  assert.equal(a.title, '')
  assert.equal(a.content, '')
  assert.deepEqual(a.stats, { view: 0, like: 0, reply: 0, favorite: 0, coin: 0, share: 0, dislike: 0, dynamic: 0 })
})

test('slimArticleList：列表条目压出 id/title/author/stats 与分页壳', () => {
  const data = {
    count: 126, pn: 1, ps: 2,
    articles: [
      { id: 45123193, title: '第一篇', summary: 's1', author: { mid: 946974, name: '影视飓风' }, publish_time: 1769748398, stats: { view: 10, like: 2, reply: 1 } },
      {},
    ],
  }
  const l = slimArticleList(data)
  assert.equal(l.count, 126)
  assert.equal(l.pn, 1)
  assert.equal(l.ps, 2)
  assert.equal(l.articles.length, 2)
  assert.equal(l.articles[0].id, 45123193)
  assert.equal(l.articles[0].title, '第一篇')
  assert.equal(l.articles[0].author.name, '影视飓风')
  assert.deepEqual(l.articles[0].stats, { view: 10, like: 2, reply: 1 })
  assert.equal(l.articles[1].id, 0)
})

test('slimArticleList：空数据不炸', () => {
  const l = slimArticleList(null)
  assert.deepEqual(l, { articles: [], count: 0, pn: 1, ps: 0 })
})

test('接线：index.js 注册了 bili_article 且进了 OP_HTTP 白名单', () => {
  const s = read('index.js')
  assert.ok(/name:\s*'bili_article'/.test(s), 'bili_article 工具没注册')
  const wl = s.slice(s.indexOf('const OP_HTTP'), s.indexOf('const OP_HTTP') + 3000)
  assert.ok(wl.includes("'bili_article'"), 'OP_HTTP 白名单漏了 bili_article')
})

test('接线：articleDirect 用 api.bilibili.com/x/article/view，列表用 /x/space/article', () => {
  const s = read('lib/bili.mjs')
  assert.ok(s.includes('api.bilibili.com/x/article/view?id='), 'articleDirect URL 不对')
  assert.ok(s.includes('api.bilibili.com/x/space/article?'), 'articleListDirect URL 不对')
})

test('接线：OP_INFO 有 article、探活 SPEC 有 article 条目、smoke 计数已跟着改', () => {
  assert.ok(read('box/groups.mjs').includes('article:'), 'box/groups.mjs OP_INFO 缺 article')
  const probe = read('scripts/tool-probe.mjs')
  assert.ok(/\{\s*op:\s*'article'/.test(probe), 'tool-probe SPEC 缺 article')
  assert.ok(!probe.slice(0, 300).includes('69 格'), 'tool-probe 头部计数没改')
  const smoke = read('test/smoke.mjs')
  assert.ok(smoke.includes('ops.length !== 80'), 'smoke 的 op 数量断言没改 80')
})
