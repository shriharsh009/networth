/* Reads Master_Finance_Workbook on the device, using the values Excel saved in the file. */
(function (g) {
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const tags = (n, t) => Array.from(n.getElementsByTagNameNS('*', t));
  const colNum = (s) => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);

  function readBook(buf) {
    const files = fflate.unzipSync(new Uint8Array(buf), { filter: (f) => /^xl\/(workbook\.xml|_rels\/|sharedStrings|worksheets\/[^/]+\.xml)/.test(f.name) });
    const text = (p) => (files[p] ? fflate.strFromU8(files[p]) : null);
    if (!text('xl/workbook.xml')) throw new Error('This is not an .xlsx workbook.');
    const shared = text('xl/sharedStrings.xml')
      ? tags(xml(text('xl/sharedStrings.xml')), 'si').map((si) =>
          tags(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''))
      : [];
    const rels = {};
    tags(xml(text('xl/_rels/workbook.xml.rels')), 'Relationship').forEach((r) => (rels[r.getAttribute('Id')] = r.getAttribute('Target')));
    const wb = xml(text('xl/workbook.xml'));
    const pr = tags(wb, 'workbookPr')[0];
    const epoch = pr && /^(1|true)$/.test(pr.getAttribute('date1904') || '') ? 24107 : 25569;
    const sheets = {}, names = [];
    tags(wb, 'sheet').forEach((s) => {
      const id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const path = rels[id].startsWith('/') ? rels[id].slice(1) : 'xl/' + rels[id];
      const name = s.getAttribute('name').trim();
      names.push(name);
      sheets[name.toLowerCase()] = () => {
        const rows = [];
        tags(xml(text(path)), 'c').forEach((c) => {
          const m = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || '');
          if (!m) return;
          const type = c.getAttribute('t');
          const v = tags(c, 'v')[0];
          let val = null;
          if (type === 'inlineStr') val = tags(c, 't').map((t) => t.textContent).join('');
          else if (v && type !== 'e') val = type === 's' ? shared[+v.textContent] : type === 'str' ? v.textContent : type === 'b' ? +v.textContent : +v.textContent;
          if (val === null || val === '') return;
          (rows[+m[2]] = rows[+m[2]] || [])[colNum(m[1])] = val;
        });
        return rows;
      };
    });
    return { sheets, names, epoch };
  }

  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const CATS = ['cash', 'fixed', 'retire', 'immov', 'invest'];
  const catIndex = (s) => CATS.findIndex((k) => str(s).toLowerCase().startsWith(k));

  function parse(buf) {
    const { sheets, names, epoch } = readBook(buf);
    const iso = (v) => (typeof v === 'number' && v > 30000 && v < 80000 ? new Date(Math.round((v - epoch) * 864e5)).toISOString().slice(0, 10) : null);
    const get = (n) => (sheets[n] ? sheets[n]() : null);
    const warnings = [];

    const hist = get('history');
    if (!hist) throw new Error('Sheet "History" was not found. Sheets in this file: ' + names.join(', ') + '. Pick Master_Finance_Workbook.');
    const head = hist[1] || [];
    const col = (re) => head.findIndex((h) => re.test(str(h)));
    const cMonth = 1, cNet = col(/^net worth$/i), cDebt = col(/^debt$/i), cNote = col(/^notes?$/i), cHas = col(/has data/i);
    const cParts = [/^cash/i, /^fixed/i, /^retirement/i, /^immovable/i, /^investments/i].map(col);
    if (cNet < 0 || cParts.includes(-1)) throw new Error('The History sheet columns are not as expected (need Cash, Fixed Income, Retirement, Immovable, Investments, Debt, Net worth).');

    const months = [];
    hist.forEach((r, n) => {
      const date = n > 1 && r && iso(r[cMonth]);
      if (!date || (cHas > 0 ? num(r[cHas]) !== 1 : typeof r[cNet] !== 'number') || typeof r[cNet] !== 'number') return;
      const parts = cParts.map((c) => num(r[c]));
      months.push({ month: date.slice(0, 7), parts: parts.some((x) => x !== 0) ? parts : null, debt: num(r[cDebt]), net: r[cNet], note: str(r[cNote]) });
    });
    months.sort((a, b) => a.month.localeCompare(b.month));
    if (!months.length) throw new Error('No months with data found in "History".');

    const holdings = {};
    const hs = get('holdings');
    if (hs) {
      hs.forEach((r, n) => {
        const date = n > 1 && r && iso(r[1]);
        const ci = date ? catIndex(r[2]) : -1;
        if (ci < 0 || typeof r[7] !== 'number' || r[7] === 0) return;
        const k = date.slice(0, 7);
        const cur = str(r[4]).toUpperCase();
        const foreign = cur && cur !== 'INR' && typeof r[5] === 'number' ? ` (${cur} ${r[5].toLocaleString('en-IN', { maximumFractionDigits: 2 })})` : '';
        (holdings[k] = holdings[k] || [[], [], [], [], []])[ci].push({ name: (str(r[3]) || 'Unnamed entry') + foreign, value: r[7], note: str(r[8]) });
      });
    } else warnings.push('Sheet "Holdings" not found, so holdings are empty.');

    const debts = {};
    const ds = get('debt');
    if (ds && ds[1]) {
      ds.forEach((r, n) => {
        const date = n > 1 && r && iso(r[1]);
        if (!date) return;
        const items = [];
        ds[1].forEach((h, c) => {
          if (c > 1 && h && !/^total|^notes/i.test(str(h)) && num(r[c]) !== 0) items.push({ name: str(h), value: r[c] });
        });
        debts[date.slice(0, 7)] = items;
      });
    }

    const metals = [], prices = [];
    const gs = get('gold & silver');
    if (gs) {
      let metal = null, h = null;
      gs.forEach((r, n) => {
        if (!r) return;
        if (n >= 3 && n <= 7 && r[1] && typeof r[2] === 'number' && !metal) prices.push({ name: str(r[1]), price: r[2] });
        const a = str(r[1]).toLowerCase();
        if (/^(gold|silver) purchases/.test(a)) { metal = a.startsWith('gold') ? 'Gold' : 'Silver'; h = null; return; }
        if (metal && a === 'date') { h = r; return; }
        if (!metal || !h) return;
        const f = (re) => h.findIndex((x) => re.test(str(x)));
        const [cg, cc, cv, cp, cr] = [f(/^grams/i), f(/^purchase value/i), f(/^current value/i), f(/^purity/i), f(/remarks/i)];
        if (num(r[cg]) > 0) metals.push({ metal, date: iso(r[1]), purity: str(r[cp]), grams: r[cg], cost: num(r[cc]), value: num(r[cv]), note: str(r[cr]) });
      });
    }

    const demat = [];
    const dl = get('demat log');
    if (dl) {
      const hr = dl.findIndex((r) => r && /^date$/i.test(str(r[1])));
      if (hr > 0) {
        const f = (re) => dl[hr].findIndex((x) => re.test(str(x)));
        const c = { hi: f(/hdfc invested/i), hc: f(/hdfc current/i), zi: f(/zerodha invested/i), zc: f(/zerodha current/i), note: f(/remarks/i) };
        dl.forEach((r, n) => {
          const date = n > hr && r && iso(r[1]);
          if (!date || typeof r[c.hc] !== 'number') return;
          const hi = num(r[c.hi]), hc = num(r[c.hc]), zi = num(r[c.zi]), zc = num(r[c.zc]);
          demat.push({ date, hi, hc, zi, zc, inv: hi + zi, cur: hc + zc, note: str(r[c.note]) });
        });
        demat.sort((a, b) => a.date.localeCompare(b.date));
      }
    } else warnings.push('Sheet "Demat Log" not found, so the Demat tab is empty.');

    // Goal text on the Overview sheet: "GOAL: 3 CR" and "by Jan 2028".
    let goal = null;
    const ov = get('overview');
    if (ov) {
      let amount = null, when = null;
      ov.forEach((r) => (r || []).forEach((v) => {
        const gm = /GOAL\D*([\d.]+)\s*CR/i.exec(str(v));
        if (gm && !amount) amount = +gm[1] * 1e7;
        const bm = /by\s+([A-Za-z]{3})[a-z]*\s+(20\d\d)/i.exec(str(v));
        if (bm && !when) when = { month: MON[bm[1].toLowerCase()], year: +bm[2] };
      }));
      if (amount) goal = { amount, ...(when || { month: 12, year: new Date().getFullYear() + 1 }) };
    }

    const cats = ['Cash', 'Fixed income', 'Retirement', 'Property', 'Investments'];
    const last = months[months.length - 1];
    if (last.parts && holdings[last.month]) {
      last.parts.forEach((p, i) => {
        const s = holdings[last.month][i].reduce((a, x) => a + x.value, 0);
        if (Math.abs(s - p) > 1) warnings.push(`${cats[i]} for ${last.month}: holdings add to ₹${Math.round(s).toLocaleString('en-IN')} but History says ₹${Math.round(p).toLocaleString('en-IN')}.`);
      });
    }
    return { months, holdings, debts, metals, prices, demat, goal, warnings };
  }
  g.NW = { parse };
})(window);
