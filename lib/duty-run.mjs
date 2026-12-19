// lib/duty-run.mjs —— 独立 dsh 子进程跑一轮值班（矩阵 :93）
// 吸收自 dsh-bili-scroll index.js:1794 runDuty：
//   · resolveDsh：优先 `node <dsh>/lib/bin.js`（本机已装 DSH 时）；找不到 ⇒ missing + hint。
//   · 参数： --profile <值班 profile> [--patch <overlay>] <prompt>
//   · 运行锁 + 看门狗（超时先 SIGTERM，宽限后 SIGKILL）+ 输出落 duty.log。
//   · 子进程活着时再点 ⇒ busy（不叠两个值班）。
// 这里不碰网络、不读配置：所有依赖由调用方注入，方便测试。

import { appendFileSync } from 'node:fs'

export const DEFAULT_DUTY_TIMEOUT_MS = 20 * 60_000
export const DEFAULT_DUTY_KILL_GRACE_MS = 5000
export const DUTY_LOCK_FILE = 'duty-lock.json'

/**
 * 找 DSH CLI：在候选里挑第一个存在的 lib/bin.js。
 * 返回 {command, args, missing:false} 或 {missing:true, hint}。
 */
export function resolveDsh({ cliCandidates = [], execPath = process.execPath, exists = () => false } = {}) {
  for (const c of cliCandidates) {
    if (c && exists(c)) return { command: execPath, args: [String(c)], missing: false, cli: String(c) }
  }
  return {
    missing: true,
    hint: '找不到 DSH CLI（@deepseek-ai/dsh/lib/bin.js）；把 DSH 装好或在配置里填 dutyDshCli',
  }
}

/** 一轮值班子进程的命令行参数 */
export function buildDutyArgs({ dshArgs = [], profile, overlay, prompt } = {}) {
  const args = [...dshArgs]
  if (profile) args.push('--profile', String(profile))
  if (overlay) args.push('--patch', String(overlay))
  if (prompt) args.push(String(prompt))
  return args
}

/** 子进程拿到的提示词（参考 pond 值班：让模型自己刷一轮并挑） */
export function dutyPrompt(why = 'manual') {
  return [
    `现在开始一轮值班（${why}）。`,
    '用 bili_scan 刷一轮，按设置挑值得看的，写日报；写动作照旧走写闸。',
    '只做这一轮，做完就收。',
  ].join('\n')
}

/**
 * makeDutyRunner({dir, logFile, lock, spawn, log, now, setTimer, clearTimer, env, spawnOptions, ...})
 *   lock: makeRunLock(...) 的返回（acquire/heartbeat/release/status）
 *   prepare(why): () => {ok, profile, overlay, prompt, error?}  由调用方决定用哪个 profile/overlay
 *   resolve(): resolveDsh(...) 的结果（每次现算，配置改了就生效）
 * → { run(why), status(), stop() }
 */
export function makeDutyRunner({
  dir, logFile, lock, spawn,
  log = () => {}, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout,
  env = {}, spawnOptions = {},
  timeoutMs = DEFAULT_DUTY_TIMEOUT_MS, killGraceMs = DEFAULT_DUTY_KILL_GRACE_MS,
  prepare = () => ({ ok: true }),
  resolve = () => ({ missing: true, hint: '没有配置 DSH CLI' }),
  promptFor = dutyPrompt, kill = (child, sig) => { try { child.kill(sig) } catch {} },
} = {}) {
  let child = null
  let startedAt = 0
  let watchdog = null
  let killTimer = null
  let lastExit = null
  let lastError = ''
  let lastWhy = ''

  const writeLog = (s) => {
    const line = `[${new Date(now()).toISOString()}] ${s}\n`
    try { appendFileSync(logFile, line, 'utf8') } catch {}
    log(s)
  }
  const clearTimers = () => {
    if (watchdog !== null) { try { clearTimer(watchdog) } catch {} watchdog = null }
    if (killTimer !== null) { try { clearTimer(killTimer) } catch {} killTimer = null }
  }
  const release = () => { try { lock?.release?.() } catch {} }

  function run(why = 'manual') {
    if (child) return { ok: false, busy: true, pid: child.pid, why: '上一轮值班还没跑完' }
    const r = resolve()
    if (!r || r.missing) return { ok: false, missing: true, hint: r?.hint || '找不到 DSH CLI' }
    if (lock) {
      const a = lock.acquire(why)
      if (!a || a.ok === false) return { ok: false, busy: true, holder: a?.holder, reason: a?.reason, why: '另一个宿主正在值班，让给它' }
    }
    let prep
    try { prep = prepare(why) ?? { ok: true } } catch (e) { prep = { ok: false, error: String(e?.message ?? e) } }
    if (prep && prep.ok === false) {
      release()
      return { ok: false, error: prep.error || '值班准备失败' }
    }
    const args = buildDutyArgs({
      dshArgs: r.args,
      profile: prep.profile,
      overlay: prep.overlay,
      prompt: prep.prompt || promptFor(why),
    })
    let c
    try {
      c = spawn(r.command, args, {
        cwd: dir, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...env },
        ...spawnOptions,
      })
    } catch (e) {
      release()
      lastError = String(e?.message ?? e)
      writeLog('值班子进程起不来：' + lastError)
      return { ok: false, error: lastError }
    }
    child = c
    startedAt = now()
    lastWhy = why
    lastError = ''
    const since = () => Math.max(0, now() - startedAt)
    const onData = (chunk) => { try { appendFileSync(logFile, String(chunk), 'utf8') } catch {} }
    try { c.stdout?.on?.('data', onData); c.stderr?.on?.('data', onData) } catch {}
    const finish = (code, signal) => {
      if (child !== c) return
      clearTimers()
      child = null
      lastExit = { code, signal: signal || '', at: now(), why, ms: since() }
      release()
      writeLog(`值班子进程退出：code=${code} signal=${signal || '-'} 用时 ${Math.round(since() / 1000)}s`)
    }
    try { c.on?.('exit', (code, signal) => finish(code, signal)) } catch {}
    try {
      c.on?.('error', (e) => {
        lastError = String(e?.message ?? e)
        writeLog('值班子进程出错：' + lastError)
        finish(-1, '')
      })
    } catch {}
    watchdog = setTimer(() => {
      writeLog(`值班超时（${Math.round(timeoutMs / 60000)} 分钟），先 SIGTERM`)
      kill(c, 'SIGTERM')
      killTimer = setTimer(() => {
        if (child === c) { writeLog('SIGTERM 后还在，SIGKILL'); kill(c, 'SIGKILL') }
      }, killGraceMs)
    }, timeoutMs)
    writeLog(`值班子进程已起：pid=${c.pid} profile=${prep.profile || '(默认)'} why=${why}`)
    return { ok: true, started: true, pid: c.pid, profile: prep.profile || '', why, args }
  }

  function status() {
    return {
      running: !!child,
      pid: child?.pid || 0,
      startedAt,
      lastWhy,
      lastExit,
      lastError,
      lock: typeof lock?.status === 'function' ? lock.status() : undefined,
    }
  }

  function stop() {
    if (!child) return { ok: false, why: '没有在跑的值班' }
    kill(child, 'SIGTERM')
    return { ok: true, pid: child.pid }
  }

  return { run, status, stop }
}
