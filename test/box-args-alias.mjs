/**
 * test/box-args-alias.mjs —— 参数名等价归一的活体测试
 * ============================================================================
 * 背景：68 个格子里，20 个参数名用 snake（room_id / until_offline / max_items /
 * judge_sec …），其余全 camel。声明表只写其中一边，「未知参数」拦截会把另一边
 * 直接拒掉 —— 模型记不住哪格用哪种风格，这不是安全，是使用成本。
 *
 * 四条必须守住的不变量：
 *   ① 声明 snake、调用给 camel → 值要送到 snake 上
 *   ② 声明 camel、调用给 snake → 反过来也要通
 *   ③ 两个都给 → 以声明过的那一个为准，别名绝不能覆盖调用方显式给的值
 *   ④ 完全不认识的参数 → 仍然被拒；归一不能把「未知参数拒绝」变成「什么都收」
 * ============================================================================
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createBox } from '../box/registry.mjs'

function mk(props) {
  const seen = []
  const box = createBox({
    log: () => {},
    safe: (v) => JSON.parse(JSON.stringify(v)),
    trim: null,
  })
  box.add({
    name: 'alias',
    description: '记录收到的参数',
    // 箱子的 parameters 是「平铺 property map」（registry.mjs:304-308 注释），
    // 不是 JSON-Schema 包装 —— 包一层会被当成名叫 type/properties 的参数。
    parameters: props,
    execute: async (args) => {
      seen.push(args)
      return { ok: true, got: args }
    },
  })
  return { box, seen }
}

const run = (box, args) => box.toolSpec().execute({ op: 'alias', ...args }, {})

test('声明 snake_case、调用给 camelCase → 值送到 snake_case', async () => {
  const { box, seen } = mk({ room_id: { type: 'string' } })
  await run(box, { roomId: '7734200' })
  assert.equal(seen[0].room_id, '7734200', 'camel 进来的值要落到声明的 snake 键上')
  assert.equal(seen[0].roomId, undefined, '别名键不该继续存在')
})

test('声明 camelCase、调用给 snake_case → 反向同样通', async () => {
  const { box, seen } = mk({ judgeSec: { type: 'number' } })
  await run(box, { judge_sec: 45 })
  assert.equal(seen[0].judgeSec, 45)
  assert.equal(seen[0].judge_sec, undefined)
})

test('两个都给 → 明确报错，不静默挑一个', async () => {
  const { box, seen } = mk({ max_items: { type: 'number' } })
  const r = await run(box, { max_items: 20, maxItems: 99 })
  // 同义参数同时出现是调用方歧义：挑一个用会把「你以为设了、其实没设」这类
  // 静默降级重新引进来（R26 拦的正是这个）。所以这里必须是显式拒绝。
  assert.equal(r.ok, false)
  assert.equal(r.code, 'BAD_PARAM')
  assert.match(r.why, /maxItems/)
  assert.equal(seen.length, 0, '拒绝时不该进 execute')
})

test('完全不认识的参数仍然被拒 —— 归一不等于放行任意键', async () => {
  const { box, seen } = mk({ room_id: { type: 'string' } })
  const r = await run(box, { totallyUnknownKey: 'x' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'BAD_PARAM')
  assert.match(r.why, /totallyUnknownKey|不收参数/)
  assert.equal(seen.length, 0, '未知参数不该进 execute')
})
