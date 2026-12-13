import io, re
src = io.open('index.js', encoding='utf-8').read()
lines = src.split('\n')
OPS = ['bili_setup','bili_login_start','bili_feedback','bili_fav_create','bili_favorite','bili_import','bili_reply','bili_del','bili_triple','bili_send_message','bili_send_dynamic','bili_upload','bili_live_request','bili_live_send','bili_live_watch_start','bili_live_audio_start']
NET_PAT = re.compile(r"call\('bili_|jget\(|jpost\(|postJson|api\.get|api\.post|sendLiveMcp|\.post\(|rawGet\(|rawPost\(|wbiGet|signed\(|directGet|searchDirect|commentsDirect|subtitleDirect|audioDirect|liveCall\(|postForm")
for op in OPS:
    starts = [i for i, l in enumerate(lines) if re.search(r"name:\s*'%s'" % op, l)]
    if not starts:
        print(f"{op}: NOT-FOUND"); continue
    s = starts[0]
    # execute 函数体范围：从 s 到下一个 "    name:" 或 200 行
    e = s + 1
    depth = 0
    seen_exec = False
    body_start = None
    for j in range(s, min(s + 260, len(lines))):
        l = lines[j]
        if not seen_exec and re.search(r"async\s+execute|execute\s*\(", l):
            seen_exec = True; body_start = j
        if seen_exec and j > body_start and re.match(r"^    name:\s*'", l):
            e = j; break
        if seen_exec and j > body_start and re.match(r"^  \},?\s*$", l):
            e = j; break
        e = j
    net = [(k + 1, lines[k].strip()[:90]) for k in range(s, e) if NET_PAT.search(lines[k])]
    print(f"=== {op} def@{s+1} execBody={s+1}-{e+1}")
    for k, t in net[:8]:
        print(f"  L{k}: {t}")
