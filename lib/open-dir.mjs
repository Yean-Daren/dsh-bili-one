/**
 * lib/open-dir.mjs —— 在系统文件管理器里打开一个目录（吸收自 bili-scroll index.js:3171-3197）
 * ============================================================================
 * 三路依次试（Windows）：
 *   1) cmd.exe /c start "" <dir>    —— 走 ShellExecute，最可能真弹窗
 *   2) explorer.exe <dir>           —— PATH 不全时 cmd 找不到就靠它（绝对路径）
 *   3) powershell.exe Start-Process —— 前两路都挂才用
 *
 * 硬教训（2026-10-15 参考实现实测）：
 *   - spawn 的失败是异步的，try/catch 抓不到 ⇒ 必须挂 'error' 监听
 *   - 不要传 windowsHide：传了「成功」但窗口不出现
 *   - 不阻塞等子进程退出（detached + stdio ignore，500ms 内没报错就算成功）
 *
 * 本模块只负责「试三路、报结果」，不碰任何配置/网络。
 * ============================================================================
 */
import { spawn as realSpawn } from 'node:child_process'
import { join } from 'node:path'

/** 拼三路尝试（纯函数，可单测）。返回 { ok:true, attempts } 或 { ok:false, error, dir } */
export function planOpenAttempts(dir, { platform = process.platform, env = process.env } = {}) {
  const d = String(dir ?? '')
  if (platform !== 'win32') return { ok: false, error: '这个按钮目前只做了 Windows', dir: d }
  if (!d.trim()) return { ok: false, error: '没有可打开的目录', dir: d }
  const attempts = [
    ['cmd.exe', ['/c', 'start', '', d]],
    [join(env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [d]],
    ['powershell.exe', ['-NoProfile', '-Command', "Start-Process -FilePath '" + d.replace(/'/g, "''") + "'"]],
  ]
  return { ok: true, attempts }
}

/**
 * 打开目录。三路依次试；任一路 500ms 内无 'error' 即算成功。
 * @param {string} dir
 * @param {{ platform?: string, env?: object, spawn?: Function, waitMs?: number }} opts
 * @returns {Promise<{ok:true, opened:string, via:string} | {ok:false, error:string, dir:string}>}
 */
export async function openDir(dir, opts = {}) {
  const { platform = process.platform, env = process.env, spawn = realSpawn, waitMs = 500 } = opts
  const planned = planOpenAttempts(dir, { platform, env })
  if (!planned.ok) return planned
  let lastErr = ''
  for (const [cmd, args] of planned.attempts) {
    const err = await new Promise((resolve) => {
      let done = false
      let child
      try {
        child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
      } catch (e) {
        resolve(String(e?.message ?? e))
        return
      }
      // 有的假 spawn 可能不带 on（测试桩），兜底按成功处理
      if (child && typeof child.on === 'function') {
        child.on('error', (e) => {
          if (!done) { done = true; resolve(String(e?.message ?? e)) }
        })
      }
      setTimeout(() => {
        if (!done) {
          done = true
          try { child?.unref?.() } catch { /* 无所谓 */ }
          resolve('')
        }
      }, waitMs)
    })
    if (!err) return { ok: true, opened: String(dir), via: cmd }
    lastErr = err
  }
  return { ok: false, error: lastErr || '打开失败', dir: String(dir) }
}
