/**
 * test/ai-summary.mjs —— 官方 AI 总结：归一化 + 参数校验 + 错误分类
 * 不联网：api 用假对象。
 */
import { aiSummary, normalizeOutline, FINGERPRINT } from '../lib/ai-summary.mjs'

let pass = 0
let fail = 0
const t = (name, cond, extra) => {
  if (cond) { pass++; console.log(`  PASS ${name}`) }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`) }
}

const seen = { path: null, params: null }
const fakeApi = (reply) => ({ get: async (path, params) => {
  seen.path = path
  seen.params = params
  if (reply instanceof Error) throw reply
  return reply
} })

console.log('normalizeOutline')
t('空值 → []', normalizeOutline(null).length === 0 && normalizeOutline('x').length === 0)
t('正常段落', (() => {
  const o = normalizeOutline([{ title: '开头', part_outline: [{ timestamp: 0, content: '讲了个事' }] }])
  return o.length === 1 && o[0].title === '开头' && o[0].parts[0].at === 0 && o[0].parts[0].text === '讲了个事'
})(), JSON.stringify(normalizeOutline([{ title: 'a', part_outline: [{ timestamp: 5, content: 'b' }] }])))
t('兼容拼错的 partOutlne', normalizeOutline([{ title: 'x', partOutlne: [{ timestamp: 1, content: 'y' }] }])[0].parts.length === 1)
t('空 content 的条目被丢掉', normalizeOutline([{ title: 'x', part_outline: [{ timestamp: 1, content: '  ' }] }])[0].parts.length === 0)
t('全空的段落被丢掉', normalizeOutline([{ title: '', part_outline: [] }]).length === 0)
t('timestamp 转数字', normalizeOutline([{ title: 'x', part_outline: [{ timestamp: '42', content: 'y' }] }])[0].parts[0].at === 42)
t('缺 timestamp 当 0', normalizeOutline([{ title: 'x', part_outline: [{ content: 'y' }] }])[0].parts[0].at === 0)

console.log('参数校验（不打网络）')
await (async () => {
  const r = await aiSummary('not-a-bv', { cid: 1, upMid: 2, api: fakeApi({}) })
  t('坏 BV 号 → BAD_BVID', r.ok === false && r.code === 'BAD_BVID' && r.retryable === false)
  const r2 = await aiSummary('BV1xx411c7mD', { api: fakeApi({}) })
  t('缺 cid/up_mid → NEED_CID', r2.ok === false && r2.code === 'NEED_CID')
  t('NEED_CID 的 hint 说要先拿 pages/owner', /cid/.test(r2.hint) && /owner/.test(r2.hint))
})()

console.log('请求拼装')
await (async () => {
  const api = fakeApi({ model_result: { summary: ' 讲了个事 ', outline: [{ title: 'a', part_outline: [{ timestamp: 3, content: 'b' }] }], result_type: 1 } })
  const r = await aiSummary('BV1xx411c7mD', { cid: 11, upMid: 22, api, cred: { sessdata: 's' } })
  t('路径正确', seen.path === '/x/web-interface/view/conclusion/get', seen.path)
  t('参数带 cid/up_mid', seen.params.cid === 11 && seen.params.up_mid === 22)
  t('四个指纹参数都带上', ['web_location', 'dm_img_list', 'dm_img_str', 'dm_img_inter'].every((k) => k in seen.params))
  t('指纹与导出常量一致', seen.params.dm_img_str === FINGERPRINT.dm_img_str)
  t('成功且 summary 已 trim', r.ok === true && r.summary === '讲了个事')
  t('outline 归一化', r.outline.length === 1 && r.outline[0].parts[0].at === 3)
  t('result_type 转数字', r.result_type === 1)
})()

console.log('失败分类')
await (async () => {
  const e504 = new Error('bilibili code=-504 服务调用超时')
  const r = await aiSummary('BV1xx411c7mD', { cid: 1, upMid: 2, api: fakeApi(e504) })
  t('-504 → 不可重试', r.ok === false && r.code === '-504' && r.retryable === false)
  t('-504 的 hint 提到「未生成」', /生成/.test(r.hint), r.hint)

  const e412 = new Error('bilibili code=-412')
  const r2 = await aiSummary('BV1xx411c7mD', { cid: 1, upMid: 2, api: fakeApi(e412) })
  t('-412 → 可重试', r2.ok === false && r2.code === '-412' && r2.retryable === true)

  const r3 = await aiSummary('BV1xx411c7mD', { cid: 1, upMid: 2, api: fakeApi({ model_result: { summary: '' } }) })
  t('summary 为空 → -504 语义', r3.ok === false && r3.code === '-504')

  const r4 = await aiSummary('BV1xx411c7mD', { cid: 1, upMid: 2, api: fakeApi({}) })
  t('无 model_result → 也算没生成', r4.ok === false && r4.code === '-504')

  const r5 = await aiSummary('BV1xx411c7mD', { cid: 1, upMid: 2, api: fakeApi(new Error('boom 超时了')) })
  t('无码异常 → NETWORK 可重试', r5.ok === false && r5.code === 'NETWORK' && r5.retryable === true)
})()

console.log(`\nai-summary: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
