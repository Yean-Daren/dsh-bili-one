import { renderQrPng } from '../../lib/login.mjs'
try {
  const p = await renderQrPng('./test/.tmp/qr.png', 'https://example.com/x')
  console.log('qr ok', p)
} catch(e) { console.log('qr ERR:', e.message) }
process.exit(0)
