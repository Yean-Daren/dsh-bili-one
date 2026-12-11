// 可证删除三笔账（施工单 R-4④，2026-12-11）
// 三笔 = ①删了什么（target/大小/哈希）②谁让删的（actor/来源 op）③后来回读确认没了（verifiedAt）。
// 与大肥鱼 write-audit.mjs 的分工：write-audit 管「所有写操作有没有被回读」的全量账本（通用），
// 本模块只管删除这一类，且多了「删前哈希」与「回读确认」两步——审计口径不同，两套并存不重叠。
import { createHash } from 'node:crypto';

export function makeProofDelete({ fs, ledgerPath, clock = () => Date.now() }) {
  function appendLine(entry) {
    fs.mkdirSync(ledgerPath.slice(0, ledgerPath.lastIndexOf('/')), { recursive: true });
    fs.appendFileSync(ledgerPath, JSON.stringify(entry) + '\n', 'utf8');
  }
  function sha(p) {
    const buf = fs.readFileSync(p);
    return 'sha256:' + createHash('sha256').update(buf).digest('hex');
  }

  // deleteWithProof：删除并留三笔账。returns { ok, gone, ledger }
  // target 必须是绝对路径形态（防误删相对歧义路径）；actor 必填（谁让删的）。
  async function deleteWithProof({ target, actor, op = 'unknown', retries = 2, sleepMs = 300, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
    if (!actor) throw new Error('proof-delete: actor required（谁让删的必须记）');
    if (!target || typeof target !== 'string' || !(target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target))) {
      throw new Error('proof-delete: target must be an absolute path');
    }
    const existsBefore = fs.existsSync(target);
    const record = {
      kind: 'delete', ts: new Date(clock()).toISOString(), op, actor,
      target, existsBefore,
      bytes: existsBefore ? fs.statSync(target).size : null,
      hash: existsBefore ? sha(target) : null,
    };
    appendLine(record); // 第一笔：删了什么 + 谁让删的
    if (!existsBefore) {
      const c2 = { kind: 'confirm', ts: new Date(clock()).toISOString(), target, gone: true, alreadyGone: true };
      appendLine(c2);
      return { ok: true, gone: true, alreadyGone: true, ledger: ledgerPath };
    }
    fs.rmSync(target, { recursive: true, force: true });
    // 第三步：回读确认没了（带重试——Windows 删除可见性可能有短暂延迟）
    let gone = false, lastErr = null;
    for (let i = 0; i <= retries; i++) {
      if (i > 0) await sleep(sleepMs);
      try { gone = !fs.existsSync(target); } catch (e) { lastErr = e; gone = false; }
      if (gone) break;
    }
    const confirm = { kind: 'confirm', ts: new Date(clock()).toISOString(), target, gone, retries, lastErr: lastErr ? String(lastErr) : null };
    appendLine(confirm); // 第三笔：后来回读确认
    return { ok: gone, gone, ledger: ledgerPath, bytes: record.bytes, hash: record.hash };
  }

  // readLedger：审计读取（按 target 过滤）
  function readLedger(target) {
    if (!fs.existsSync(ledgerPath)) return [];
    return fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { kind: 'corrupt', raw: l }; } })
      .filter(e => !target || e.target === target);
  }

  return { deleteWithProof, readLedger };
}
