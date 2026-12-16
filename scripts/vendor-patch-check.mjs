#!/usr/bin/env node
// vendor 补丁守卫 —— vendor/bilibili-mcp/mcp_server.py 是从上游
// AGI_Ananas/bilibili-mcp（MIT）vendor 进来的，本插件在它上面加了 12 处改动。
// 上游重新 vendor 会整文件覆盖，这 12 处漏一处就是少一道闸 —— 而人肉记清单会漏：
// 这份清单曾经跳过 ⑧⑨ 两条、⑫ 还被错放到 shebang 前面，都是靠这个脚本才发现的。
//
// 用法：node scripts/vendor-patch-check.mjs        （全过 exit 0，缺一条 exit 1）
// 也当模块导入：test/vendor-patch.mjs 复用 CHECKS 表。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
export const VENDOR_FILE = join(root, "vendor", "bilibili-mcp", "mcp_server.py");

// [编号, 说明, 必须存在, 必须不存在]
export const CHECKS = [
  ["①", "工具白名单替身（名单外的工具连名字都不出现）", [/_ALLOWED/], []],
  ["②", "凭证读取容错 + utf-8 + dict 校验", [/isinstance\(data, dict\)/], []],
  ["③", "凭证原子写（先 .tmp 再 os.replace）", [/os\.replace\(/], []],
  ["④", "评论风控异常带进返回（不伪装成 0 条）", [/fetch_error/], []],
  ["⑤", "reply 回执带 rpid/rpid_str/root/parent", [/rpid_str/], []],
  ["⑥", "@ / 回复整理成统一形状", [/business_id/], []],
  ["⑦", "bvid 参数也接受纯数字 aid", [/bvid\.isdigit\(\)/], []],
  ["⑧", "bili_fav_create 直连建收藏夹", [/\/x\/v3\/fav\/folder\/add/], []],
  ["⑨", "dedeuserid 守卫（缺了明确报错）", [/dedeuserid/], []],
  ["⑩", "私信读（分享卡片 msg_type 7/8）", [/msg_type/], []],
  ["⑪", "私信会话列表", [/dm_sessions/], []],
  ["⑫", "字幕 segments 是数组 / 评论带 top", [/"segments": segments/, /"top":/], [/"segments": len\(/]],
  ["⑬", "video_info 带 owner 对象（mid 是 user_info/user_videos 的唯一入参）", [/"mid": info\.get\("owner", \{\}\)\.get\("mid"\)/], []],
  ["⑭", "私信 content 解析兜住非 dict（裸数字 content 会崩 int.get）", [/isinstance\(c, dict\)/], []],
];

// 只在「真代码」上判断：文件头的清单注释本身就会提到 `"segments": len(texts)`
// 这类回退写法，不剥掉会把注释当成回退证据（第一次跑就这么误报过 ⑫）。
export function stripComments(src) {
  return src
    .split("\n")
    .map((l) => l.replace(/^\s*#.*$/, ""))
    .map((l) => l.replace(/\s+#\s.*$/, ""))
    .join("\n");
}

export function check(raw) {
  const src = stripComments(raw);
  return CHECKS.map(([no, what, must, mustNot]) => {
    const missing = must.filter((re) => !re.test(src));
    const backslid = mustNot.filter((re) => re.test(src));
    return { no, what, ok: missing.length === 0 && backslid.length === 0, missing, backslid };
  });
}

const invokedDirectly =
  process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("vendor-patch-check.mjs");

if (invokedDirectly) {
  const src = readFileSync(VENDOR_FILE, "utf8");
  const rows = check(src);
  let bad = 0;
  for (const r of rows) {
    if (r.ok) {
      console.log(`OK   ${r.no} ${r.what}`);
    } else {
      bad++;
      const why = [
        r.missing.length ? `缺 ${r.missing.map(String).join(" / ")}` : "",
        r.backslid.length ? `回退 ${r.backslid.map(String).join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("；");
      console.log(`FAIL ${r.no} ${r.what} —— ${why}`);
    }
  }
  console.log(`\n${rows.length - bad}/${rows.length} 处在位`);
  if (bad) {
    console.log("上游重新 vendor 后照文件头的清单把这 12 处补回来。");
    process.exit(1);
  }
}
