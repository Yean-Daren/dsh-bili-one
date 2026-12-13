import { transcribe } from './lib/asr.mjs'
const t0 = Date.now()
const r = await transcribe('BV1Eqnb6AEsM', {})
console.log(JSON.stringify({ ok: r.ok, source: r.source, model: r.model, device: r.device, n: r.n, chars: (r.text || '').length, ms: Date.now() - t0, err: r.error }, null, 1))
process.exit(0)
