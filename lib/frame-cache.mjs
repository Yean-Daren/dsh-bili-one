// 帧缓存三键一致性 + 跨进程按 bvid 文件锁（施工单 R-4①②，2026-12-11 大肥鱼派）
// 底模思想：watch 仓 cache-path.mjs 的「先验归属再使用」+ cache-migrate 的「原子落盘」。
// 三键 = bvid + cid(页码) + at(时间点秒，量化到 0.1)。缺任一键 → miss 且识别为 legacy 形态，绝不静默复用。
import { join, basename } from 'node:path';

const V2 = 'v2';
const AT_QUANTUM = 0.1; // 时间点量化粒度（秒）：0.1s 内视为同一帧，避免浮点漂移造成键抖动

export function frameKey({ bvid, cid, at }) {
  // 三键缺一不可：bvid 必须是 BV 号形态，cid 必须给定（P1 视频也显式传 cid），at 必须是数字。
  if (!/^BV[0-9A-Za-z]{10}$/.test(String(bvid || ''))) return null;
  if (cid === undefined || cid === null || cid === '') return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
  const q = Math.round(at / AT_QUANTUM) * AT_QUANTUM; // 量化
  const atStr = (Math.round(q * 10) / 10).toFixed(1); // 0.1 步长字符串，消除浮点尾巴
  return `${V2}:${bvid}:${cid}:${atStr}`;
}

// Windows 文件名禁冒号：落盘名 = 键的冒号换下划线（逻辑键保持 v2:… 形态）。
const safeName = (key) => key.replace(/:/g, '_');

// 旧键识别：任何不满足 v2 三键形态的文件名都算 legacy —— 只标记失效，绝不复用。
export function isLegacyFrameName(name) {
  if (typeof name !== 'string') return false;
  if (name.startsWith(`${V2}_`) || name.startsWith(`${V2}:`)) return false;
  // v2 前缀之外的媒体文件都视为旧键产物（裸 BVxxx.png / BVxxx-12.3.png 等历史形态）
  return /\.(png|jpe?g|webp)$/i.test(name);
}

export function makeFrameCache({ fs, cacheDir, lockWaitMs = 15000, lockStaleMs = 120000, ttlMs = 7 * 24 * 3600 * 1000, clock = () => Date.now(), sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  // withFrameLock：跨进程文件锁。openSync 'wx' 独占创建即跨进程互斥；
  // 锁文件 mtime 超过 lockStaleMs 视为持有者死亡，抢占；等待 lockWaitMs 超时降级（不卡死）。
  async function withFrameLock(bvid, fn) {
    if (!/^BV[0-9A-Za-z]{10}$/.test(String(bvid || ''))) throw new Error('frame-lock: bad bvid');
    // 缓存目录可能还没建（put 会建，但锁先到）—— openSync 'wx' 不造目录，ENOENT 直接炸
    fs.mkdirSync(cacheDir, { recursive: true });
    const lockPath = join(cacheDir, `.lock-${bvid}`);
    const deadline = clock() + lockWaitMs;
    let fd = null;
    for (;;) {
      try { fd = fs.openSync(lockPath, 'wx'); break; } // 独占创建成功 = 拿到锁
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        // 已有锁：检查是否死锁残留
        try {
          const st = fs.statSync(lockPath);
          if (clock() - st.mtimeMs > lockStaleMs) {
            try { fs.unlinkSync(lockPath); } catch {} // 抢占死锁；抢不到下轮再试
            continue;
          }
        } catch { continue; } // 锁刚好消失，重试
        if (clock() >= deadline) {
          return { locked: false, degraded: true, why: `frame-lock timeout after ${lockWaitMs}ms (held by another process)` };
        }
        await sleep(100);
      }
    }
    try {
      return { locked: true, degraded: false, result: await fn() };
    } finally {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }

  // get：三键定位。任一键缺失/文件不存在/是 legacy 名 → miss（legacy 只报状态，不返回内容）。
  function get({ bvid, cid, at }) {
    const key = frameKey({ bvid, cid, at });
    if (!key) return { hit: false, legacy: false, why: 'incomplete-key' };
    const p = join(cacheDir, `${safeName(key)}.png`);
    let st;
    try { st = fs.statSync(p); } catch { return { hit: false, legacy: false, why: 'not-found', key }; }
    const ageMs = clock() - st.mtimeMs;
    // TTL：帧超过 ttlMs 视为过期，报 stale 并当 miss（调用方会重抽并覆盖），绝不悄悄复用旧画面。
    if (ttlMs > 0 && ageMs > ttlMs) return { hit: false, legacy: false, stale: true, why: 'expired', key, ageMs };
    return { hit: true, legacy: false, key, path: p, ageMs };
  }

  // put：必须在 withFrameLock 内调用。原子落盘（tmp + rename），键即文件名。
  function put({ bvid, cid, at, data }) {
    const key = frameKey({ bvid, cid, at });
    if (!key) throw new Error('frame-cache put: incomplete-key');
    fs.mkdirSync(cacheDir, { recursive: true });
    const dst = join(cacheDir, `${safeName(key)}.png`);
    const tmp = join(cacheDir, `.${basename(dst)}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, dst);
    return { key, path: dst };
  }

  // scanLegacy：列出旧键产物（只识别不删除——删除走 proof-delete）
  function scanLegacy() {
    if (!fs.existsSync(cacheDir)) return [];
    return fs.readdirSync(cacheDir).filter(n => isLegacyFrameName(n)).map(n => join(cacheDir, n));
  }

  // prune：删过期 v2 帧（mtime 超 ttlMs）与死锁残留（.lock-* 超 lockStaleMs）。
  // legacy 旧键不碰（删除仍走 proof-delete）；正在使用的锁（未超 stale）不碰。
  function prune({ ttlMs: t = ttlMs } = {}) {
    if (!fs.existsSync(cacheDir)) return { removed: [], kept: 0, locksRemoved: [] };
    const removed = [], locksRemoved = [];
    let kept = 0;
    for (const n of fs.readdirSync(cacheDir)) {
      const p = join(cacheDir, n);
      let st; try { st = fs.statSync(p); } catch { continue; }
      const age = clock() - st.mtimeMs;
      if (n.startsWith('.lock-')) {
        if (age > lockStaleMs) { try { fs.unlinkSync(p); locksRemoved.push(n); } catch {} }
        continue;
      }
      if (!/^v2_.*\.(png|jpe?g|webp)$/i.test(n)) continue;
      if (t > 0 && age > t) { try { fs.unlinkSync(p); removed.push(n); } catch {} }
      else kept++;
    }
    return { removed, kept, locksRemoved };
  }

  return { withFrameLock, get, put, scanLegacy, prune, frameKey };
}
