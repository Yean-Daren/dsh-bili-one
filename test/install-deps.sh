#!/usr/bin/env bash
# 给 bili-one 铺 Python 依赖（换清华镜像；venv 已存在则跳过创建）
set -u
H="/c/Users/72357/.dsh/bili-one"
SRC="/d/Workarea/dsh-bili-one/vendor/bilibili-mcp"
PY312="/c/Users/72357/AppData/Local/Programs/Python/Python312/python.exe"
LOG="$H/install.log"
MIRROR="https://pypi.tuna.tsinghua.edu.cn/simple"

mkdir -p "$H"
say() { echo "$@" | tee -a "$LOG"; }

say "=== $(date -Is) deps start ==="
cp "$SRC/mcp_server.py" "$H/mcp_server.py" 2>/dev/null
cp "$SRC/requirements.txt" "$H/requirements.txt" 2>/dev/null

if [ ! -x "$H/.venv/Scripts/python.exe" ]; then
  say "creating venv"
  "$PY312" -m venv "$H/.venv" 2>&1 | tee -a "$LOG"
fi
VPY="$H/.venv/Scripts/python.exe"
say "python: $("$VPY" --version 2>&1)"

say "installing requirements from tuna mirror（边装边写日志）"
"$VPY" -m pip install -r "$H/requirements.txt" \
  -i "$MIRROR" --trusted-host pypi.tuna.tsinghua.edu.cn \
  --timeout 60 --retries 3 --progress-bar off 2>&1 | tee -a "$LOG"
rc=${PIPESTATUS[0]}
say "pip exit=$rc"

say "self check"
"$VPY" -c "import mcp, bilibili_api; print('import ok')" 2>&1 | tee -a "$LOG"
say "=== $(date -Is) deps done rc=$rc ==="
exit "$rc"
