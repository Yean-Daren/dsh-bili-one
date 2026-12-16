// 写操作本地限流。
//
// B 站对写操作有服务端频率限制（-412 / 12051 / 36703），撞上去不只是这次失败，
// 还会把这个账号记进风控。本地先拦一道，成本几乎为零，收益是不被风控。
//
// 与 bili-cli 的 guard.py 同源，但按长驻进程改了三点：
//   1. 状态在内存缓存，落盘失败不影响内存记账（CLI 每次新进程必须落盘，我们不必）
//   2. 状态目录不可写时**拒绝执行**而不是静默放行 —— 否则 5 币/天 这种硬上限形同虚设
//   3. 时钟可注入，测试不必 sleep
//
// 记账时机是「调用成功后」，因为失败的重试不该吃掉额度；但 check 在调用前，
// 因为撞上限时我们希望根本不发请求。

import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const HOUR = 3600;
export const DAY = 86400;

// action -> [两次最小间隔秒, 每小时次数上限]
// 键是「动作」不是「工具」：bili_triple 一次可能同时点赞+投币，币按 coin 单独计。
export const LIMITS = {
  comment: [10, 30],
  danmaku: [10, 30],
  live_danmaku: [10, 30],
  like: [3, 120],
  coin: [10, 5],
  favorite: [5, 60],
  del: [3, 60],
  dynamic: [60, 10],
  dm: [10, 20],
  upload: [300, 5],
  follow: [10, 20],
  feedback: [30, 10],
  fav_create: [10, 20],
  cookie_refresh: [60, 6],
};

// action -> 24 小时内最多几次（币真花钱且退不回，单独钉死）
export const DAILY_LIMITS = { coin: 5 };

export class RateLimitedError extends Error {
  constructor(action, message, { retryAfter = 0, hint = '', limit = null } = {}) {
    super(message);
    this.name = 'RateLimitedError';
    this.code = 'RATE_LIMITED';
    this.action = action;
    this.retryAfter = retryAfter;
    this.hint = hint;
    this.limit = limit;
  }
}

const disabled = () => process.env.BILI_ONE_NO_RATE_LIMIT === '1';

/**
 * @param {object} opts
 * @param {string} opts.dir        状态目录（一般 join(paths.dir,'logs')）
 * @param {() => number} [opts.now] 毫秒时钟，测试注入
 */
export function makeRatelimit({ dir, now = () => Date.now() } = {}) {
  if (!dir) throw new Error('makeRatelimit 需要 dir');
  const statePath = join(dir, 'ratelimit.json');
  let cache = null; // { [action]: number[] } —— 毫秒时间戳，升序
  let verified = false;

  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(readFileSync(statePath, 'utf8'));
      cache = {};
      for (const [k, v] of Object.entries(raw || {})) {
        if (Array.isArray(v)) cache[k] = v.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
      }
    } catch {
      cache = {}; // 首次运行 / 文件损坏：从空开始，不阻断
    }
    return cache;
  };

  // 状态写不进去就等于限流失效。宁可拒执行，也不静默超发。
  const ensureWritable = () => {
    if (disabled() || verified) return;
    try {
      mkdirSync(dir, { recursive: true });
      const probe = join(dir, '.rw-probe');
      writeFileSync(probe, '');
      unlinkSync(probe);
    } catch (e) {
      verified = false;
      throw new RateLimitedError('*', `限流状态目录不可写：${dir}`, {
        hint: `把数据目录指到可写位置，或在明确接受风控风险时设 BILI_ONE_NO_RATE_LIMIT=1。（${e.code || e.message}）`,
      });
    }
    verified = true;
  };

  const windowOf = (action) => (DAILY_LIMITS[action] != null ? DAY : HOUR);

  const check = (action, units = 1) => {
    if (disabled()) return;
    const rule = LIMITS[action];
    if (!rule) {
      const err = new Error(`未知的限流动作：${action}`);
      err.code = 'BAD_ACTION';
      throw err;
    }
    ensureWritable();
    const [minGap, perHour] = rule;
    const t = now();
    const daily = DAILY_LIMITS[action];

    if (daily != null) {
      const today = load()[action] || [];
      const inDay = today.filter((x) => t - x < DAY * 1000);
      if (inDay.length + units > daily) {
        const wait = inDay.length ? Math.ceil((DAY * 1000 - (t - inDay[0])) / 1000) + 1 : 0;
        throw new RateLimitedError(action, `${action} 24 小时内最多 ${daily} 次，已用 ${inDay.length} 次`, {
          retryAfter: wait,
          hint: `额度到顶了，约 ${Math.ceil(wait / HOUR)} 小时后恢复。`,
          limit: { perDay: daily, used: inDay.length },
        });
      }
    }

    const hist = (load()[action] || []).filter((x) => t - x < windowOf(action) * 1000);
    if (hist.length && t - hist[hist.length - 1] < minGap * 1000) {
      const wait = Math.ceil((minGap * 1000 - (t - hist[hist.length - 1])) / 1000) + 1;
      throw new RateLimitedError(action, `${action} 两次之间至少间隔 ${minGap} 秒`, {
        retryAfter: wait,
        hint: `等 ${wait} 秒再试。`,
        limit: { minGap, perHour },
      });
    }
    if (hist.length + units > perHour) {
      const wait = Math.ceil((windowOf(action) * 1000 - (t - hist[0])) / 1000) + 1;
      throw new RateLimitedError(action, `${action} 每小时最多 ${perHour} 次`, {
        retryAfter: wait,
        hint: `等 ${wait} 秒或改用别的动作。`,
        limit: { minGap, perHour },
      });
    }
  };

  // 调用成功后记账。这里**绝不抛**：操作已经生效了，抛错只会让调用方重试、把同一件事再做一遍。
  const record = (action, units = 1) => {
    if (disabled()) return;
    const state = load();
    const t = now();
    const keep = windowOf(action) * 1000;
    const fresh = (state[action] || []).filter((x) => t - x < keep);
    for (let i = 0; i < Math.max(1, units); i++) fresh.push(t);
    state[action] = fresh;
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = `${statePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(state));
      renameSync(tmp, statePath);
    } catch {
      // 内存里已经记上了，落盘失败下个进程会重新计数 —— 这条路径不值得中断调用方。
    }
  };

  return {
    check,
    record,
    statePath,
    used(action) {
      const t = now();
      return (load()[action] || []).filter((x) => t - x < windowOf(action) * 1000).length;
    },
    _reset() {
      cache = null;
      verified = false;
      try {
        unlinkSync(statePath);
      } catch {}
    },
  };
}
