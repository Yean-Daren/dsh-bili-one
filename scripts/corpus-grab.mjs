#!/usr/bin/env node
// corpus-grab: 把参考稿件抓成「材料」——简介 + 字幕正文 + 置顶/高赞评论。
// 用途：外部材料库的正文层（上一轮只扫到列表与元数据，字幕/评论正文缺）。
// 用法：node scripts/corpus-grab.mjs [bvid ...]
//      不带参数 → 用 _video-scan/key-videos.json 里全部 bvid
// 落盘：<OUT>/{bvid}-meta.json / -sub.json / -comments.json

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readCred } from '../lib/cred.mjs';
import { getJson, videoInfo, subtitleDirect, commentsDirect } from '../lib/bili.mjs';

const OUT = process.env.CORPUS_OUT
  || 'E:/Workarea/dsh-bili-one-reference-material/_video-scan/corpus';
const REF = 'E:/Workarea/dsh-bili-one-reference-material/_video-scan';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bvidsFromScan() {
  const j = JSON.parse(await readFile(join(REF, 'key-videos.json'), 'utf8'));
  return Object.keys(j);
}

async function grabOne(bvid, cred) {
  const rec = { bvid, at: new Date().toISOString(), errors: [] };

  let cid = 0;
  try {
    const vi = await videoInfo(bvid, cred);
    if (!vi.ok) { rec.errors.push(`meta: ${vi.why || JSON.stringify(vi).slice(0, 120)}`); }
    else {
      const d = vi.data;
      cid = Number(d?.cid || d?.pages?.[0]?.cid || 0);
      rec.meta = {
        bvid, aid: d?.aid, cid,
        title: d?.title, up: d?.owner?.name, mid: d?.owner?.mid,
        pubdate: d?.pubdate, duration: d?.duration, desc: d?.desc,
        tname: d?.tname, desc_v2: d?.desc_v2,
        stat: d?.stat,
        pages: (d?.pages || []).map((p) => ({ cid: p.cid, page: p.page, part: p.part, duration: p.duration })),
      };
    }
  } catch (e) { rec.errors.push(`meta: ${e.message}`); }

  // 字幕正文：subtitleDirect 返回 {ok,via,data:{bvid,cid,language,text,segments}}
  try {
    const sub = await subtitleDirect(bvid, cid, cred);
    if (!sub.ok) rec.errors.push(`sub: ${sub.why || JSON.stringify(sub).slice(0, 120)}`);
    rec.sub = {
      cid,
      ok: !!sub.ok,
      language: sub?.data?.language ?? '',
      segCount: sub?.data?.segments?.length ?? 0,
      textLen: (sub?.data?.text || '').length,
      text: sub?.data?.text || '',
      segments: sub?.data?.segments || [],
    };
  } catch (e) { rec.errors.push(`sub: ${e.message}`); }

  // 评论：commentsDirect 回 {ok,data:{count,comments}}，**不含置顶** —— 置顶单独取 main 的 top
  try {
    const c = await commentsDirect(bvid, cred, { ps: 20, pn: 1, sort: 2 });
    const list = c?.data?.comments ?? [];
    const aid = c?.data?.aid ?? rec.meta?.aid;
    let top = null;
    if (aid) {
      try {
        const q = new URLSearchParams({ oid: String(aid), type: '1', mode: '3', ps: '20', next: '0' });
        const m = await getJson(`https://api.bilibili.com/x/v2/reply/main?${q}`, cred);
        const t = m?.data?.top;
        const tnode = t?.upper || t?.replies?.[0] || null;
        if (tnode) {
          top = {
            rpid: String(tnode.rpid ?? ''),
            rpidDigits: String(tnode.rpid ?? '').length,
            rpidType: typeof tnode.rpid,
            hasRpidStr: tnode.rpid_str !== undefined,
            mid: tnode?.member?.mid,
            u: tnode?.member?.uname,
            like: tnode?.like,
            msg: tnode?.content?.message,
          };
        }
        rec.topKeys = t ? Object.keys(t) : null;
      } catch (e) { rec.errors.push(`top: ${e.message}`); }
    }
    rec.comments = {
      ok: !!c?.ok,
      count: c?.data?.count ?? null,
      top,
      items: list.slice(0, 20).map((r) => ({
        rpid: String(r.rpid ?? ''),
        rpidDigits: String(r.rpid ?? '').length,
        hasRpidStr: r.rpid_str !== undefined,
        u: r?.member?.uname, mid: r?.member?.mid,
        like: r?.like, rc: r?.rcount,
        msg: r?.content?.message,
      })),
    };
  } catch (e) { rec.errors.push(`comments: ${e.message}`); }

  return rec;
}

// 不走 readCred 的严格校验：CRED_REQUIRED 含 buvid4，而线上凭证 buvid4 常为空，
// 一空就整份被弃用（readCred 回 incomplete）→ 只剩匿名，字幕直接拿不到。
// 采材料只要 sessdata 有效就够，缺项按空串补。
const credFile = join(homedir(), '.dsh', 'bili-one', 'bili_credential.json');
const rawCred = JSON.parse(await readFile(credFile, 'utf8'));
const credVal = rawCred?.sessdata
  ? {
      sessdata: rawCred.sessdata,
      bili_jct: rawCred.bili_jct || '',
      buvid3: rawCred.buvid3 || '',
      buvid4: rawCred.buvid4 || '',
      dedeuserid: rawCred.dedeuserid || '',
    }
  : null;
console.log(`cred raw: sessdata=${rawCred?.sessdata ? 'yes' : 'no'} buvid3=${rawCred?.buvid3 ? 'yes' : 'no'} buvid4=${rawCred?.buvid4 ? 'yes' : 'NO'}`);

const argv = process.argv.slice(2);
const bvids = argv.length ? argv : await bvidsFromScan();
await mkdir(OUT, { recursive: true });

console.log(`cred: ${credVal ? 'ok' : 'EMPTY'} | 稿数: ${bvids.length} | 输出: ${OUT}`);

const summary = [];
for (const bvid of bvids) {
  const rec = await grabOne(bvid, credVal);
  const base = join(OUT, bvid);
  if (rec.meta) await writeFile(`${base}-meta.json`, JSON.stringify(rec.meta, null, 2), 'utf8');
  if (rec.sub) await writeFile(`${base}-sub.json`, JSON.stringify(rec.sub, null, 2), 'utf8');
  if (rec.comments || rec.topKeys) await writeFile(`${base}-comments.json`, JSON.stringify({ top: rec.comments?.top ?? null, topKeys: rec.topKeys ?? null, ...(rec.comments || {}) }, null, 2), 'utf8');

  const row = {
    bvid,
    title: (rec.meta?.title || '').slice(0, 26),
    descLen: (rec.meta?.desc || '').length,
    subSegs: rec.sub?.segCount ?? 0,
    subLang: rec.sub?.language || '',
    cmts: rec.comments?.items?.length ?? 0,
    topHit: rec.comments?.top ? 1 : 0,
    rpidDigits: rec.comments?.items?.[0]?.rpidDigits ?? 0,
    err: rec.errors.length,
  };
  summary.push({ ...row, errors: rec.errors });
  console.log(JSON.stringify(row));
  await sleep(900);
}

console.log('\n=== 汇总 ===');
console.log(`稿 ${summary.length} | 有字幕 ${summary.filter((r) => r.subSegs > 0).length} | 有评论 ${summary.filter((r) => r.cmts > 0).length} | 有置顶 ${summary.filter((r) => r.topHit).length} | 带错 ${summary.filter((r) => r.err).length}`);
await writeFile(join(OUT, '_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
