// 写操作格「可还原证明」探针。
//
// 为什么要有它：68 格里有一批格是写盘/写站的，探活把它们标成 SKIP 只是「没跑」，
// 不等于「能用」。这里给出可复现的证明：
//   快照 → 真调 → 比对落盘变化 → 还原 → 再比对确认还原干净。
//
// 硬边界（写进代码，不靠自觉）：
//   LOCAL  只碰本地数据目录里的文件 —— 进这个脚本。
//   REMOTE 会对 B 站产生可见动作（评论/私信/动态/投稿/弹幕/建收藏夹）——
//          一律不进这个脚本。真发之前必须把清单列给主人，点头了再用别的路走。
//
// 用法：
//   node scripts/write-probe.mjs              # 跑全部 LOCAL 格
//   node scripts/write-probe.mjs feedback     # 只跑指定的
//   node scripts/write-probe.mjs --json out.json
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, copyFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DSH_HOME = process.env.DSH_HOME || join(homedir(), ".dsh");
const DATA_DIR = process.env.BILI_DATA_DIR || join(DSH_HOME, "bili-one");
const BACKUP_DIR = join(DATA_DIR, ".write-probe-backup");

// 只走这两处：顶层文件 + ledger/（候选池是 ledger.sqlite）。
// 剩下的子目录（media/frames/cache/.venv/covers/audit/origin/out/logs/credentials）
// 要么是纯缓存产物、要么含凭据、要么几十上百 MB —— 写格不碰它们，
// 全量遍历只会把探针拖到两分钟以上（第一版就是这么超时的）。
const ALLOW_SUBDIRS = new Set(["ledger"]);
const MAX_FILE = 1024 * 1024; // 超过 1MB 只记 signature，不备份

function sha1(buf) {
  return createHash("sha1").update(buf).digest("hex").slice(0, 16);
}

/** 目录快照：rel → { size, sig, path }。sig 用 size+mtimeMs，够判「被写过」且比读内容快两个数量级。 */
function snapshotDir(root) {
  const out = new Map();

  function take(p, rel) {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    out.set(rel, { size: st.size, sig: `${st.size}:${Math.round(st.mtimeMs)}`, path: p });
  }

  let ents = [];
  try {
    ents = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of ents) {
    if (e.isFile()) take(join(root, e.name), e.name);
    else if (e.isDirectory() && ALLOW_SUBDIRS.has(e.name)) {
      let sub = [];
      try {
        sub = readdirSync(join(root, e.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const s of sub) {
        if (s.isFile()) take(join(root, e.name, s.name), `${e.name}/${s.name}`);
      }
    }
  }
  return out;
}

/** 把快照里的小文件整份拷进备份目录（保证还原用的是跑之前的内容）。 */
function backupSnapshot(snap, tag) {
  const dest = join(BACKUP_DIR, tag);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  let n = 0;
  for (const [rel, info] of snap) {
    if (info.size > MAX_FILE) continue; // 太大不备份（超大文件也不在写格的落点上）
    const to = join(dest, rel);
    mkdirSync(dirname(to), { recursive: true });
    try {
      copyFileSync(info.path, to);
      n++;
    } catch {
      /* 拷不动就跳过，还原时按「无备份」处理 */
    }
  }
  return { dir: dest, files: n };
}

/** 跑完再拍一次，比对差异。返回 { changed:[], added:[], removed:[] }。 */
function diffSnapshots(before, after) {
  const changed = [];
  const added = [];
  const removed = [];
  for (const [rel, b] of before) {
    const a = after.get(rel);
    if (!a) {
      removed.push(rel);
      continue;
    }
    if (a.sig !== b.sig) changed.push(rel);
  }
  for (const rel of after.keys()) if (!before.has(rel)) added.push(rel);
  return { changed, added, removed };
}

/** 还原：改动过的从备份拷回，新增的删掉，删除的从备份拷回。返回还原后仍不一致的文件。 */
function restoreSnapshots(before, backup, diff) {
  const bad = [];
  for (const rel of [...diff.changed, ...diff.removed]) {
    const from = join(backup.dir, rel);
    const info = before.get(rel);
    if (!info) continue;
    if (!existsSync(from)) {
      bad.push(`${rel}（备份缺失）`);
      continue;
    }
    mkdirSync(dirname(info.path), { recursive: true });
    try {
      copyFileSync(from, info.path);
    } catch (e) {
      bad.push(`${rel}（还原失败：${e?.message ?? e}）`);
    }
  }
  for (const rel of diff.added) {
    const info = before.get(rel);
    const p = info?.path ?? join(DATA_DIR, rel);
    try {
      rmSync(p, { force: true });
    } catch (e) {
      bad.push(`${rel}（新增项删不掉：${e?.message ?? e}）`);
    }
  }
  // 再拍一次确认
  const after2 = snapshotDir(DATA_DIR);
  for (const [rel, b] of before) {
    const a = after2.get(rel);
    if (!a || a.sig !== b.sig) {
      if (!bad.some((x) => x.startsWith(rel))) bad.push(`${rel}（还原后仍不一致）`);
    }
  }
  for (const rel of after2.keys()) {
    if (!before.has(rel) && !bad.some((x) => x.startsWith(rel))) bad.push(`${rel}（残留新增）`);
  }
  return bad;
}

// LOCAL 格清单：只写本地数据目录、跑完能还原回去的。
// args 是「最小可跑」的入参；room/bvid 用探活里跑通过的那批。
const LOCAL = [
  {
    op: "feedback",
    args: { bvid: "BV1PUWX69EDC", action: "skip" },
    note: "反馈落 feedback.jsonl（追加一行）",
  },
  {
    op: "import",
    args: { bvid: "BV1PUWX69EDC", why: "write-probe 可还原证明" },
    note: "进候选池（写 ledger 目录）",
  },
  {
    op: "candidates",
    args: { action: "stats" },
    note: "只读摸底：证明池子能查（不该产生变化）",
    readOnly: true,
  },
  {
    op: "live_request",
    args: { room_id: "6" },
    note: "待批请求落盘（人点才放行）",
  },
];

function parseArgs(argv) {
  const want = [];
  let json = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--json") json = argv[++i];
    else want.push(argv[i]);
  }
  return { want, json };
}

async function main() {
  const { want, json } = parseArgs(process.argv.slice(2));
  const picks = want.length ? LOCAL.filter((c) => want.includes(c.op)) : LOCAL;
  if (!picks.length) {
    console.error(`没有匹配的格。可选：${LOCAL.map((c) => c.op).join(" / ")}`);
    process.exit(2);
  }

  // 产品箱子：和 tool-probe / op-smoke 同一条路 —— 真插件、真 apply、真 execute。
  const indexUrl = new URL("../index.js", import.meta.url).href;
  const mod = await import(indexUrl);
  if (typeof mod.apply !== "function") {
    console.error("index.js 没导出 apply（拿不到箱子）");
    process.exit(2);
  }

  let boxDef = null;
  const ctx = {
    settings: { get: () => undefined },
    get: () => undefined,
    agents: { currentInitiator: () => undefined },
    webServer: { register: () => {} },
    tools: { register: (def) => { boxDef = def; } },
    effect: () => () => {},
    subagents: undefined,
    log: () => {},
  };
  await mod.apply(ctx, {});

  const boxSpec = boxDef;
  if (!boxSpec?.execute) {
    console.error("没抓到 bili 箱子（tools.register 没收到定义）");
    process.exit(2);
  }

  mkdirSync(BACKUP_DIR, { recursive: true });
  const rows = [];

  for (const c of picks) {
    const t0 = Date.now();
    // 每个格单独拍快照 + 备份：一格崩了不污染下一格。
    const before = snapshotDir(DATA_DIR);
    const backup = backupSnapshot(before, c.op);

    let out = null;
    let err = null;
    try {
      out = await boxSpec.execute({ op: c.op, ...c.args });
    } catch (e) {
      err = e;
    }
    const ms = Date.now() - t0;

    const after = snapshotDir(DATA_DIR);
    const diff = diffSnapshots(before, after);
    const touched = [...diff.changed, ...diff.added, ...diff.removed];
    const bad = restoreSnapshots(before, backup, diff);

    let kind;
    let why = "";
    if (err) {
      kind = "ERR";
      why = String(err?.message ?? err).slice(0, 200);
    } else if (bad.length) {
      kind = "DIRTY";
      why = bad.slice(0, 4).join("；");
    } else if (!touched.length) {
      kind = c.readOnly ? "READ-ONLY" : "NO-CHANGE";
      why = c.readOnly ? "只读摸底，没动盘（预期）" : "调通了但没落盘变化，得看是不是静默失败";
    } else {
      kind = "WRITE-OK";
      why = `落盘 ${touched.length} 处（${touched.slice(0, 3).join(", ")}${touched.length > 3 ? "…" : ""}），已还原`;
    }

    rows.push({
      op: c.op,
      kind,
      ms,
      note: c.note,
      why,
      touched: touched.slice(0, 8),
      out: out === undefined ? null : out,
      err: err ? String(err?.message ?? err) : null,
    });

    const tag = { "WRITE-OK": "[WRITE-OK]", "NO-CHANGE": "[NO-CHANGE]", "READ-ONLY": "[READ-ONLY]", DIRTY: "[DIRTY]", ERR: "[ERR]" }[kind];
    console.log(`${tag} bili_${c.op} ${ms}ms — ${why}`);
    if (c.note) console.log(`            ${c.note}`);
  }

  const tally = rows.reduce((m, r) => ((m[r.kind] = (m[r.kind] ?? 0) + 1), m), {});
  console.log("\n=== 汇总 ===");
  for (const [k, v] of Object.entries(tally)) console.log(`  ${k}  ${v}`);

  if (json) {
    mkdirSync(dirname(json), { recursive: true });
    writeFileSync(json, JSON.stringify({ at: new Date().toISOString(), dataDir: DATA_DIR, rows }, null, 2), "utf8");
    console.log(`\n明细 → ${json}`);
  }

  // 必须硬退出：插件 apply 之后事件循环里还挂着宿主侧的句柄（MCP 客户端 / 定时器），
  // 不 exit 的话探针跑完还要多等两三分钟才自然结束（第一版实测 2m50s）。
  process.exit(rows.some((r) => r.kind === "DIRTY" || r.kind === "ERR") ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
