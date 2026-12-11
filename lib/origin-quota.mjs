// 来源溯源 + 每日配额 —— 吸收自 dsh-bili-eyes src/origin.js:119 judge / :180 guarded
// 语义（底模）：子代理调用（opts.source==='tool'）才管；30 分钟窗口反查「谁让我看的」；
// 每日限额超限降级只看简介，话术中文。宿主内部直调（source!=='tool'）放行不记账。
// 注入式：fs/clock 全可换，测试不依赖真时间。

const BV_RE = /^BV[0-9A-Za-z]{10}$/;
export const QUOTA_KINDS = ['look', 'zoom', 'debrief'];
const DAY_MS = 24 * 3600_000;

const dayKeyOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const safePart = (s) => String(s ?? '').replace(/[^0-9A-Za-z_-]/g, '_');

export function makeOriginQuota({ fs, ledgerDir, clock = () => Date.now(), windowMs = 30 * 60_000, quotaPerDay = 20 } = {}) {
  if (!fs || typeof fs.readFileSync !== 'function') throw new Error('fs required');
  if (!ledgerDir) throw new Error('ledgerDir required');

  const dayPath = (dk) => `${ledgerDir.replace(/[\/]$/, '')}/origin-${safePart(dk)}.jsonl`;
  const ensureDir = (p) => { try { fs.mkdirSync(p, { recursive: true }); } catch { /* 已存在 */ } };

  const readDay = (dk) => {
    let raw = '';
    try { raw = fs.readFileSync(dayPath(dk), 'utf8'); } catch { return []; }
    return raw.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  };

  const append = (row) => {
    const dk = dayKeyOf(row.ts);
    ensureDir(ledgerDir);
    fs.appendFileSync(dayPath(dk), `${JSON.stringify(row)}\n`);
    return row;
  };

  const inWindow = (row, now) => row.kind !== 'skip' && row.bvid && now - row.ts <= windowMs && now >= row.ts;

  return {
    /** 记一笔消费流水（judge 放行时自动记；kind='skip' 表示降级未看，也留痕） */
    record({ bvid, who = '', kind = 'look', level = 'brief', note = '' }) {
      if (bvid && !BV_RE.test(bvid)) throw new Error(`bad bvid: ${bvid}`);
      return append({ ts: clock(), kind: QUOTA_KINDS.includes(kind) ? kind : 'look', bvid: bvid || '', who, level, note });
    },

    /** 30 分钟窗口反查「谁让我看的」：最近一条该 bvid 的记录 → {asker,at,level} | null（底模 judge :119 语义） */
    trace(bvid, { now = clock() } = {}) {
      if (!BV_RE.test(bvid || '')) return null;
      const dk = dayKeyOf(now);
      const rows = [...readDay(dayKeyOf(now - DAY_MS)), ...readDay(dk)]; // 窗口可跨天
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (r.bvid === bvid && inWindow(r, now)) return { asker: r.who || '', at: r.ts, level: r.level };
      }
      return null;
    },

    /** 当日某类已用额度与限额 */
    usedToday(kind, { now = clock() } = {}) {
      const rows = readDay(dayKeyOf(now)).filter((r) => r.kind === kind && r.bvid);
      return { used: rows.length, limit: quotaPerDay, day: dayKeyOf(now) };
    },

    /**
     * 组合判定（对齐底模 guarded+judge）：source!=='tool' 直接放行不记账；
     * 配额未超 → 记账+放行；超限 → 记 skip 留痕 + 降级话术。
     */
    judge({ bvid, who = '', kind = 'look', source = 'tool' }) {
      const now = clock();
      if (source !== 'tool') return { ok: true, reason: 'internal' };
      if (bvid && !BV_RE.test(bvid)) return { ok: false, reason: 'bad-bvid' };
      const { used, limit } = this.usedToday(kind, { now });
      if (used >= limit) {
        this.record({ bvid, who, kind, level: 'skip', note: 'quota' });
        return { ok: false, reason: 'quota', used, limit, note: `今天「${kind}」已经用了 ${used}/${limit}，这个只看简介` };
      }
      this.record({ bvid, who, kind, level: 'brief' });
      return { ok: true, used: used + 1, limit, origin: this.trace(bvid, { now }) };
    },

    /** 按目标过滤流水（审计用） */
    readLedger(bvid, { now = clock() } = {}) {
      const rows = [...readDay(dayKeyOf(now - DAY_MS)), ...readDay(dayKeyOf(now))];
      return bvid ? rows.filter((r) => r.bvid === bvid) : rows;
    },
  };
}
