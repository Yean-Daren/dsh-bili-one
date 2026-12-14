/**
 * bili_dynamics（动态流）测试：slimDynamics 纯函数 + 接线断言。
 * 背景：2026-12-14 加装，api.polymer.bilibili.com 在本机已 NXDOMAIN，
 * 已把 lib/bili.mjs 的 myDynamics 换到 api.bilibili.com 同路径（带 cookie 实测 code 0）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { slimDynamics } from '../lib/bili.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('slimDynamics：视频投稿（MAJOR_TYPE_ARCHIVE）压出 archive 与 stat', () => {
  const data = {
    has_more: true,
    offset: '1061618179316383745',
    total: 12,
    items: [{
      id_str: '1214566641948426272',
      type: 'DYNAMIC_TYPE_AV',
      modules: {
        module_author: { mid: 1082891594, name: '叶谙大人', pub_ts: 1781626733, pub_time: '6月17日' },
        module_dynamic: {
          desc: { text: '这条不错' },
          major: {
            type: 'MAJOR_TYPE_ARCHIVE',
            archive: { bvid: 'BV1YsjG6aEwZ', aid: '116760682434655', title: '和盆友玩雨世界？！', desc: '', duration_text: '03:21' },
          },
        },
        module_stat: { like: { count: 7 }, comment: { count: 2 }, forward: { count: 1 } },
      },
    }],
  }
  const s = slimDynamics(data)
  assert.equal(s.items.length, 1)
  assert.equal(s.has_more, true)
  assert.equal(s.offset, '1061618179316383745')
  assert.equal(s.total, 12)
  const it = s.items[0]
  assert.equal(it.id, '1214566641948426272')
  assert.equal(it.type, 'DYNAMIC_TYPE_AV')
  assert.equal(it.author.mid, '1082891594')
  assert.equal(it.author.name, '叶谙大人')
  assert.equal(it.text, '这条不错')
  assert.equal(it.major, 'MAJOR_TYPE_ARCHIVE')
  assert.equal(it.archive.bvid, 'BV1YsjG6aEwZ')
  assert.equal(it.archive.title, '和盆友玩雨世界？！')
  assert.deepEqual(it.stat, { like: 7, comment: 2, forward: 1 })
})

test('slimDynamics：图文（MAJOR_TYPE_OPUS）用 opus.summary/pics，不丢字', () => {
  const data = {
    items: [{
      id_str: '1271613333857894401',
      type: 'DYNAMIC_TYPE_DRAW',
      modules: {
        module_author: { mid: '1082891594', name: '叶谙大人', pub_ts: 1, pub_time: '' },
        module_dynamic: {
          desc: { text: '' },
          major: {
            type: 'MAJOR_TYPE_OPUS',
            opus: { title: '自测', summary: { text: '工具箱自测：配一张自己截的封面。' }, pics: [{ url: 'http://i0.hdslb.com/a.jpg' }] },
          },
        },
      },
    }],
  }
  const it = slimDynamics(data).items[0]
  assert.equal(it.text, '工具箱自测：配一张自己截的封面。')
  assert.equal(it.title, '自测')
  assert.deepEqual(it.pics, ['http://i0.hdslb.com/a.jpg'])
  assert.equal(it.major, 'MAJOR_TYPE_OPUS')
})

test('slimDynamics：空数据/缺字段不炸', () => {
  const a = slimDynamics(null)
  assert.deepEqual(a, { items: [], has_more: false, offset: '', total: 0 })
  const b = slimDynamics({ items: [{}] })
  assert.equal(b.items.length, 1)
  assert.equal(b.items[0].id, '')
  assert.deepEqual(b.items[0].stat, { like: 0, comment: 0, forward: 0 })
})

test('接线：index.js 注册了 bili_dynamics 且进了 OP_HTTP 白名单', () => {
  const s = read('index.js')
  assert.ok(/name:\s*'bili_dynamics'/.test(s), 'bili_dynamics 工具没注册')
  const wl = s.slice(s.indexOf('const OP_HTTP'), s.indexOf('const OP_HTTP') + 3000)
  assert.ok(wl.includes("'bili_dynamics'"), 'OP_HTTP 白名单漏了 bili_dynamics')
})

test('接线：myDynamics 用的是 api.bilibili.com（polymer 域已死）', () => {
  const s = read('lib/bili.mjs')
  assert.ok(s.includes('api.bilibili.com/x/polymer/web-dynamic/v1/feed/space'), 'myDynamics 没换到 api.bilibili.com')
  assert.ok(!s.includes('`https://api.polymer.bilibili.com'), '还在用死域名')
})

test('接线：探活 SPEC 有 dynamics 条目、smoke 计数已跟着改', () => {
  const probe = read('scripts/tool-probe.mjs')
  assert.ok(/\{\s*op:\s*'dynamics'/.test(probe), 'tool-probe SPEC 缺 dynamics')
  assert.ok(!probe.slice(0, 300).includes('68 格'), 'tool-probe 头部计数没改')
  const smoke = read('test/smoke.mjs')
  assert.ok(/ops\.length !== \d+/.test(smoke), 'smoke 缺 op 数量断言')
  assert.ok(smoke.includes("'dynamics'"), 'smoke 的 must 列表缺 dynamics')
})
