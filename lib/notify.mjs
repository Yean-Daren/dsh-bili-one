// ---------------------------------------------------------------------------
// 通知通道：把一句话送到 stdout / 文件 / webhook / 本地命令
// 吸收自 dsh-bili-whale 的 notify（type/url/template/cmd 四选一），但只搬通道本身，
// 不搬它的调度器 —— 由工具箱的 notify 格子按需调用。
// ---------------------------------------------------------------------------

import fs from 'node:fs'
import path from 'node:path'
import { runSpawn } from './exec.mjs'

const CHANNELS = ['off', 'stdout', 'file', 'webhook', 'command']

/**
 * @param {object} deps
 * @param {() => object} deps.getCfg   取当前配置（每次调用时读，改设置即刻生效）
 * @param {string} deps.dir            数据目录（file 通道落盘位置）
 * @param {(msg: string) => void} [deps.log]
 */
export function createNotifier({ getCfg, dir, log = () => {} }) {
  function stamp() {
    const d = new Date()
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }

  /** 把一句话送到指定通道。返回 { ok, channel, detail } */
  async function notify(text, { channel, level = 'info' } = {}) {
    const cfg = getCfg?.() ?? {}
    const ch = String(channel || cfg.notifyType || 'off').trim() || 'off'
    if (!CHANNELS.includes(ch)) {
      return { ok: false, why: `不认识的通道：${ch}（有 ${CHANNELS.join(' / ')}）` }
    }
    const body = String(text ?? '').trim()
    if (!body) return { ok: false, why: '没有内容可发' }
    if (ch === 'off') return { ok: true, channel: 'off', skipped: true, why: '通知通道关着（设置页 → 分享与汇报 → 通知方式）' }

    const line = `[${stamp()}] [${level}] ${body}`

    if (ch === 'stdout') {
      log(line)
      return { ok: true, channel: ch }
    }

    if (ch === 'file') {
      try {
        const file = path.join(dir, 'notify.log')
        fs.appendFileSync(file, line + '\n', 'utf8')
        return { ok: true, channel: ch, file }
      } catch (e) {
        return { ok: false, channel: ch, why: e?.message ?? String(e) }
      }
    }

    if (ch === 'webhook') {
      const url = String(cfg.notifyUrl || '').trim()
      if (!url) return { ok: false, channel: ch, why: '没配 webhook 地址（设置页 → 通知地址）' }
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: body, level, ts: Date.now() }),
          signal: AbortSignal.timeout(15_000),
        })
        return { ok: res.ok, channel: ch, status: res.status, url }
      } catch (e) {
        return { ok: false, channel: ch, why: e?.message ?? String(e) }
      }
    }

    // command：把正文从 stdin 喂进去，模板里的 {text} 会被替换
    const cmd = String(cfg.notifyCmd || '').trim()
    if (!cmd) return { ok: false, channel: ch, why: '没配本地命令（设置页 → 通知命令）' }
    const final = cmd.includes('{text}') ? cmd.replaceAll('{text}', body) : cmd
    return await new Promise((resolve) => {
      let out = ''
      let err = ''
      let child
      try {
        child = runSpawn(final, [], { shell: true, windowsHide: true })
      } catch (e) {
        resolve({ ok: false, channel: ch, why: e?.message ?? String(e) })
        return
      }
      child.stdout?.on('data', (b) => (out += String(b)))
      child.stderr?.on('data', (b) => (err += String(b)))
      child.on('error', (e) => resolve({ ok: false, channel: ch, why: e?.message ?? String(e) }))
      child.on('close', (code) => {
        resolve({ ok: code === 0, channel: ch, code, out: out.slice(0, 800), err: err.slice(0, 800) })
      })
      try {
        child.stdin?.end(body + '\n')
      } catch {}
    })
  }

  return { notify, CHANNELS }
}
