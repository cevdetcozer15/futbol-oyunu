// =====================================================================
//  MEME (meşhur sözler) — meme-sozler-listesi.csv'deki her söz için
//  YouTube videosunu bulur ve doğrular, memes.csv'yi yazar.
//   - youtube sütunu doluysa o video kullanılır (çalışmıyorsa aranır)
//   - boşsa YouTube'da "arama" sütunuyla aranır; başlığı sözle uyuşan,
//     en fazla 8 dakikalık ilk video seçilir
//   - her video oEmbed ile kontrol edilir (yayında + gömülebilir)
//  Kullanım: node build-meme-sozler.js [--dry]
// =====================================================================
const fs = require('fs');
const path = require('path');
const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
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
    const head = rows.shift();
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';
const fold = t => (t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const slug = s => fold(s).replace(/ /g, '-').slice(0, 50);
const STOP = new Set(['meme', 'bir', 'ben', 'sen', 'bu', 'mi', 'mu', 'ne', 'de', 'da', 'ya', 'ki', 've', 'turk', 'lan', 'abi']);
const words = s => fold(s).split(' ').filter(w => w.length >= 3 && !STOP.has(w));

async function get(url) {
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR,tr;q=0.9' } });
            if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
            return { status: res.status, text: await res.text() };
        } catch (e) { await sleep(2000 * (i + 1)); }
    }
    return { status: 0, text: '' };
}
async function oembed(id) {
    const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
    try { return r.status === 200 ? JSON.parse(r.text) : null; } catch (e) { return null; }
}
const secs = t => (t || '').split(':').reduce((a, b) => a * 60 + (+b || 0), 0);
// YouTube arama sayfasındaki ilk videolar: { id, title, len }
async function search(q) {
    const r = await get('https://www.youtube.com/results?hl=tr&gl=TR&search_query=' + encodeURIComponent(q));
    const i = r.text.indexOf('ytInitialData');
    if (i < 0) return [];
    const start = r.text.indexOf('{', i);
    const end = r.text.indexOf(';</script>', start);
    let data; try { data = JSON.parse(r.text.slice(start, end)); } catch (e) { return []; }
    const out = [];
    (function walk(o) {
        if (!o || typeof o !== 'object' || out.length >= 12) return;
        if (o.videoRenderer && o.videoRenderer.videoId) {
            const v = o.videoRenderer;
            const title = (v.title && (v.title.runs ? v.title.runs.map(x => x.text).join('') : v.title.simpleText)) || '';
            out.push({ id: v.videoId, title, len: v.lengthText && v.lengthText.simpleText ? secs(v.lengthText.simpleText) : null });
            return;
        }
        for (const k in o) walk(o[k]);
    })(data);
    return out;
}
const matches = (soz, title) => {
    const w = words(soz); if (!w.length) return true;
    const t = fold(title);
    const hit = w.filter(x => t.includes(x)).length;
    return hit >= Math.min(2, w.length) || hit / w.length >= 0.6;
};

(async () => {
    const list = parseCSV(fs.readFileSync(path.join(DIR, 'meme-sozler-listesi.csv'), 'utf8'));
    const rows = [], bad = [], ids = new Set(), used = new Set();
    for (const m of list) {
        let pickd = null, how = '';
        if (/^[\w-]{11}$/.test(m.youtube)) {
            const o = await oembed(m.youtube);
            if (o) { pickd = { id: m.youtube, title: o.title, author: o.author_name }; how = 'listede'; }
            else bad.push(`- ${m.soz}: listedeki ${m.youtube} çalışmıyor, aranıyor`);
        }
        if (!pickd && m.arama) {
            const cands = await search(m.arama);
            for (const c of cands) {
                if (used.has(c.id) || (c.len && c.len > 480) || !matches(m.soz + ' ' + m.arama, c.title)) continue;
                const o = await oembed(c.id);
                if (o) { pickd = { id: c.id, title: o.title, author: o.author_name }; how = 'arama'; break; }
                await sleep(300);
            }
            if (!pickd) bad.push(`- ${m.soz}: uygun video bulunamadı (${cands.length} sonuç)`);
        }
        if (pickd) {
            let id = slug(m.soz) || pickd.id, n = 2; while (ids.has(id)) id = slug(m.soz) + '-' + n++;
            ids.add(id); used.add(pickd.id);
            rows.push({ id, name: m.soz, name_tr: '', youtube: pickd.id, start: m.start || '0', yt_title: pickd.title, yt_author: pickd.author || '', _how: how });
        }
        await sleep(800);
    }
    const summary = ['# Meme (meşhur sözler) raporu', '', `- Listede: **${list.length}**, video bulunan: **${rows.length}**`, '',
        '## Videolar (söz — YouTube başlığı — kanal)', '',
        ...rows.map((r, i) => `${i + 1}. ${r.name} — "${r.yt_title}" — ${r.yt_author} (${r._how}, https://youtu.be/${r.youtube})`), '',
        '## Sorunlu', '', bad.length ? bad.join('\n') : '(yok)', ''].join('\n');
    console.log(summary);
    if (DRY) return;
    if (rows.length < 20) { console.error('Çok az video bulundu, dosya yazılmadı.'); process.exit(1); }
    fs.writeFileSync(path.join(DIR, 'memes.csv'), toCSV(['id', 'name', 'name_tr', 'youtube', 'start', 'yt_title', 'yt_author'], rows));
    fs.writeFileSync(path.join(DIR, 'MEME_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
