/**
 * lib/affect-config.mjs —— 心情半衰默认参数（矩阵 :319）
 * 默认：半衰 6 小时；有效值到 70 触发一次；掉回 40 以下重新上膛。
 */
export const MOOD_HALF_LIFE_HOURS = 6
export const MOOD_TRIGGER = 70
export const MOOD_REARM = 40

const toNum = (v, d) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

/** 读配置，越界回落默认；rearm 不得超过 trigger */
export function moodConfig(cfg = {}) {
  const rawHalf = toNum(cfg.moodHalfLifeHours, MOOD_HALF_LIFE_HOURS)
  const halfLifeHours = rawHalf > 0 ? rawHalf : MOOD_HALF_LIFE_HOURS
  const trigger = Math.min(100, Math.max(0, toNum(cfg.moodTrigger, MOOD_TRIGGER)))
  const rearm = Math.min(trigger, Math.max(0, toNum(cfg.moodRearm, MOOD_REARM)))
  return { halfLifeHours, trigger, rearm }
}
