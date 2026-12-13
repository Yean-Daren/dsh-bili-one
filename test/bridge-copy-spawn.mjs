// spawn 前副本校验（矩阵:188 补刀）。
// glm 2026-12-13 复验时发现：channel-gate 的副本一致性原先只在 index.js 的 mcpReady() 里做，
// 直连 McpClient（lib/mcp.mjs）那条路绕过去了 —— 副本旧了照样按旧代码跑。
// 这组测试钉两件事：函数真的会覆盖旧副本；它确实长在 spawn 之前。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncBeforeSpawn, McpClient } from "../lib/mcp.mjs";

const dir = () => mkdtempSync(join(tmpdir(), "bili-bridge-sync-"));
const put = (p, s) => writeFileSync(p, s, "utf8");

test("旧副本被覆盖成 vendor 原件的内容", () => {
  const d = dir();
  const vendor = join(d, "mcp_server.py");
  const copy = join(d, "copy.py");
  put(vendor, "# 新版：12 处补丁都在\n");
  put(copy, "# 旧版：什么补丁都没有\n");
  const logs = [];
  const g = syncBeforeSpawn({ vendorScript: vendor, scriptPath: copy, log: (m) => logs.push(m) });
  assert.equal(g.synced, true);
  assert.equal(g.action, "overwritten");
  assert.equal(readFileSync(copy, "utf8"), "# 新版：12 处补丁都在\n");
  assert.equal(logs.length, 1, "覆盖了就该留一句日志");
  assert.match(logs[0], /已同步/);
});

test("已经一致时不写盘、不记日志", () => {
  const d = dir();
  const vendor = join(d, "v.py");
  const copy = join(d, "c.py");
  put(vendor, "same\n");
  put(copy, "same\n");
  const logs = [];
  const g = syncBeforeSpawn({ vendorScript: vendor, scriptPath: copy, log: (m) => logs.push(m) });
  assert.equal(g.action, "identical");
  assert.equal(g.synced, false);
  assert.deepEqual(logs, []);
});

test("副本不存在时从 vendor 铺一份（seeded）", () => {
  const d = dir();
  const vendor = join(d, "v.py");
  const copy = join(d, "missing.py");
  put(vendor, "seed me\n");
  const g = syncBeforeSpawn({ vendorScript: vendor, scriptPath: copy });
  assert.equal(g.action, "seeded");
  assert.equal(existsSync(copy), true);
  assert.equal(readFileSync(copy, "utf8"), "seed me\n");
});

test("没配 vendorScript 就跳过（不能拿空路径去覆盖运行时脚本）", () => {
  const g = syncBeforeSpawn({ vendorScript: null, scriptPath: "whatever.py" });
  assert.equal(g.action, "skipped");
  assert.equal(g.synced, false);
});

test("vendor 原件缺失时不碰副本（不要把副本清空）", () => {
  const d = dir();
  const copy = join(d, "c.py");
  put(copy, "keep me\n");
  const g = syncBeforeSpawn({ vendorScript: join(d, "nope.py"), scriptPath: copy });
  assert.equal(g.action, "vendor-missing");
  assert.equal(readFileSync(copy, "utf8"), "keep me\n");
});

test("接线：校验发生在 runSpawn 之前（否则等于没校）", () => {
  const src = readFileSync(new URL("../lib/mcp.mjs", import.meta.url), "utf8");
  const atSync = src.indexOf("syncBeforeSpawn({");
  const atSpawn = src.indexOf("runSpawn(command, args");
  assert.ok(atSync > 0, "lib/mcp.mjs 里没调 syncBeforeSpawn");
  assert.ok(atSpawn > 0, "lib/mcp.mjs 里找不到 runSpawn");
  assert.ok(atSync < atSpawn, "syncBeforeSpawn 必须在 runSpawn 之前");
});

test("接线：index.js 把 vendor 原件的路径传给 McpClient", () => {
  const src = readFileSync(new URL("../index.js", import.meta.url), "utf8");
  assert.match(src, /vendorScript:\s*join\(HERE,\s*'vendor',\s*'bilibili-mcp',\s*'mcp_server\.py'\)/);
});

test("接线：构造时把 vendorScript 存进 cfg（不然 start 里读不到）", () => {
  const src = readFileSync(new URL("../lib/mcp.mjs", import.meta.url), "utf8");
  assert.match(src, /vendorScript:\s*opts\.vendorScript\s*\?\?\s*deriveVendorScript\(args\)/);
});

test("直连构造不给 vendorScript 时也认得 vendor 桥（矩阵:188 补刀二）", () => {
  const home = mkdtempSync(join(tmpdir(), "bili-mcp-derive-"));
  const direct = new McpClient({ homeDir: home });
  assert.ok(direct.cfg.vendorScript, "直连 McpClient 没推导出 vendorScript，副本漂移会漏过");
  assert.ok(direct.cfg.vendorScript.replace(/\\/g, "/").endsWith("vendor/bili-live/live_mcp.py"),
    "推导出的 vendorScript 不是包内 vendor 桥：" + direct.cfg.vendorScript);

  const other = new McpClient({ command: "python", args: [join(home, "not_bridge.py")] });
  assert.strictEqual(other.cfg.vendorScript, null, "跑的不是 mcp_server.py 就不该认 vendor 桥");
});

test("显式给的 vendorScript 优先，不被推导覆盖", () => {
  const home = mkdtempSync(join(tmpdir(), "bili-mcp-derive2-"));
  const mine = join(home, "my_vendor.py");
  writeFileSync(mine, "x");
  const c = new McpClient({ homeDir: home, vendorScript: mine });
  assert.strictEqual(c.cfg.vendorScript, mine);
});
