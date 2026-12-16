// vendor 补丁守卫的测试 —— 守的是「重新 vendor 后 13 处改动还在不在」。
// 脚本本身在 scripts/vendor-patch-check.mjs，这里复用它的 CHECKS 表，不复制一份。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VENDOR_FILE, CHECKS, check, stripComments } from "../scripts/vendor-patch-check.mjs";

const src = readFileSync(VENDOR_FILE, "utf8");

test("真实 vendor 文件：14 处补丁全在位", () => {
  const rows = check(src);
  assert.equal(rows.length, 14);
  const bad = rows.filter((r) => !r.ok);
  assert.deepEqual(
    bad.map((r) => `${r.no}${r.missing.length ? " 缺" + r.missing.map(String) : ""}${r.backslid.length ? " 回退" + r.backslid.map(String) : ""}`),
    [],
    "有补丁不在位（上游重新 vendor 过？照文件头清单补回来）",
  );
});

test("检查表覆盖 ①②…⑭ 十四个编号，不缺号不重号", () => {
  const nos = CHECKS.map((c) => c[0]);
  assert.deepEqual(nos, ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭"]);
});

test("每一条都得有「必须存在」的正向证据", () => {
  for (const [no, what, must] of CHECKS) {
    assert.ok(must.length > 0, `${no} ${what} 没有正向探测串`);
  }
});

test("注释里的回退写法不算回退（⑫ 曾因文件头注释误报）", () => {
  const fake = [
    "#!/usr/bin/env python3",
    '#      ⑫ 别写成 "segments": len(texts) 那种样子',
    '        "segments": segments,',
  ].join("\n");
  assert.ok(!stripComments(fake).includes("len(texts)"));
  assert.equal(check(fake).find((r) => r.no === "⑫").backslid.length, 0);
});

test("真回退必须被抓：segments 退回 len(texts)", () => {
  const broken = src.replace('"segments": segments', '"segments": len(texts)');
  assert.notEqual(broken, src, "替换没生效，测试自身失效");
  const r = check(broken).find((x) => x.no === "⑫");
  assert.equal(r.ok, false);
  assert.equal(r.backslid.length, 1);
});

test("补丁被上游覆盖必须被抓：抽掉原子写", () => {
  const broken = src.replace(/os\.replace\(/g, "shutil.move(");
  const r = check(broken).find((x) => x.no === "③");
  assert.equal(r.ok, false);
  assert.equal(r.missing.length, 1);
});
