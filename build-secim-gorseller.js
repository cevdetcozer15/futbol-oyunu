// =====================================================================
//  SEÇİM görselleri — her turnuva dosyasında gorsel'i boş satırlar için:
//   - "urun" doluysa Open Food Facts'te ürün aranır (marka ürünleri);
//     ad ve marka sözcükleri uyuşan, ön yüz fotoğrafı olan, tercihen
//     Türkiye'de satılan ürünün fotoğrafı alınır (lisans: CC BY-SA 3.0)
//   - "vikipedi" doluysa İngilizce Vikipedi maddesinin Commons'taki
//     serbest lisanslı ana görseli alınır
//  Fotoğrafı bulunamayan seçenek oyunda görünmez (secim.js).
//  Kullanım: node build-secim-gorseller.js [--dry] [--yeniden]
// =====================================================================
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const REDO = process.argv.includes('--yeniden');   // dolu görselleri de yeniden ara
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseCSV(text) {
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
    const head = rows.shift() || [];
    return { head, rows: rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';
const fold = t => (t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
const strip = h => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

async function getJSON(url) {
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
            if (res.ok) return await res.json();
            if (res.status === 429 || res.status >= 500) { await sleep(5000 * (i + 1)); continue; }
            return null;
        } catch (e) { await sleep(2000 * (i + 1)); }
    }
    return null;
}

// ---------- Open Food Facts ----------
// Arama: search.openfoodfacts.org (hızlı); fotoğraf: ürün API'si (image_front_url)
const brandsText = b => (Array.isArray(b) ? b : [b || '']).map(x => String(x).replace(/^[a-z]{2}:/, '')).join(' ');
// ürün adındaki sözcük eşleşmesi: "çilekli" ~ "çilek", "mangolu" ~ "mango"
const tokMatch = (tok, text) => text.includes(tok) || (tok.length >= 5 && text.includes(tok.slice(0, tok.length - 2)));
function score(query, p) {
    // "ice tea", "su/suyu", "ve" ürün adlarında farklı yazılabildiği için sayılmaz
    const toks = fold(query).split(' ').filter(t => t.length >= 2 && !['ve', 'ice', 'tea', 'su', 'suyu'].includes(t));
    const name = fold(p.product_name_tr || p.product_name);
    const text = ' ' + fold([p.product_name_tr, p.product_name, brandsText(p.brands)].filter(Boolean).join(' ')) + ' ';
    if (!toks.length || !tokMatch(toks[0], text)) return 0;                 // ilk sözcük (marka) şart
    let s = toks.filter(t => tokMatch(t, text)).length / toks.length;
    if (/^869/.test(p.code || '')) s += 0.15;                              // Türkiye barkodu
    // sorguda olmayan fazladan sözcük (Zero, Light, Şeftali...) varsa biraz geri düşer
    const qt = fold(query).split(' ');
    s -= 0.03 * name.split(' ').filter(w => w.length >= 3 && !qt.some(q => tokMatch(q, w) || tokMatch(w, q))).length;
    return s;
}
async function fromOFF(query) {
    // tam ad çoğu zaman sonuç vermiyor: tam ad, ilk iki sözcük ve marka ile ayrı ayrı ara, sonuçları birleştir
    const words = query.split(/\s+/);
    const queries = [...new Set([query, words.slice(0, 2).join(' '), words[0]])];
    const seen = new Map();
    for (const q of queries) {
        const j = await getJSON('https://search.openfoodfacts.org/search?' + new URLSearchParams({ q, page_size: '100',
            fields: 'code,product_name,product_name_tr,brands,last_image_t,unique_scans_n' }));
        for (const p of (j && j.hits) || []) if (!seen.has(p.code)) seen.set(p.code, p);
        await sleep(400);
    }
    const prods = [...seen.values()];
    const cands = prods.filter(p => p.last_image_t).map(p => ({ p, s: score(query, p) })).filter(x => x.s >= 0.75)
        .sort((a, b) => b.s - a.s || (b.p.unique_scans_n || 0) - (a.p.unique_scans_n || 0)).slice(0, 6);
    for (const { p } of cands) {
        const d = await getJSON(`https://world.openfoodfacts.org/api/v2/product/${p.code}?fields=image_front_url,product_name,brands`);
        await sleep(700);
        const url = d && d.product && d.product.image_front_url;
        if (url) return { url, credit: 'Foto: Open Food Facts katkıcıları, CC BY-SA 3.0',
            note: `${p.product_name_tr || p.product_name} — ${brandsText(p.brands)} (https://world.openfoodfacts.org/product/${p.code})` };
    }
    return { error: `Open Food Facts'te uygun ürün fotoğrafı yok (${prods.length} sonuç, ${cands.length} uygun aday)` };
}

// ---------- Vikipedi / Commons ----------
const wapi = (host, params) => getJSON(`https://${host}/w/api.php?` + new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params }));
async function fromWiki(title) {
    const p = await wapi('en.wikipedia.org', { action: 'query', titles: title, redirects: '1', prop: 'pageimages', piprop: 'name' });
    const page = p && p.query && p.query.pages && p.query.pages[0];
    const name = page && page.pageimage;
    if (!name) return { error: `"${title}" maddesinde görsel yok` };
    const c = await wapi('commons.wikimedia.org', { action: 'query', titles: 'File:' + name, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '800' });
    const cp = c && c.query && c.query.pages && c.query.pages[0];
    const ii = cp && !cp.missing && cp.imageinfo && cp.imageinfo[0];
    if (!ii) return { error: `${name} Commons'ta değil (adil kullanım), atlandı` };
    const md = ii.extmetadata || {};
    const lic = strip(md.LicenseShortName && md.LicenseShortName.value);
    if (!lic || /non-?free|fair use/i.test(lic)) return { error: `${name} lisansı serbest değil` };
    const artist = strip(md.Artist && md.Artist.value).slice(0, 60) || 'Bilinmiyor';
    return { url: ii.thumburl || ii.url, credit: /public domain|^pd|cc0/i.test(lic) ? `Wikimedia Commons (${lic})` : `Foto: ${artist}, ${lic}, Wikimedia Commons`, note: `${name} (${lic})` };
}

(async () => {
    const list = parseCSV(fs.readFileSync(path.join(DIR, 'secim-listesi.csv'), 'utf8')).rows;
    const ok = [], bad = [];
    for (const t of list) {
        const file = path.join(DIR, t.dosya || '');
        if (!t.dosya || !fs.existsSync(file)) continue;
        const f = parseCSV(fs.readFileSync(file, 'utf8'));
        for (const h of ['urun', 'vikipedi', 'gorsel', 'gorsel_kaynak']) if (!f.head.includes(h)) f.head.push(h);
        for (const row of f.rows) {
            if (row.gorsel && !REDO) continue;
            let g = null;
            if (row.urun) g = await fromOFF(row.urun);
            if ((!g || g.error) && row.vikipedi) g = await fromWiki(row.vikipedi);
            if (!g) { bad.push(`- ${t.slug}/${row.ad}: arama bilgisi yok (urun ya da vikipedi sütunu boş)`); continue; }
            if (g.error) { bad.push(`- ${t.slug}/${row.ad}: ${g.error}`); continue; }
            row.gorsel = g.url; row.gorsel_kaynak = g.credit;
            ok.push(`- ${t.slug}: **${row.ad}** → ${g.note} — ${g.url}`);
        }
        if (!DRY) fs.writeFileSync(file, toCSV(f.head, f.rows));
    }
    const summary = ['# SEÇİM görselleri raporu', '', `- Bulunan: **${ok.length}**, bulunamayan: **${bad.length}** (fotoğrafsız seçenekler oyunda görünmez)`, '',
        '## Bulunanlar', '', ...ok, '', '## Bulunamayanlar', '', bad.length ? bad.join('\n') : '(yok)', ''].join('\n');
    console.log(summary);
    if (!DRY) fs.writeFileSync(path.join(DIR, 'SECIM_GORSEL_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
