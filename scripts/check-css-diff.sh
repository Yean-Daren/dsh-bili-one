#!/usr/bin/env bash
# 缺 CSS 检查：client.js 里用到的 data-bo-* 属性，是否都有对应 [data-bo-*] 规则。
# 用法：bash scripts/check-css-diff.sh   退出码 1 = 有缺失
set -euo pipefail
cd "$(dirname "$0")/.."
used=$(mktemp); defined=$(mktemp)
trap 'rm -f "$used" "$defined"' EXIT
grep -oE '"data-bo-[a-z0-9-]+"' client.js | tr -d '"' | sort -u > "$used"
grep -oE '\[data-bo-[a-z0-9-]+\]' client.js | tr -d '[]' | sort -u > "$defined"
miss=$(comm -23 "$used" "$defined" || true)
if [ -n "$miss" ]; then
  echo "FAIL 缺 CSS（用了属性但没写样式）："
  echo "$miss"
  exit 1
fi
echo "OK $(wc -l < "$used" | tr -d ' ') 个 data-bo-* 属性全部有 CSS"

# DUPLICATE-CHECK (F5b lessons): same data-bo-* selector defined twice => fail
DUP=$(grep -oE '"\[data-bo-[a-z-]+\]\{"' client.js | sort | uniq -d)
if [ -n "$DUP" ]; then echo "FAIL duplicate selector: $DUP"; exit 1; fi
