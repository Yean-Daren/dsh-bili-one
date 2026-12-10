/** measure-face.mjs —— 门面常驻成本量测（不调任何真能力，纯静态） */
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname ?? '.', '..')
const mod = await import(pathToFileURL(resolve(ROOT, 'index.js')).href)

let boxDef = null
const ctx = {
  settings: { get: () => undefined },
  get: () => undefined,
  agents: { currentInitiator: () => undefined },
  webServer: { register: () => {} },
  tools: { register: (d) => { boxDef = d } },
  effect: () => () => {},
  subagents: undefined,
  log: (m) => console.log('[log]', m),
}
await mod.apply(ctx, {})

const desc = String(boxDef.description ?? '')
const rawParams = boxDef.parameters ?? {}
// 宿主 defineTool 会把 parameters 包成 JSON-Schema 外壳 {type,properties,required}
const params = rawParams.properties ?? rawParams
const paramChars = Object.values(params).reduce((n, p) => n + String(p?.description ?? '').length, 0)
const opChars = String(params.op?.description ?? '').length

console.log('=== 常驻 ===')
console.log('外壳键:', Object.keys(rawParams), '| 真实参数数:', Object.keys(params).length)
console.log(JSON.stringify({
  工具描述字符: [...desc].length,
  参数个数: Object.keys(params).length,
  参数字符: paramChars,
  op参数字符: opChars,
  合计字符: [...desc].length + paramChars,
}, null, 2))

const all = await boxDef.execute({ op: 'help' }, {})
const drawers = Object.keys(all['抽屉'] ?? {})
const allLen = JSON.stringify(all).length
const pick = drawers[0]
const one = await boxDef.execute({ op: 'help', drawer: pick }, {})
console.log('=== help ===')
console.log(JSON.stringify({
  op总数: all['op 数量'],
  抽屉数: drawers.length,
  help全量字符: allLen,
  示例抽屉: pick,
  单抽屉字符: JSON.stringify(one).length,
}, null, 2))

const bad = await boxDef.execute({ op: 'serch' }, {})
console.log('=== 打错 op ===')
console.log(JSON.stringify(bad, null, 2).slice(0, 900))

const badDrawer = await boxDef.execute({ op: 'help', drawer: '不存在' }, {})
console.log('=== 打错抽屉 ===')
console.log(JSON.stringify(badDrawer).slice(0, 300))

process.exit(0)
