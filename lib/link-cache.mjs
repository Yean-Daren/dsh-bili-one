// 直链缓存（TTL 30 分钟）+ CDN 候选优选（去 mcdn），矩阵 :327（2026-12-17）。
// 为什么存在：B 站 dash 直链带 deadline（实测参数名是 deadline，不是 expire），
// 一段时间内重复调音频/视频直链会重复打 playurl（wbi 签名，算风控额度）；
// 同时 baseUrl 常落在 mcdn/边缘节点，backupUrl 里往往有更稳的 bilivideo 源。
// 语义：
//   1. 缓存按 `${bvid}|${qid}` 存，TTL 30 分钟；同时受 url 里的 deadline 约束（先到先失效）。
//   2. 候选排序：baseUrl + backupUrl 去重 → 非 mcdn 在前 → mcdn 只做兜底。
//   3. 落盘失败不抛（缓存是优化不是依赖）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const LINK_TTL_MS = 30 * 60 * 1000;

export function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase() } catch { return '' }
}

// mcdn 判定：hostname 以 .mcdn.bilivideo.cn 结尾（含 mcdn.bilivideo.cn 本身）。
export function isMcdn(url) {
  return /(^|\.)mcdn\.bilivideo\.cn$/.test(hostOf(url));
}

// 候选排序：baseUrl 在前、backupUrl 在后整体去重；非 mcdn 优先，mcdn 垫底兜底。
export function rankCdnUrls(baseUrl, backupUrl) {
  const raw = [baseUrl, ...(Array.isArray(backupUrl) ? backupUrl : [])]
    .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
  const seen = new Set();
  const uniq = [];
  for (const u of raw) {
    if (!seen.has(u)) { seen.add(u); uniq.push(u); }
  }
  const good = uniq.filter((u) => !isMcdn(u));
  const bad = uniq.filter((u) => isMcdn(u));
  return [...good, ...bad];
}

// 从直链参数里取失效时间（秒）：B 站 dash 实测用 deadline=，老形态用 expire=。
export function deadlineFromUrl(url) {
  const m = /[?&](?:deadline|expire)=(\d+)/.exec(String(url || ''));
  return m ? Number(m[1]) * 1000 : 0;
}

export function makeLinkCache({ file, ttlMs = LINK_TTL_MS, clock = () => Date.now(), maxEntries = 200 } = {}) {
  let mem = null;
  function load() {
    if (mem) return mem;
    mem = {};
    try {
      const j = JSON.parse(readFileSync(String(file), 'utf8'));
      if (j && typeof j === 'object') mem = j;
    } catch { /* 文件不存在/坏了当空缓存 */ }
    return mem;
  }
  function save() {
    try {
      if (file) {
        mkdirSync(dirname(String(file)), { recursive: true });
        writeFileSync(String(file), JSON.stringify(mem));
      }
    } catch { /* 落盘失败不挡请求 */ }
  }
  function get(key) {
    const store = load();
    const e = store[key];
    if (!e || !e.url) return null;
    const now = clock();
    if (now - Number(e.at || 0) >= ttlMs) return null;
    if (Number(e.expireAtMs || 0) && Number(e.expireAtMs) <= now) return null;
    return e;
  }
  function put(key, value) {
    const store = load();
    store[key] = { ...value, at: clock() };
    const keys = Object.keys(store);
    if (keys.length > maxEntries) {
      keys.sort((a, b) => Number(store[a]?.at || 0) - Number(store[b]?.at || 0));
      for (const k of keys.slice(0, keys.length - maxEntries)) delete store[k];
    }
    save();
  }
  function drop(key) {
    const store = load();
    if (store[key]) { delete store[key]; save(); }
  }
  function stats() {
    const store = load();
    const now = clock();
    let valid = 0;
    for (const k of Object.keys(store)) {
      const e = store[k];
      if (!e?.url) continue;
      if (now - Number(e.at || 0) >= ttlMs) continue;
      if (Number(e.expireAtMs || 0) && Number(e.expireAtMs) <= now) continue;
      valid++;
    }
    return { total: Object.keys(store).length, valid, ttlMs };
  }
  return { get, put, drop, stats, file: file || '' };
}
