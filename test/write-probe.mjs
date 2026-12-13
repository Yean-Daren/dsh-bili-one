// 写格「可还原证明」探针的守卫测试。
//
// 这里守三件事：
//   1. 脚本在，且 LOCAL 清单里有那几格（跑不跑是脚本的事，清单丢了就没人跑了）；
//   2. 硬边界写死在文件里 —— REMOTE 格（评论/私信/动态/投稿/弹幕/建收藏夹）不进脚本，
//      真发之前必须有人点头；
//   3. 收尾硬退出 —— 不 exit 的话 apply 之后残留句柄会把 3 秒的探针拖成三分钟。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = readFileSync(join(ROOT, "scripts", "write-probe.mjs"), "utf8");

test("write-probe 脚本在，且导入了真插件（走 box.execute，不是另写一套）", () => {
  assert.match(SRC, /^\/\/ 写操作格「可还原证明」探针/m, "文件头说明被删了");
  assert.match(SRC, /const indexUrl = new URL\("\.\.\/index\.js", import\.meta\.url\)\.href;/, "没走真插件入口");
  assert.match(SRC, /await mod\.apply\(ctx, \{\}\);/, "没真 apply");
  assert.match(SRC, /boxSpec\.execute\(\{ op: c\.op, \.\.\.c\.args \}\)/, "没真 execute");
});

test("LOCAL 清单覆盖已知写盘格（feedback / import / live_request）", () => {
  for (const op of ["feedback", "import", "live_request"]) {
    assert.ok(SRC.includes(`op: "${op}"`), `LOCAL 清单里没有 ${op}`);
  }
});

test("远端写格一个都不许出现在脚本里（要发之前必须有人点头）", () => {
  // 这些格会在 B 站产生可见动作，出现在探针里就等于「脚本自己会去发」。
  for (const op of ["reply", "del", "triple", "send_message", "send_dynamic", "upload", "fav_create", "favorite", "live_send"]) {
    assert.ok(!SRC.includes(`op: "${op}"`), `远端写格 ${op} 混进了探针清单`);
  }
});

test("快照只走顶层 + ledger/（全量遍历会把探针拖到几分钟）", () => {
  assert.match(SRC, /const ALLOW_SUBDIRS = new Set\(\["ledger"\]\);/, "子目录白名单被改了");
  assert.match(SRC, /sig: `\$\{st\.size\}:\$\{Math\.round\(st\.mtimeMs\)\}`/, "变化判定不再用 size+mtime（会退化成读全文哈希）");
});

test("还原三步齐：备份 → 拷回 → 再拍一次确认", () => {
  assert.match(SRC, /function backupSnapshot/, "缺备份");
  assert.match(SRC, /function restoreSnapshots/, "缺还原");
  assert.match(SRC, /还原后仍不一致/, "缺还原后的二次确认");
});

test("末尾硬退出（不 exit 会多挂两三分钟）", () => {
  assert.match(SRC, /process\.exit\(rows\.some/, "收尾没硬退出");
});
