// =====================================================================
//  Soru görselleri — gorsel-listesi.csv'deki her soru için İngilizce
//  Vikipedi maddesinin ana görselini bulur. YALNIZCA Wikimedia Commons'ta
//  serbest lisanslı (CC / kamu malı) görseller alınır; "adil kullanım"
//  görselleri (afiş, karakter) atlanır. Fotoğrafçı ve lisans
//  gorsel_kaynak sütununa yazılır (oyunda resmin altında görünür).
//  Kullanım: node build-gorseller.js [--dry]
// =====================================================================
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseCSVRows(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
        else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
}
const parseCSV = t => { const rows = parseCSVRows(t); const head = rows.shift(); return { head, rows: rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))) }; };
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';
const strip = h => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

async function api(host, params) {
    const url = `https://${host}/w/api.php?` + new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA } });
            if (res.ok) return await res.json();
            await sleep(2000 * (i + 1));
        } catch (e) { await sleep(2000 * (i + 1)); }
    }
    return null;
}

(async () => {
    const list = parseCSV(fs.readFileSync(path.join(DIR, 'gorsel-listesi.csv'), 'utf8')).rows;
    const files = {};
    for (const cat of ['film', 'dizi']) files[cat] = parseCSV(fs.readFileSync(path.join(DIR, `${cat}-sorular.csv`), 'utf8'));
    const ok = [], bad = [];
    for (const m of list) {
        const f = files[m.kategori];
        const hits = f.rows.filter(r => r.soru.includes(m.anahtar));
        if (hits.length !== 1) { bad.push(`- ${m.anahtar}: ${hits.length} soruyla eşleşti`); continue; }
        // 1) maddenin ana görseli
        const p = await api('en.wikipedia.org', { action: 'query', titles: m.vikipedi, redirects: '1', prop: 'pageimages', piprop: 'name' });
        const page = p && p.query && p.query.pages && p.query.pages[0];
        const name = page && page.pageimage;
        if (!name) { bad.push(`- ${m.anahtar}: "${m.vikipedi}" maddesinde görsel yok`); continue; }
        // 2) Commons'ta mı, lisansı serbest mi
        const c = await api('commons.wikimedia.org', { action: 'query', titles: 'File:' + name, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '800' });
        const cp = c && c.query && c.query.pages && c.query.pages[0];
        const ii = cp && !cp.missing && cp.imageinfo && cp.imageinfo[0];
        if (!ii) { bad.push(`- ${m.anahtar}: ${name} Commons'ta değil (büyük ihtimalle adil kullanım), atlandı`); continue; }
        const md = ii.extmetadata || {};
        const lic = strip(md.LicenseShortName && md.LicenseShortName.value);
        const nonfree = /non-?free|fair use/i.test(lic) || (md.NonFree && md.NonFree.value === 'true');
        if (!lic || nonfree) { bad.push(`- ${m.anahtar}: ${name} lisansı serbest değil (${lic || '?'})`); continue; }
        const artist = strip(md.Artist && md.Artist.value).slice(0, 60) || 'Bilinmiyor';
        const credit = /public domain|^pd|cc0/i.test(lic) ? `Wikimedia Commons (${lic})` : `Foto: ${artist}, ${lic}, Wikimedia Commons`;
        const row = hits[0];
        row.gorsel = ii.thumburl || ii.url;
        row.gorsel_kaynak = credit;
        ok.push(`- ${m.kategori}: ${row.soru} → ${name} (${lic})`);
        await sleep(300);
    }
    const summary = ['# Soru görselleri raporu', '', `- Listede: **${list.length}**, eklenen: **${ok.length}**`, '', '## Eklenenler', '', ...ok, '', '## Eklenemeyenler', '', bad.length ? bad.join('\n') : '(yok)', ''].join('\n');
    console.log(summary);
    if (DRY) return;
    for (const cat of ['film', 'dizi']) {
        const f = files[cat];
        const head = f.head.includes('gorsel_kaynak') ? f.head : [...f.head, 'gorsel_kaynak'];
        fs.writeFileSync(path.join(DIR, `${cat}-sorular.csv`), toCSV(head, f.rows));
    }
    fs.writeFileSync(path.join(DIR, 'GORSEL_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
