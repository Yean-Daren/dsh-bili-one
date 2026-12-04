// up.mjs — 投稿：biliup 二进制封装。
// 底模 dsh-bilibili-upload/lib/args.mjs + upload.mjs 语义照搬（2026-12-03 吸收批次④）。
// 纪律：dryRun 默认 true（比底模的 onlySelf=true 再加一闸），真传必须 force（写闸）。
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { existsSync } from 'node:fs';

export const DEFAULT_TID = 188;
/** biliup 要求定时发布至少提前 4 小时。 */
export const PUBLISH_LEAD_MS = 4 * 60 * 60 * 1000;

/** 子进程封装：spawn 不抛错、超时 kill、输出全收（底模 upload.mjs:6-31 同款）。 */
export function runBiliup(command, args, { timeoutMs = 1800000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { cwd: dirname(command), shell: false, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error) });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: `${stderr}${error}` }); });
  });
}

/** publishAt 三死线：10 位格式 / 未来 / ≥4h（底模 args.mjs:7-31 同款）。 */
export function normalizePublishAt(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (!/^\d{10}$/.test(text)) {
    throw new Error(`publishAt 必须是 10 位 Unix 秒时间戳，收到 "${text}"`);
  }
  const timestamp = Number(text);
  if (timestamp <= Math.floor(now / 1000)) {
    throw new Error(`publishAt 是过去时间（${new Date(timestamp * 1000).toISOString()}），请给未来时间`);
  }
  if (timestamp * 1000 < now + PUBLISH_LEAD_MS) {
    throw new Error(`publishAt 距离现在不足 4 小时；最早可定到 ${new Date(now + PUBLISH_LEAD_MS).toISOString()}`);
  }
  return timestamp;
}

/** 标签归一：数组或逗号串，去空、小写去重、逗号 join（底模 args.mjs:36-52 同款）。 */
export function normalizeTags(tags) {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const tag = String(item ?? '').trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out.join(',');
}

/** 活动话题 id：≤10 位数字（底模 args.mjs:57-67 同款）。 */
export function normalizeMissionId(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (!/^\d{1,10}$/.test(text)) {
    throw new Error(`missionId 必须是 10 位以内数字，收到 "${text}"`);
  }
  return text;
}

/** 版权：1=自制（默认）2=转载（底模 args.mjs:70-79 同款）。 */
export function normalizeCopyright(value) {
  if (value === undefined || value === null || value === '') return '1';
  const text = String(value).trim();
  if (text !== '1' && text !== '2') {
    throw new Error(`copyright 只能是 1（自制/原创）或 2（转载），收到 "${text}"`);
  }
  return text;
}

/** 拼 `biliup upload` 参数（纯函数，底模 args.mjs:81-103 同款）。 */
export function buildUploadArgs({ video, title, desc = '', tags = [], tid = DEFAULT_TID, cover = '', onlySelf = true, submit = 'app', publishAt, missionId, copyright }) {
  if (!video) throw new Error('video is required');
  if (!title) throw new Error('title is required');
  const args = [
    'upload', String(video),
    '--title', String(title),
    '--desc', String(desc),
    '--tag', normalizeTags(tags),
    '--tid', String(tid),
    '--copyright', normalizeCopyright(copyright),
    '--submit', String(submit),
  ];
  if (cover) args.push('--cover', String(cover));
  if (onlySelf) args.push('--is-only-self', '1');
  const dtime = normalizePublishAt(publishAt);
  if (dtime !== undefined) args.push('--dtime', String(dtime));
  const mission = normalizeMissionId(missionId);
  if (mission !== undefined) args.push('--mission-id', mission);
  return args;
}

/** 从输出抓 bvid/aid（底模 args.mjs:121-128 同款正则）。 */
export function parseUploadResult(output) {
  const text = String(output ?? '');
  const bvid =
    /"bvid"\s*:\s*(?:String\()?"([^"]+)"/.exec(text)?.[1] ??
    /\b(BV[0-9A-Za-z]{10})\b/.exec(text)?.[1] ??
    null;
  const aidRaw = /"aid"\s*:\s*(?:Number\()?(\d+)/.exec(text)?.[1] ?? null;
  return { bvid, aid: aidRaw ? Number(aidRaw) : null };
}

/** 前置检查：biliup 在不在、cookies.json 登录没（底模 index.js:168-186 语义）。 */
export function uploadCheck(biliupPath) {
  const lines = [];
  const binOk = Boolean(biliupPath) && existsSync(biliupPath);
  lines.push(`biliup: ${biliupPath ? (binOk ? biliupPath : `MISSING（${biliupPath}）`) : '未传 biliupPath 参数'}`);
  const cookiePath = biliupPath ? `${dirname(biliupPath)}\\cookies.json` : '';
  const cookieOk = cookiePath ? existsSync(cookiePath) : false;
  lines.push(`cookies: ${cookieOk ? cookiePath : `${cookiePath || '未知'}（缺失：先在 biliup 目录跑一次 biliup login 扫码）`}`);
  return { ok: binOk && cookieOk, lines, cookiePath };
}

/** 真投稿：runBiliup(upload 参数) + parseUploadResult（底模 upload.mjs:32-60 同款）。 */
export async function uploadVideo(opts, { timeoutMs } = {}) {
  const args = buildUploadArgs(opts);
  const result = await runBiliup(opts.biliupPath, args, { timeoutMs });
  const parsed = parseUploadResult(`${result.stdout}\n${result.stderr}`);
  return {
    ok: result.code === 0 && Boolean(parsed.bvid),
    code: result.code,
    bvid: parsed.bvid,
    aid: parsed.aid,
    stdout: result.stdout,
    stderr: result.stderr,
    args,
  };
}
