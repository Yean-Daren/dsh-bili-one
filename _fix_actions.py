# -*- coding: utf-8 -*-
import io, sys

p = "client.js"
s = io.open(p, encoding="utf-8").read()

old = '''        h("button", { "data-bo-panel-refresh": "", onClick: () => v.bvid && window.open("https://www.bilibili.com/video/" + v.bvid, "_blank") }, "\\u5728 B \\u7ad9\\u6253\\u5f00"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => v.bvid && window.__boFloatPlay && window.__boFloatPlay(v.bvid) }, "\\u60ac\\u6d6e\\u64ad\\u653e"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("like") }, "\\ud83d\\udc4d \\u8d5e"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("dislike") }, "\\ud83d\\udc4e \\u8e29"),
        h("button", { "data-bo-panel-refresh": "", onClick: () => sendFb("skip") }, "\\ud83d\\ude10 \\u65e0\\u611f"),'''

new = '''        h("div", { "data-bo-actions": "" },
          h("button", { "data-bo-act": "", onClick: () => v.bvid && window.open("https://www.bilibili.com/video/" + v.bvid, "_blank") }, "\\u5728 B \\u7ad9\\u6253\\u5f00"),
          h("button", { "data-bo-act": "", onClick: () => v.bvid && window.__boFloatPlay && window.__boFloatPlay(v.bvid) }, "\\u60ac\\u6d6e\\u64ad\\u653e"),
          h("button", { "data-bo-act": "", onClick: () => sendFb("like") }, "\\ud83d\\udc4d \\u8d5e"),
          h("button", { "data-bo-act": "", onClick: () => sendFb("dislike") }, "\\ud83d\\udc4e \\u8e29"),
          h("button", { "data-bo-act": "", onClick: () => sendFb("skip") }, "\\ud83d\\ude10 \\u65e0\\u611f"),
        ),'''

n = s.count(old)
if n != 1:
    print("ANCHOR COUNT =", n, "-> abort")
    sys.exit(1)
s = s.replace(old, new)

css_anchor = '    "[data-bo-panel-refresh]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",'
css_new = css_anchor + '''
    "[data-bo-actions]{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0;}",
    "[data-bo-act]{cursor:pointer;font:inherit;font-size:12px;padding:6px 12px;border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);}",
    "[data-bo-act]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}",'''

c = s.count(css_anchor)
if c != 1:
    print("CSS ANCHOR COUNT =", c, "-> abort")
    sys.exit(1)
s = s.replace(css_anchor, css_new)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("OK; new bytes =", len(s.encode("utf-8")))
