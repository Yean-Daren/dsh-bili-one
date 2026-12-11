// 可证删除三笔账测试（node:test + tmpdir）
import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeProofDelete } from '../lib/proof-delete.mjs';

const fs = await import('node:fs');

test('三笔账：删了什么+谁让删+回读确认', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pd-'));
  const target = join(base, 'frame.png');
  writeFileSync(target, 'frame-bytes-1234');
  const ledger = join(base, 'proof.jsonl');
  const pd = makeProofDelete({ fs, ledgerPath: ledger, clock: () => 1700000000000 });
  const r = await pd.deleteWithProof({ target, actor: 'bili_cleanup op (config.deleteMode=smart)', op: 'bili_cleanup' });
  assert.equal(r.gone, true);
  assert.equal(existsSync(target), false);
  const lines = readFileSync(ledger, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 2);              // delete + confirm 两行
  assert.equal(lines[0].kind, 'delete');
  assert.equal(lines[0].actor, 'bili_cleanup op (config.deleteMode=smart)'); // 第二笔：谁让删
  assert.equal(lines[0].bytes, 16);           // 第一笔：删了什么（大小）
  assert.match(lines[0].hash, /^sha256:/);    // 删前哈希
  assert.equal(lines[1].kind, 'confirm');
  assert.equal(lines[1].gone, true);          // 第三笔：回读确认
});

test('删不存在的目标：两笔账+alreadyGone，不报错', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pd2-'));
  const ledger = join(base, 'proof.jsonl');
  const pd = makeProofDelete({ fs, ledgerPath: ledger });
  const r = await pd.deleteWithProof({ target: join(base, 'not-there.png'), actor: 'test' });
  assert.equal(r.alreadyGone, true);
  const lines = readFileSync(ledger, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[1].alreadyGone, true);
});

test('纪律：无 actor 拒删；相对路径拒删', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pd3-'));
  const pd = makeProofDelete({ fs, ledgerPath: join(base, 'proof.jsonl') });
  await assert.rejects(() => pd.deleteWithProof({ target: join(base, 'x.png') }), /actor required/);
  await assert.rejects(() => pd.deleteWithProof({ target: 'x.png', actor: 't' }), /absolute path/);
});

test('readLedger 按 target 过滤可审计', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pd4-'));
  const target = join(base, 'a.png');
  writeFileSync(target, 'x');
  const pd = makeProofDelete({ fs, ledgerPath: join(base, 'proof.jsonl') });
  await pd.deleteWithProof({ target, actor: 'op1' });
  const recs = pd.readLedger(target);
  assert.equal(recs.length, 2);
  assert.equal(pd.readLedger(join(base, 'other.png')).length, 0);
});
