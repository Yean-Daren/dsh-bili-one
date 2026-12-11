/**
 * test/box-trim.mjs —— 收窄接在箱子上的活体测试
 * ============================================================================
 * lib/trim.mjs 的单元测试只证明「函数本身对」，证明不了「真的接上了」。
 * 这里建一只真箱子、塞一个会回 2 万字的格子，走 toolSpec().execute() 那条真路径，
 * 看模型拿到的到底是全量还是收窄后的那一小坨。
 *
 * 三个必须守住的不变量：
 *   ① 小结果原样回去 —— 收窄不能顺手改掉正常返回的形状
 *   ② 大结果被收窄，且明确告诉模型「原文存哪了」，不是静默截断
 *   ③ trim 缺省（宿主没配）时一律放行 —— 收窄是可选优化，不能变成硬依赖
 * ============================================================================
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createBox } from '../box/registry.mjs'

const tmpDir = () => {
  const d = `${process.env.TEMP || process.env.TMPDIR || '/tmp'}/box-trim-${Date.now()}-${Math.random().toString(36).slice(2)}`
  return d
}

function mk(dir) {
  const box = createBox({
    log: () => {},
    safe: (v) => JSON.parse(JSON.stringify(v)),
    trim: dir ? { dir, cap: 2000, head: 500 } : null,
  })
  box.add({
    name: 'small',
    description: '回一个小对象',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, rows: [1, 2, 3] }),
  })
  box.add({
    name: 'huge',
    description: '回一个两万字的大对象',
    parameters: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, rows: Array.from({ length: 800 }, (_, i) => ({ i, title: '标题'.repeat(20) })) }),
  })
  return box
}

const call = async (box, op) => {
  // parameters 是平铺 property map，op 就在这上面；枚举全写在 description 里，
  // 所以这里不查 enum，直接打进去 —— 走的是宿主真实调用那条路径。
  const spec = box.toolSpec()
  assert.ok(spec.parameters.op, '门面上必须有一个 op 参数')
  return spec.execute({ op }, {})
}

test('小结果原样返回，不被包一层收窄外壳', async () => {
  const box = mk(tmpDir())
  const r = await call(box, 'small')
  assert.equal(r.ok, true)
  assert.deepEqual(r.rows, [1, 2, 3])
  assert.equal(r.truncated, undefined)
})

test('大结果被收窄，并给出全文路径', async () => {
  const dir = tmpDir()
  const box = mk(dir)
  const r = await call(box, 'huge')
  assert.equal(r.truncated, true, '应该标记被收窄')
  assert.ok(r.originalLength > 20000, `原长应是真长度，实际 ${r.originalLength}`)
  assert.ok(typeof r.fullTextFile === 'string' && r.fullTextFile.length > 0, '必须给出落盘路径')
  assert.ok(!Array.isArray(r.rows), 'JSON 超长时不该把半截 rows 塞回去')
  // 中文键等于让调用方 data.xxx 取到 undefined —— 静默失配，必须钉死
  for (const k of ['被收窄', '原文长度', '全文已存', '说明']) {
    assert.equal(r[k], undefined, `不该再有中文键「${k}」，程序按英文键取值`)
  }
})

test('trim 没配时一律放行（收窄是可选项，不是硬依赖）', async () => {
  const box = mk(null)
  const r = await call(box, 'huge')
  assert.equal(r.truncated, undefined)
  assert.equal(r.rows.length, 800, '没配 trim 就该拿全量')
})

test('op 不存在时走兜底提示，不炸', async () => {
  const box = mk(tmpDir())
  const spec = box.toolSpec()
  const r = await spec.execute({ op: '__没有这个__' }, {})
  assert.equal(r.ok, false)
})
