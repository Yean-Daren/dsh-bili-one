/**
 * lib/mood-decay.mjs —— 心情半衰 + trigger / rearm 迟滞（矩阵 :319）
 * 有效值 = score * 2^(-elapsedHours / halfLifeHours)
 * 有效值 >= trigger 且未上膛过 → hot:true（触发一次）；掉回 < rearm 后重新上膛。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { moodConfig } from './affect-config.mjs'

const clamp = (v) => Math.max(0, Math.min(100, Number.isFinite(v) ? v : 0))
const round1 = (x) => Math.round(x * 10) / 10

export function decayScore(score, elapsedHours, halfLifeHours = 6) {
  const s = Number(score) || 0
  const h = Number(elapsedHours) > 0 ? Number(elapsedHours) : 0
  const hl = Number(halfLifeHours) > 0 ? Number(halfLifeHours) : 6
  return s * Math.pow(2, -h / hl)
}

export function makeMoodStore({ file, config = () => ({}), now = () => new Date() } = {}) {
  const empty = () => ({ score: 0, at: '', fired: false })
  function load() {
    if (!file) return empty()
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      if (raw && typeof raw === 'object') {
        return { score: clamp(Number(raw.score) || 0), at: typeof raw.at === 'string' ? raw.at : '', fired: !!raw.fired }
      }
    } catch {}
    return empty()
  }
  let state = load()
  function save() {
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', JSON.stringify(state))
      renameSync(file + '.tmp', file)
    } catch {}
  }
  function baseMs() {
    const t = Date.parse(state.at)
    return Number.isFinite(t) ? t : now().getTime()
  }
  function current() {
    const cfg = moodConfig(config())
    const elapsedHours = Math.max(0, (now().getTime() - baseMs()) / 3600000)
    const effective = decayScore(state.score, elapsedHours, cfg.halfLifeHours)
    if (state.fired && effective < cfg.rearm) {
      state.fired = false
      save()
    }
    const hot = !state.fired && effective >= cfg.trigger
    return {
      score: round1(effective),
      raw: round1(state.score),
      elapsedHours: round1(elapsedHours),
      at: state.at || null,
      fired: state.fired,
      hot,
      halfLifeHours: cfg.halfLifeHours,
      trigger: cfg.trigger,
      rearm: cfg.rearm,
    }
  }
  function rebase() {
    const cur = current()
    state.score = cur.score
    state.at = now().toISOString()
    state.fired = false
  }
  function set(score) {
    state = { score: clamp(Number(score)), at: now().toISOString(), fired: false }
    save()
    return current()
  }
  function add(delta) {
    rebase()
    state.score = clamp(round1(state.score + (Number(delta) || 0)))
    save()
    return current()
  }
  function fire() {
    state.fired = true
    save()
    return current()
  }
  function reset() {
    state = empty()
    save()
    return current()
  }
  return { current, set, add, fire, reset }
}
