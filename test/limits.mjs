import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampArgs, SIZE_PARAMS } from '../lib/limits.mjs'

// 四档默认：page 100 / media 60 / list 5000 / pages 10；search 类 limit 顶 50。
// 页码（page/pn）永不 clamp；表未命中不拦；非正数不拦；cfg.limits 覆盖默认。

test('四档边界：压回上限并带 clamped 记录', () => {
  let r = clampArgs('bili_comments', { limit: 300 }, {})
  assert.equal(r.args.limit, 100)
  assert.deepEqual(r.clamped, [{ key: 'limit', from: 300, to: 100 }])

  r = clampArgs('bili_comments', { num: 101 }, {})
  assert.equal(r.args.num, 100)

  r = clampArgs('bili_watch', { frames: 61 }, {})
  assert.equal(r.args.frames, 60)

  r = clampArgs('bili_zone', { size: 5001 }, {})
  assert.equal(r.args.size, 5000)

  r = clampArgs('bili_x', { pages: 11 }, {})
  assert.equal(r.args.pages, 10)
})

test('压在档位以内不拦（clamped 为空数组，字段形状约定）', () => {
  const r = clampArgs('bili_comments', { limit: 100 }, {})
  assert.equal(r.args.limit, 100)
  assert.deepEqual(r.clamped, [])
})

test('op 组覆盖：search 类 limit 顶 50（比 page 档 100 更严）', () => {
  const r = clampArgs('bili_search', { limit: 80 }, {})
  assert.equal(r.args.limit, 50)
  assert.deepEqual(r.clamped, [{ key: 'limit', from: 80, to: 50 }])
  // 同参数在非 search op 上仍按档位默认
  assert.equal(clampArgs('bili_comments', { limit: 80 }, {}).args.limit, 80)
})

test('未命中参数名不拦：page/pn 页码、foo 自造参数原样过', () => {
  const r = clampArgs('bili_hot', { page: 99999, pn: 99999, foo: 99999 }, {})
  assert.equal(r.args.page, 99999)
  assert.equal(r.args.pn, 99999)
  assert.equal(r.args.foo, 99999)
  assert.deepEqual(r.clamped, [])
})

test('非正数不拦：0/负数/字符串/NaN 是业务语义或格子自己的话术', () => {
  const r = clampArgs('bili_hot', { limit: 0, num: -5, count: 'abc', ps: NaN, top: null }, {})
  assert.deepEqual(r.args, { limit: 0, num: -5, count: 'abc', ps: NaN, top: null })
  assert.deepEqual(r.clamped, [])
})

test('cfg.limits 覆盖默认档位', () => {
  const r = clampArgs('bili_comments', { limit: 30 }, { limits: { page: 20 } })
  assert.equal(r.args.limit, 20)
  assert.deepEqual(r.clamped, [{ key: 'limit', from: 30, to: 20 }])
})

test('cfg 缺席/畸形不炸：null/undefined/无 limits 键都走默认', () => {
  assert.equal(clampArgs('bili_comments', { limit: 300 }, null).args.limit, 100)
  assert.equal(clampArgs('bili_comments', { limit: 300 }, undefined).args.limit, 100)
  assert.equal(clampArgs('bili_comments', { limit: 300 }, {}).args.limit, 100)
  assert.equal(clampArgs('bili_comments', { limit: 300 }, 'junk').args.limit, 100)
})

test('args 空值不炸', () => {
  assert.deepEqual(clampArgs('bili_comments', null, {}).clamped, [])
  assert.deepEqual(clampArgs('bili_comments', undefined, {}).clamped, [])
  assert.deepEqual(clampArgs('bili_comments', 'junk', {}).clamped, [])
})

test('多参数同次压回，clamped 按参数名序', () => {
  const r = clampArgs('bili_comments', { limit: 300, pages: 99, frames: 70 }, {})
  assert.deepEqual(r.args, { limit: 100, pages: 10, frames: 60 })
  assert.deepEqual(r.clamped, [
    { key: 'limit', from: 300, to: 100 },
    { key: 'pages', from: 99, to: 10 },
    { key: 'frames', from: 70, to: 60 },
  ])
})

test('原入参对象不被改写（返回浅拷贝）', () => {
  const src = { limit: 300 }
  clampArgs('bili_comments', src, {})
  assert.equal(src.limit, 300)
})

test('SIZE_PARAMS 名单形状（接线方对齐用）', () => {
  assert.ok(SIZE_PARAMS.has('limit'))
  assert.ok(SIZE_PARAMS.has('pages'))
  assert.ok(!SIZE_PARAMS.has('page'))
  assert.ok(!SIZE_PARAMS.has('pn'))
})
