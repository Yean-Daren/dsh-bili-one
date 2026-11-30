import { McpClient } from '../../lib/mcp.mjs'
const H='C:/Users/72357/.dsh/bili-one'
const m = new McpClient({ pythonPath: H+'/.venv/Scripts/python.exe', homeDir: H, log:(s)=>console.log('[mcp]',s) })
await m.ensure()
const t=(x,n=400)=>JSON.stringify(x).slice(0,n)
for (const [name,args] of [
  ['bili_check_credential',{}],
  ['bili_video_info',{bvid:'BV17LWq6cE53'}],
  ['bili_subtitle',{bvid:'BV17LWq6cE53'}],
  ['bili_comments',{bvid:'BV17LWq6cE53',num:3}],
]) {
  const t0=Date.now()
  try { console.log(name, '→', t(await m.call(name,args)), `(${Date.now()-t0}ms)`) }
  catch(e){ console.log(name,'ERR', e.message) }
}
m.close(); process.exit(0)
