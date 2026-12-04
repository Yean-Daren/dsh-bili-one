#!/usr/bin/env bash
# 给 bili-one 铺 Python 环境（等价于插件里的 bili_setup，但可以脱离 DSH 直接跑）
set -u
H="/c/Users/72357/.dsh/bili-one"
SRC="/d/Workarea/dsh-bili-one/vendor/bilibili-mcp"
PY="/c/Users/72357/AppData/Local/Programs/Python/Python312/python.exe"
LOG="$H/install.log"

mkdir -p "$H"
: > "$LOG"
say() { echo "$@" | tee -a "$LOG"; }

say "=== $(date -Is) setup start ==="
cp "$SRC/mcp_server.py" "$H/mcp_server.py" && say "copied mcp_server.py"
cp "$SRC/requirements.txt" "$H/requirements.txt" && say "copied requirements.txt"

if [ ! -x "$H/.venv/Scripts/python.exe" ]; then
  say "creating venv with $PY"
  "$PY" -m venv "$H/.venv" 2>&1 | tee -a "$LOG"
fi

VPY="$H/.venv/Scripts/python.exe"
"$VPY" --version 2>&1 | tee -a "$LOG"

say "upgrading pip"
"$VPY" -m pip install --upgrade pip 2>&1 | tail -5 | tee -a "$LOG"

say "installing requirements（这一步最慢，等着）"
"$VPY" -m pip install -r "$H/requirements.txt" 2>&1 | tail -30 | tee -a "$LOG"

say "self check"
"$VPY" -c "import mcp, bilibili_api; print('import ok')" 2>&1 | tee -a "$LOG"

say "=== $(date -Is) setup done ==="
