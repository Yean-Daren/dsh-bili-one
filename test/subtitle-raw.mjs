/**
 * test/subtitle-raw.mjs —— getJson raw 模式（字幕正文裸 JSON 无 code 外壳）
 * ============================================================================
 * 背景（2026-12-12 实测 BV1EPnG6DEJC）：B 站字幕正文 URL（aisubtitle.hdslb.com）
 * 直接返回 {type:"AIsubtitle",lang,version,body:[…]}，**没有 {code,data} 外壳**。
 * 旧 getJson 一律 `if (j?.code !== 0)` 判失败 → undefined !== 0 成立 →
 * bili_subtitle 恒报「B 站返回错误码 NaN」、segments 恒空。
 *
 * 这里钉四件事：
 *   ① raw 模式：无 code 的裸 JSON 判成功，data 就是原对象
 *   ② 默认模式不放松：同一份裸 JSON 仍判失败（raw 是显式开关，不改默认契约）
 *   ③ raw 模式下 code 存在且非 0 仍判失败（不能因为 raw 就把 -404 放过）
 *   ④ subtitleDirect 源码必须带 raw 参数（接线断言，防止只测 lib 不测产品）
 * ============================================================================
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { getJson } from '../lib/bili.mjs';

const FAKE_SUB = {
  font_size: 0.4,
  type: 'AIsubtitle',
  lang: 'zh',
  version: 'v1.7.0.4',
  body: [
    { from: 6.6, to: 8.4, sid: 1, content: '欢迎回来' },
    { from: 9.78, to: 11.54, sid: 2, content: '各位上午好' },
  ],
};

/** 起一个只服务三个固定路径的本地服务，返回 base url 与 close。 */
async function serve() {
  const srv = createServer((req, res) => {
    const send = (obj, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (req.url.startsWith('/bare')) return send(FAKE_SUB); // 裸 JSON、无 code
    if (req.url.startsWith('/errcode')) return send({ code: -404, message: '啥都木有', data: null });
    if (req.url.startsWith('/wrapped')) return send({ code: 0, message: '0', data: { body: FAKE_SUB.body } });
    return send({ code: -999, message: '未知路径' }, 404);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => srv.close(r)) };
}

test('① raw 模式：无 code 的裸 JSON 判成功，data 是原对象', async () => {
  const { base, close } = await serve();
  try {
    const r = await getJson(`${base}/bare`, null, 8000, { raw: true });
    assert.equal(r.ok, true, `应成功，实际 why=${r.why}`);
    assert.equal(r.data.type, 'AIsubtitle');
    assert.equal(r.data.body.length, 2);
    assert.equal(r.data.body[0].content, '欢迎回来');
  } finally {
    await close();
  }
});

test('② 默认模式不放松：同一份裸 JSON 仍判失败', async () => {
  const { base, close } = await serve();
  try {
    const r = await getJson(`${base}/bare`, null, 8000);
    assert.equal(r.ok, false, '不带 raw 时无 code 必须判失败（保持原契约）');
  } finally {
    await close();
  }
});

test('③ raw 模式下 code 存在且非 0 仍判失败', async () => {
  const { base, close } = await serve();
  try {
    const r = await getJson(`${base}/errcode`, null, 8000, { raw: true });
    assert.equal(r.ok, false, '-404 不能因为 raw 就被放过');
  } finally {
    await close();
  }
});

test('④ 有 {code:0,data} 外壳时 raw 模式照常剥壳', async () => {
  const { base, close } = await serve();
  try {
    const r = await getJson(`${base}/wrapped`, null, 8000, { raw: true });
    assert.equal(r.ok, true);
    assert.equal(r.data.body.length, 2, 'raw 只针对无 code 的裸对象，有壳照常取 data');
  } finally {
    await close();
  }
});

test('⑤ 接线断言：subtitleDirect 拉正文必须传 raw，且 body 双形状兜底', () => {
  const src = readFileSync(new URL('../lib/bili.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('const jr = await getJson(full, cred');
  assert.ok(at > 0, '找不到字幕正文拉取那一行');
  const line = src.slice(at, src.indexOf('\n', at)).trim();
  assert.match(line, /raw:\s*true/, `字幕正文必须走 raw 模式，实际：${line}`);
  assert.ok(
    src.includes('jr.data?.body ?? jr.data?.data?.body'),
    'body 必须兼容「顶层 body」与「data.body」双形状',
  );
});
