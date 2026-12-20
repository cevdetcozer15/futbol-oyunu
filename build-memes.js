// =====================================================================
//  MEME videoları — memes-list.csv'deki seçilmiş meme'leri doğrular
//  Her video için YouTube oEmbed:
//    200 = yayında ve başka sitelere gömülebilir
//    401 = sahibi gömmeyi kapatmış, 404 = silinmiş / gizli
//  Ayrıca videonun başlığı beklenen kelimelerden birini içermeli
//  (yanlış videoya gidilmesin). Geçenler memes.csv'ye yazılır.
//  Kullanım: node build-memes.js [--dry]
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
            if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') q = false;
            else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cur); cur = '';
            if (row.length > 1 || row[0] !== '') rows.push(row);
            row = [];
        } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    const head = rows.shift();
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';
const fold = t => (t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
const slug = s => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

async function oembed(id) {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`;
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA } });
            if (res.status === 429 || res.status >= 500) { await sleep(2500 * (i + 1)); continue; }
            return { status: res.status, json: res.ok ? await res.json() : null };
        } catch (e) { await sleep(2000); }
    }
    return { status: 0, json: null };
}

(async () => {
    const list = parseCSV(fs.readFileSync(path.join(DIR, 'memes-list.csv'), 'utf8'));
    const rows = [], bad = [];
    const okNames = new Set(), ids = new Set();
    for (const m of list) {
        // "(yedek)" satırı: aynı adın ana videosu çalışıyorsa gerek yok
        const backup = /yedek/i.test(m.name_tr);
        if (backup && okNames.has(fold(m.name))) continue;
        if (backup) m.name_tr = '';
        if (!/^[\w-]{11}$/.test(m.youtube)) { bad.push(`- ${m.name}: YouTube kimliği yok`); continue; }
        const r = await oembed(m.youtube);
        if (r.status !== 200 || !r.json) {
            bad.push(`- ${m.name}: ${m.youtube} kullanılamıyor (${r.status === 401 ? 'gömme kapalı' : r.status === 404 ? 'video yok' : r.status === 400 ? 'geçersiz' : 'HTTP ' + r.status})`);
        } else {
            const title = r.json.title || '';
            const keys = m.keywords.split('|').map(k => fold(k.trim())).filter(Boolean);
            if (keys.length && !keys.some(k => fold(title).includes(k))) {
                bad.push(`- ${m.name}: ${m.youtube} başka bir video gibi görünüyor: "${title}" — ${r.json.author_name}`);
            } else {
                let id = slug(m.name + (m.name_tr ? '-' + m.name_tr : '')), n = 2;
                while (ids.has(id)) id = slug(m.name) + '-' + (n++);
                ids.add(id); okNames.add(fold(m.name));
                rows.push({ id, name: m.name, name_tr: m.name_tr || '', youtube: m.youtube, start: m.start || '0',
                    yt_title: title, yt_author: r.json.author_name || '' });
            }
        }
        await sleep(400);
    }
    rows.splice(80); // en fazla 80 (listenin başındakiler öncelikli)
    const summary = [
        '# Meme videoları raporu', '',
        `- Listede: **${list.length}**, kullanılabilir: **${rows.length}**`, '',
        '## Kullanılabilir (ad — YouTube başlığı — kanal)', '',
        ...rows.map((r, i) => `${i + 1}. ${r.name}${r.name_tr ? ' / ' + r.name_tr : ''} — "${r.yt_title}" — ${r.yt_author} (https://youtu.be/${r.youtube})`), '',
        '## Sorunlu', '', bad.length ? bad.join('\n') : '(yok)', '',
    ].join('\n');
    console.log(summary);
    if (DRY) return;
    if (rows.length < 20) { console.error('Çok az video kullanılabilir, dosya yazılmadı.'); process.exit(1); }
    fs.writeFileSync(path.join(DIR, 'memes.csv'), toCSV(['id', 'name', 'name_tr', 'youtube', 'start', 'yt_title', 'yt_author'], rows));
    fs.writeFileSync(path.join(DIR, 'MEME_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
