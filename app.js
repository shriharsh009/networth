const CATS = ['Cash', 'Fixed income', 'Retirement', 'Property', 'Investments'];
const TABS = ['Overview', 'Holdings', 'History', 'Debt/Gold', 'Demat', 'Settings'];
const $ = (s) => document.querySelector(s);
const view = $('#view'), nav = $('#tabs'), file = $('#file');
let data = null, tab = 0, range = 12, pick = null, error = '';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const full = (n) => (n < 0 ? '−' : '') + '₹' + Math.abs(Math.round(n)).toLocaleString('en-IN');
const short = (n) => { const a = Math.abs(n), s = n < 0 ? '−' : ''; return s + '₹' + (a >= 1e7 ? (a / 1e7).toFixed(2) + ' Cr' : a >= 1e5 ? (a / 1e5).toFixed(2) + ' L' : Math.round(a).toLocaleString('en-IN')); };
const amt = (n, f = full) => `<span class="amt">${f(n)}</span>`;
const label = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const sum = (a, k = 'value') => a.reduce((s, x) => s + x[k], 0);
const row = (a, b) => `<div class="row"><div>${a}</div><div>${b}</div></div>`;
function change(cur, prev) {
  if (!prev) return '';
  const d = cur - prev.net ;
  return `<span class="${d < 0 ? 'down' : 'up'}">${d < 0 ? '▼' : '▲'} ${amt(Math.abs(d), short)} (${Math.abs((d / prev.net) * 100).toFixed(2)}%)</span>`;
}

/* storage: parsed data stays in this app's IndexedDB */
function db(mode, fn) {
  return new Promise((res, rej) => {
    const o = indexedDB.open('networth', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const t = o.result.transaction('kv', mode), r = fn(t.objectStore('kv'));
      t.oncomplete = () => { o.result.close(); res(r.result); };
      t.onerror = t.onabort = () => { o.result.close(); rej(t.error); };
    };
  });
}

function chart(list) {
  if (list.length < 2) return '';
  const v = list.map((m) => m.net), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((n, i) => [(i / (v.length - 1)) * 340 + 5, 165 - ((n - lo) / span) * 150]);
  const line = pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ');
  return `<svg id="chart" viewBox="0 0 350 180" preserveAspectRatio="none" role="img" aria-label="Net worth over time">
  <polygon points="5,180 ${line} 345,180" fill="var(--accent)" opacity=".12"/>
  <polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
  <line id="cursor" y1="0" y2="180" stroke="var(--dim)" vector-effect="non-scaling-stroke" visibility="hidden"/></svg>
  <div class="row dim"><div>${label(list[0].month)}</div><div>${label(list[list.length - 1].month)}</div></div>
  <div id="tip" class="dim">Touch the chart to see a month. Low ${amt(lo, short)}, high ${amt(hi, short)}.</div>`;
}

const pages = [
  function overview() {
    const m = data.months, cur = m[m.length - 1], prev = m[m.length - 2], list = range ? m.slice(-range - 1) : m;
    let h = `<h1>Net Worth</h1><div class="card"><div class="dim">${label(cur.month)}</div><div class="big">${amt(cur.net, short)}</div><div class="dim">${amt(cur.net)}</div><div>${change(cur.net, prev)} <span class="dim">vs previous month</span></div></div>
    <div class="card">${chart(list)}<div class="seg">${[[6, '6M'], [12, '1Y'], [36, '3Y'], [0, 'All']].map(([r, t]) => `<button data-range="${r}" class="${r === range ? 'on' : ''}">${t}</button>`).join('')}</div></div>`;
    if (cur.parts) {
      const total = cur.parts.reduce((a, b) => a + Math.max(b, 0), 0);
      h += `<h2>Allocation</h2><div class="card"><div class="bar">${cur.parts.map((p, i) => `<i style="width:${(Math.max(p, 0) / total) * 100}%;background:var(--c${i})"></i>`).join('')}</div>
      ${cur.parts.map((p, i) => row(`<span class="dot" style="background:var(--c${i})"></span>${CATS[i]} <span class="dim">${((p / total) * 100).toFixed(1)}%</span>`, amt(p))).join('')}
      ${row('Debt', amt(-cur.debt))}</div>`;
    }
    if (data.goal) {
      const { amount, year, month: gm = 12 } = data.goal, [y, mo] = cur.month.split('-').map(Number);
      const left = (year - y) * 12 + gm - mo, pct = (cur.net / amount) * 100;
      const need = left > 0 && cur.net > 0 && cur.net < amount ? (Math.pow(amount / cur.net, 12 / left) - 1) * 100 : null;
      h += `<h2>Goal</h2><div class="card"><b>${amt(amount, short)} by ${label(year + '-' + String(gm).padStart(2, '0'))}</b><div class="bar"><i style="width:${Math.min(Math.max(pct, 0), 100)}%;background:var(--accent)"></i></div>
      ${row('Progress', pct.toFixed(1) + '%')}${row('Remaining', amt(Math.max(amount - cur.net, 0), short))}${row('Months left', Math.max(left, 0))}
      ${need !== null ? row('Growth needed per year, savings included', need.toFixed(1) + '%') : ''}</div>`;
    }
    return h;
  },
  function holdings() {
    const keys = data.months.map((m) => m.month).filter((k) => data.holdings[k]).reverse();
    if (!keys.length) return '<h1>Holdings</h1><p class="dim">No holdings found.</p>';
    const k = keys.includes(pick) ? pick : keys[0];
    return `<h1>Holdings</h1><select id="month" aria-label="Month">${keys.map((x) => `<option value="${x}" ${x === k ? 'selected' : ''}>${label(x)}</option>`).join('')}</select>` +
      data.holdings[k].map((items, i) => items.length ? `<h2><span class="dot" style="background:var(--c${i})"></span>${CATS[i]} · ${amt(sum(items), short)}</h2><div class="card">${items.map((x) => row(esc(x.name) + (x.note ? `<div class="dim">${esc(x.note)}</div>` : ''), amt(x.value))).join('')}</div>` : '').join('');
  },
  function history() {
    const m = data.months;
    return '<h1>History</h1><p class="dim">Tap a month for its breakdown and your note.</p><br>' + m.map((x, i) => `<details class="card"><summary><div class="row"><div><b>${label(x.month)}</b><br>${change(x.net, m[i - 1])}</div><div>${amt(x.net, short)}</div></div></summary>
    ${x.parts ? x.parts.map((p, j) => row(CATS[j], amt(p))).join('') + row('Debt', amt(-x.debt)) : ''}${x.note ? `<p>${esc(x.note)}</p>` : ''}</details>`).reverse().join('');
  },
  function debtGold() {
    const cur = data.months[data.months.length - 1], items = data.debts[cur.month] || [];
    let h = `<h1>Debt & Gold</h1><h2>Debt, ${label(cur.month)}</h2><div class="card">${items.map((x) => row(esc(x.name), amt(x.value))).join('')}${row('<b>Total</b>', amt(cur.debt))}</div>`;
    ['Gold', 'Silver'].forEach((metal) => {
      const l = data.metals.filter((x) => x.metal === metal);
      if (!l.length) return;
      const cost = sum(l, 'cost'), val = sum(l), pl = val - cost;
      h += `<h2>${metal}</h2><div class="card">${row('Weight', +sum(l, 'grams').toFixed(3) + ' g')}${row('Cost', amt(cost))}${row('Value at the workbook price', amt(val))}${row('Profit / loss', `<span class="${pl < 0 ? 'down' : 'up'}">${amt(pl)}${cost ? ` (${((pl / cost) * 100).toFixed(1)}%)` : ''}</span>`)}</div>
      <div class="card">${l.map((x) => row(`${x.grams} g ${esc(x.purity)}<div class="dim">${x.date ? label(x.date.slice(0, 7)) : ''} ${esc(x.note)}</div>`, amt(x.value))).join('')}</div>`;
    });
    return h;
  },
  function demat() {
    const d = data.demat || [];
    if (!d.length) return '<h1>Demat</h1><p class="dim">No demat snapshots found.</p>';
    const cur = d[d.length - 1], prev = d[d.length - 2], pl = cur.cur - cur.inv;
    const ret = (c, i) => (i ? ((c - i) / i) * 100 : 0);
    const dd = prev ? cur.cur - prev.cur : 0, list = d.slice(-60);
    const pt = (k) => { const v = list.map((x) => x[k]), lo = Math.min(...list.map((x) => Math.min(x.cur, x.inv))), hi = Math.max(...list.map((x) => x.cur)), s = hi - lo || 1;
      return v.map((n, i) => ((i / (list.length - 1 || 1)) * 340 + 5).toFixed(1) + ',' + (165 - ((n - lo) / s) * 150).toFixed(1)).join(' '); };
    const acct = (n, i, c, col) => row(`<span class="dot" style="background:var(--c${col})"></span>${n}<div class="dim">Invested ${amt(i, short)}</div>`, `${amt(c, short)}<div class="${c < i ? 'down' : 'up'}">${ret(c, i).toFixed(1)}%</div>`);
    return `<h1>Demat</h1><div class="card"><div class="dim">${new Date(cur.date + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</div>
    <div class="big">${amt(cur.cur, short)}</div><div class="dim">${amt(cur.cur)}</div>
    ${prev ? `<div><span class="${dd < 0 ? 'down' : 'up'}">${dd < 0 ? '▼' : '▲'} ${amt(Math.abs(dd), short)}</span> <span class="dim">since the previous snapshot</span></div>` : ''}</div>
    <div class="card">${row('Invested', amt(cur.inv))}${row('Profit / loss', `<span class="${pl < 0 ? 'down' : 'up'}">${amt(pl)}</span>`)}${row('Return on money invested', `<span class="${pl < 0 ? 'down' : 'up'}">${ret(cur.cur, cur.inv).toFixed(1)}%</span>`)}</div>
    ${list.length > 1 ? `<div class="card"><svg viewBox="0 0 350 180" preserveAspectRatio="none" role="img" aria-label="Demat current value and invested amount"><polyline points="${pt('inv')}" fill="none" stroke="var(--dim)" stroke-width="2" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/><polyline points="${pt('cur')}" fill="none" stroke="var(--accent)" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>
    <div class="row dim"><div>${list[0].date}</div><div>${cur.date}</div></div><div class="dim">Solid line: current value. Dashed line: invested.</div></div>` : ''}
    <h2>By account</h2><div class="card">${acct('HDFC', cur.hi, cur.hc, 0)}${acct('Zerodha', cur.zi, cur.zc, 1)}</div>
    <h2>Snapshots</h2>${d.slice().reverse().slice(0, 40).map((x) => `<div class="card">${row(`<b>${x.date}</b>${x.note ? `<div class="dim">${esc(x.note)}</div>` : ''}`, `${amt(x.cur, short)}<div class="${x.cur < x.inv ? 'down' : 'up'}">${ret(x.cur, x.inv).toFixed(1)}%</div>`)}</div>`).join('')}`;
  },
  function settings() {
    return `<h1>Settings</h1><div class="card">${row('File', esc(data.fileName))}${row('Imported', new Date(data.imported).toLocaleString('en-IN'))}${row('Latest month', label(data.months[data.months.length - 1].month))}</div>
    ${data.warnings.length ? `<h2>Check these</h2><div class="card">${data.warnings.map((w) => `<p class="amt">${esc(w)}</p>`).join('')}</div>` : ''}
    <button class="primary" data-act="import">Import updated workbook</button><br><br><button data-act="erase">Erase data from this app</button>
    <p class="dim" style="margin-top:16px">Your workbook is read on this phone and is not uploaded. Edit in Excel, then import again to refresh.</p>`;
  },
];

function render() {
  document.body.classList.toggle('hidden-amounts', hidden());
  nav.hidden = !data;
  const err = error ? `<div class="card down" role="alert">${esc(error)}</div>` : '';
  if (!data) {
    view.innerHTML = `<h1>Net Worth</h1>${err}<div class="card">Choose your net worth workbook (.xlsx). In the file picker, open OneDrive or a copy saved in Files.<button class="primary" data-act="import">Import workbook</button></div>
    <p class="dim">On iPhone, add this page to the Home Screen first, then import from the Home Screen app.</p>`;
    return;
  }
  view.innerHTML = err + `<button data-act="hide" style="float:right">${hidden() ? 'Show' : 'Hide'}</button>` + pages[tab]();
  nav.innerHTML = TABS.map((t, i) => `<button data-tab="${i}" class="${i === tab ? 'on' : ''}">${t}</button>`).join('');
  const svg = $('#chart');
  if (svg) {
    const list = range ? data.months.slice(-range - 1) : data.months;
    const move = (e) => {
      const b = svg.getBoundingClientRect(), i = Math.round(Math.min(Math.max(((e.clientX - b.left) / b.width * 350 - 5) / 340, 0), 1) * (list.length - 1));
      const x = (i / (list.length - 1)) * 340 + 5, c = $('#cursor');
      c.setAttribute('x1', x); c.setAttribute('x2', x); c.setAttribute('visibility', 'visible');
      $('#tip').innerHTML = `<b>${label(list[i].month)}</b>: ${amt(list[i].net)}`;
    };
    svg.onpointerdown = svg.onpointermove = move;
  }
}

function hidden() { try { return localStorage.getItem('hide') === '1'; } catch { return false; } }

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const { tab: t, range: r, act } = b.dataset;
  if (t !== undefined) { tab = +t; error = ''; window.scrollTo(0, 0); }
  if (r !== undefined) range = +r;
  if (act === 'import') { file.click(); return; }
  if (act === 'hide') { try { localStorage.setItem('hide', hidden() ? '0' : '1'); } catch {} }
  if (act === 'erase') {
    if (!confirm('Erase the imported data from this app? Your Excel file is not touched.')) return;
    await db('readwrite', (s) => s.delete('data')); data = null; tab = 0;
  }
  render();
});
view.addEventListener('change', (e) => { if (e.target.id === 'month') { pick = e.target.value; render(); } });
file.addEventListener('change', async () => {
  const f = file.files[0];
  if (!f) return;
  try {
    const next = { ...NW.parse(await f.arrayBuffer()), fileName: f.name, imported: Date.now() };
    await db('readwrite', (s) => s.put(next, 'data'));
    data = next; error = ''; tab = 0; pick = null;
    navigator.storage?.persist?.();
  } catch (err) { error = 'Import failed. ' + err.message + ' Your earlier data is unchanged.'; }
  file.value = '';
  render();
});

db('readonly', (s) => s.get('data')).then((d) => { data = d || null; render(); }).catch(() => { error = 'Storage is unavailable. Turn off Private Browsing.'; render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
