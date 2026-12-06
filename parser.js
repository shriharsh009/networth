/* Reads the net worth workbook on the device. Uses the values Excel saved in the file. */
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
    const sheets = {};
    tags(wb, 'sheet').forEach((s) => {
      const id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const path = rels[id].startsWith('/') ? rels[id].slice(1) : 'xl/' + rels[id];
      sheets[s.getAttribute('name').trim().toLowerCase()] = () => {
        const rows = [];
        tags(xml(text(path)), 'c').forEach((c) => {
          const m = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || '');
          if (!m) return;
          const type = c.getAttribute('t');
          const v = tags(c, 'v')[0];
          let val = null;
          if (type === 'inlineStr') val = tags(c, 't').map((t) => t.textContent).join('');
          else if (v && type !== 'e') val = type === 's' ? shared[+v.textContent] : type === 'str' ? v.textContent : +v.textContent;
          if (val === null || val === '') return;
          (rows[+m[2]] = rows[+m[2]] || [])[colNum(m[1])] = val;
        });
        return rows;
      };
    });
    return { sheets, epoch };
  }

  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

  function parse(buf, today = new Date()) {
    const { sheets, epoch } = readBook(buf);
    const iso = (v) => (typeof v === 'number' && v > 30000 && v < 80000 ? new Date(Math.round((v - epoch) * 864e5)).toISOString().slice(0, 10) : null);
    const get = (n) => (sheets[n] ? sheets[n]() : null);
    const thisMonth = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
    const warnings = [];

    const overall = get('networth overall');
    if (!overall) throw new Error('Sheet "Networth Overall" was not found.');
    const months = [];
    overall.forEach((r) => {
      const date = r && iso(r[1]);
      if (!date || typeof r[8] !== 'number') return;
      const parts = [2, 3, 4, 5, 6].map((i) => num(r[i]));
      const detailed = parts.some((x) => x !== 0);
      // Future months and unfilled template rows (no investments yet) are left out.
      if (date.slice(0, 7) > thisMonth || r[8] === 0 || (detailed && parts[4] === 0)) return;
      months.push({ month: date.slice(0, 7), parts: detailed ? parts : null, debt: num(r[7]), net: r[8], note: str(r[11]) });
    });
    months.sort((a, b) => a.month.localeCompare(b.month));
    if (!months.length) throw new Error('No filled months found in "Networth Overall".');

    let goal = null;
    const head = (overall[1] || []).filter(Boolean).join(' ');
    const gm = /GOAL\D*([\d.]+)\s*CR.*?(20\d\d)/i.exec(head);
    if (gm) goal = { amount: +gm[1] * 1e7, year: +gm[2] };

    const holdings = {};
    const mt = get('monthly tracking');
    if (mt) {
      let key = null;
      mt.forEach((r) => {
        if (!r) return;
        const date = iso(r[1]);
        if (date && /cash/i.test(str(r[2]))) { key = date.slice(0, 7); holdings[key] = [[], [], [], [], []]; return; }
        if (/^totals/i.test(str(r[1]))) { key = null; return; }
        if (!key) return;
        [2, 6, 10, 14, 18].forEach((col, i) => {
          const value = r[col + 1];
          if (typeof value !== 'number' || value === 0) return;
          let name = str(r[col]);
          const foreign = i === 0 && typeof r[1] === 'number' && !/[a-z]{4}/i.test(name);
          if (foreign) name = 'Foreign currency account (rate ₹' + r[1] + ')';
          holdings[key][i].push({ name: name || 'Unnamed entry', value, note: str(r[col + 2]) });
        });
      });
    } else warnings.push('Sheet "Monthly Tracking" not found, so holdings are empty.');

    const debts = {};
    const ds = get('debt');
    if (ds && ds[2]) {
      ds.forEach((r, n) => {
        const date = n > 2 && r && iso(r[1]);
        if (!date) return;
        const items = [];
        ds[2].forEach((h, c) => {
          if (c > 1 && h && !/total|cred cards/i.test(h) && num(r[c]) !== 0) items.push({ name: str(h), value: r[c] });
        });
        debts[date.slice(0, 7)] = items;
      });
    }

    const metals = [];
    const gs = get('gold and silver stacking');
    if (gs) {
      let metal = null;
      gs.forEach((r) => {
        if (!r) return;
        if (/^sl no/i.test(str(r[1]))) { metal = /silver/i.test(str(r[3])) ? 'Silver' : 'Gold'; return; }
        if (/^total/i.test(str(r[1]))) { metal = null; return; }
        if (metal && num(r[4]) > 0)
          metals.push({ metal, date: iso(r[2]), purity: str(r[3]), grams: r[4], cost: num(r[6]), value: num(r[8]), note: str(r[11]) });
      });
    }

    // Cross-check holdings against the summary sheet.
    const cats = ['Cash', 'Fixed income', 'Retirement', 'Property', 'Investments'];
    const last = months[months.length - 1];
    if (last.parts && holdings[last.month]) {
      last.parts.forEach((p, i) => {
        const s = holdings[last.month][i].reduce((a, h) => a + h.value, 0);
        if (Math.abs(s - p) > 1) warnings.push(`${cats[i]} for ${last.month}: holdings add to ₹${Math.round(s).toLocaleString('en-IN')} but the summary sheet says ₹${Math.round(p).toLocaleString('en-IN')}.`);
      });
    }
    return { months, holdings, debts, metals, goal, warnings };
  }
  g.NW = { parse };
})(window);
