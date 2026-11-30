// test/history.live.mjs — bili_history 真实凭证自测（一次性，不进 npm test）
// 跑法：node test/history.live.mjs        （用默认数据目录 ~/.dsh/bili-one）
//       BILI_ONE_HOME='D:\Harness\.dsh-qwen\bili-one' node test/history.live.mjs
// 成功标准：historyList 返回 ok:true 且有 list；失败则原样打印 code/message，不粉饰。
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveDataDir } from '../lib/paths.mjs'
import { createApi } from '../lib/wbi.mjs'
import { historyList } from '../lib/history.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const dirs = [resolveDataDir(process.env.BILI_ONE_HOME || ''), 'D:\\Harness\\.dsh-qwen\\bili-one']
const credFile = dirs.map((d) => join(d, 'bili_credential.json')).find((f) => existsSync(f))

if (!credFile) {
  console.log('❌ 找不到凭证文件。找过的路径：')
  dirs.forEach((d) => console.log('   ', join(d, 'bili_credential.json')))
  console.log('结论：这台机器没有落盘的 B 站登录凭证（bili_history 代码路径无法用真凭证验证）。')
  process.exit(2)
}

let cred
try {
  cred = JSON.parse(readFileSync(credFile, 'utf8'))
} catch (e) {
  console.log(`❌ 凭证文件读坏了：${credFile} — ${e.message}`)
  process.exit(2)
}
if (!cred.sessdata) {
  console.log(`❌ 凭证里没有 sessdata：${credFile}`)
  process.exit(2)
}
console.log(`凭证：${credFile}（sessdata ${String(cred.sessdata).length} 字符）`)

const api = createApi({
  cacheFile: join(HERE, '.history-live-cache.json'),
  banFile: join(HERE, '.history-live-ban.json'),
  log: (m) => console.log('[api]', m),
})

const r = await historyList({ cred, api, ps: 5 })
if (!r.ok) {
  console.log(`❌ historyList 失败：code=${r.code}（${r.message}）` )
  console.log('↑ 接口原文如上，未做修饰。')
  process.exit(1)
}
console.log(`✅ code=0，拿到 ${r.list.length} 条：`)
for (const it of r.list.slice(0, 5)) {
  console.log(`- ${it.title}\n    ${it.url}\n    看过于 ${it.watched_at} · UP ${it.up} · ${it.duration_text}`)
}
console.log('cursor:', JSON.stringify(r.cursor))

// 翻页断言：把第一页 cursor.max / cursor.view_at 传回去，第二页应更旧
if (!r.list.length) {
  console.log('⚠️ 第一页就是空 list，无法验证翻页。')
  process.exit(0)
}
const c = r.cursor || {}
if (!(Number(c.max) > 0 && Number(c.view_at) > 0)) {
  console.log(`❌ 第一页 cursor 缺 max/view_at，翻页没法续：${JSON.stringify(c)}`)
  process.exit(1)
}
const r2 = await historyList({ cred, api, ps: 5, max: Number(c.max), viewAt: Number(c.view_at) })
if (!r2.ok) {
  console.log(`❌ 第二页失败：code=${r2.code}（${r2.message}）`)
  process.exit(1)
}
const newest1 = r.list[r.list.length - 1].watched_at // 第一页最旧（YYYY-MM-DD HH:mm 可字典序比较）
const newest2 = r2.list.length ? r2.list[0].watched_at : '(空)'
const moved = !r2.list.length || newest2 <= newest1
console.log(`翻页：第一页最旧 ${newest1} → 第二页首条 ${newest2} ⇒ ${moved ? '✅ 时间往旧位移，翻页可用' : '❌ 第二页没往旧走，翻页参数存疑'}`)
if (!moved) process.exit(1)
