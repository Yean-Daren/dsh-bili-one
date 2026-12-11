// ASR 转写文本缓存尾哨兵（施工单 R-4③，2026-12-11）
// 落点说明：lib/asr.mjs 只管模型/venv 检测；bili_subtitle 是网络字幕直连无本地缓存；
// asr-local（_bili-asr.py 转写）的文本产物此前直接写文件、无完整性标识——中断留下的半截
// 会被当有效缓存复用。本模块统一「转写文本缓存」的读写：尾哨兵 + 原子落盘，半截=无效。
export const SENTINEL = '#__END__'; // 尾哨兵行：写完整才追加；读到它才算完整命中

export function makeAsrCache({ fs, dir, clock = () => Date.now() }) {
  const pathFor = (bvid) => join(dir, `asr-${String(bvid || '').replace(/[^0-9A-Za-z]/g, '')}.txt`);

  // read：哨兵缺失 = 半截 = miss（不删，留给 cleanup/proof-delete 处理；调用方知道 why）
  function read(bvid) {
    const p = pathFor(bvid);
    if (!fs.existsSync(p)) return { hit: false, why: 'not-found' };
    let raw;
    try { raw = fs.readFileSync(p, 'utf8'); } catch (e) { return { hit: false, why: 'read-error', error: String(e) }; }
    const idx = raw.lastIndexOf(SENTINEL);
    if (idx < 0) return { hit: false, why: 'no-sentinel（半截产物，无效）', path: p };
    const body = raw.slice(0, idx).replace(/\r?\n$/, '');
    let meta = null;
    try { meta = JSON.parse(body.slice(0, body.indexOf('\n') >= 0 ? body.indexOf('\n') : 0) || '{}'); } catch {}
    return { hit: true, text: body.slice(body.indexOf('\n') >= 0 ? body.indexOf('\n') + 1 : 0), meta, path: p };
  }

  // write：原子落盘（tmp + rename）+ 末尾哨兵。中断时 tmp 被 rename 掉之前不会生效。
  function write(bvid, text, meta = {}) {
    fs.mkdirSync(dir, { recursive: true });
    const p = pathFor(bvid);
    const tmp = `${p}.${process.pid}.${clock()}.tmp`;
    const head = JSON.stringify({ bvid, savedAt: new Date(clock()).toISOString(), ...meta });
    fs.writeFileSync(tmp, head + '\n' + String(text ?? '') + '\n' + SENTINEL + '\n', 'utf8');
    fs.renameSync(tmp, p);
    return { path: p, bytes: fs.statSync(p).size };
  }

  // sweep：清理无哨兵的半截产物（只删半截，完整缓存不动）
  function sweep() {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const n of fs.readdirSync(dir)) {
      if (!n.startsWith('asr-') || !n.endsWith('.txt')) continue;
      const p = join(dir, n);
      const raw = fs.readFileSync(p, 'utf8');
      if (!raw.includes(SENTINEL)) { out.push(p); }
    }
    return out;
  }

  return { read, write, sweep, pathFor };
}

import { join } from 'node:path';
