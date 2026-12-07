import fs from 'fs';
const src = fs.readFileSync('E:/Workarea/projects/dsh-bili-one/client.js','utf8');
// 1) signatures
const sigs = {};
const sigRe = /function ([A-Z][A-Za-z]*)\s*\(([^)]*)\)\s*\{/g;
let m;
while ((m = sigRe.exec(src))) {
  const name = m[1], params = m[2];
  const dm = params.match(/\{([^}]*)\}/);
  sigs[name] = dm ? dm[1].split(',').map(s=>s.trim()).filter(Boolean) : [];
}
// 2) calls h(X, { ... }) — [^}]* spans newlines, props objects have no top-level nested {}
const callRe = /\bh\(\s*([A-Z][A-Za-z]*)\s*,\s*\{([^}]*)\}/g;
const issues = [];
let total = 0, checked = 0;
const noSig = new Set();
while ((m = callRe.exec(src))) {
  total++;
  const name = m[1], body = m[2];
  const line = src.slice(0, m.index).split('\n').length;
  // crude top-level key extraction: sequences like key: or key= — filter later manually
  const propRe = /(?:^|[,(]\s*)([A-Za-z_$][\w$]*)\s*[:=]/g;
  let p; const props = [];
  while ((p = propRe.exec(body))) { if (!props.includes(p[1])) props.push(p[1]); }
  if (!sigs[name]) { noSig.add(name); continue; }
  checked++;
  const bad = props.filter(x => !sigs[name].includes(x) && !['key','style','className','onClick','onInput','ref','title','type','value','placeholder','disabled','src','alt','id'].includes(x));
  if (bad.length) issues.push({ line, name, bad, sig: sigs[name].join(',') });
}
console.log('h() calls with props total:', total, '| against known sigs:', checked);
console.log('components called but NO signature found:', [...noSig].join(', ') || '(none)');
console.log('--- suspicious props (after crude parse, verify manually):');
console.log(JSON.stringify(issues, null, 1));
