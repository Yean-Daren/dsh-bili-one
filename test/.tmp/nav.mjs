import { createApi, createReader } from '../../lib/wbi.mjs'
import fs from 'node:fs'
const cred = JSON.parse(fs.readFileSync('C:/Users/72357/.dsh/bili-one/bili_credential.json','utf8'))
console.log('cred keys', Object.keys(cred), 'sessdata len', (cred.sessdata||'').length)
const api = createApi({ cacheFile:'./test/.tmp/c.json', banFile:'./test/.tmp/b.json', log:(m)=>console.log('[api]',m) })
try {
  const d = await api.rawGet('https://api.bilibili.com/x/web-interface/nav', {}, cred, false)
  console.log('nav keys', Object.keys(d||{}).join(','))
  console.log('isLogin', d?.isLogin, 'uname', d?.uname, 'mid', d?.mid)
  console.log('wbi_img', d?.wbi_img ? Object.keys(d.wbi_img) : null)
} catch(e) { console.log('nav ERR', e.message) }
const reader = createReader(api)
const u = await reader.user(cred.dedeuserid, cred)
console.log('reader.user', JSON.stringify(u).slice(0,300))
process.exit(0)
