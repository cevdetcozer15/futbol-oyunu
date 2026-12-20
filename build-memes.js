// =====================================================================
//  MEME videoları — Wikidata'da YouTube video kimliği (P1651) kayıtlı
//  internet meme'leri ve viral videolar.
//  Her video YouTube oEmbed ile kontrol edilir: hâlâ yayında ve başka
//  sitelere gömülebilir olanlar alınır. En bilinen (en çok dilde
//  Wikipedia sayfası olan) ilk N tanesi memes.csv'ye yazılır.
//  Kullanım: node build-memes.js [--dry] [--n=50]
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const N = parseInt((process.argv.find(a => a.startsWith('--n=')) || '--n=50').slice(4), 10);
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const API = 'https://www.wikidata.org/w/api.php';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';

async function getJSON(url) {
    for (let i = 0; i < 5; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA } });
            if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
            return { status: res.status, json: res.ok ? await res.json() : null };
        } catch (e) { if (i === 4) throw e; await sleep(2000 * (i + 1)); }
    }
    return { status: 0, json: null };
}
const api = async params => (await getJSON(API + '?' + new URLSearchParams({ format: 'json', ...params }))).json || {};

const label = (ent, ...langs) => { for (const l of langs) if (ent && ent.labels && ent.labels[l]) return ent.labels[l].value; return ''; };
const fameOf = ent => Object.keys((ent && ent.sitelinks) || {}).length;
const claimVals = (ent, p) => ((ent.claims && ent.claims[p]) || []).filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue).map(c => c.mainsnak.datavalue.value);
const fold = t => (t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
const slug = s => fold(s).replace(/ /g, '-').slice(0, 50);

// Meme ve viral video sınıfları (adla aranır, kodları elle yazmaya gerek yok)
const CLASS_NAMES = ['internet meme', 'viral video', 'viral phenomenon', 'Internet phenomenon', 'video meme'];

(async () => {
    const classes = new Set();
    for (const name of CLASS_NAMES) {
        const s = await api({ action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: '3' });
        const hit = (s.search || []).find(x => fold(x.label) === fold(name)) || (s.search || [])[0];
        if (hit) { classes.add(hit.id); console.log(`Sınıf: ${name} → ${hit.id} (${hit.label})`); }
    }
    // Wikidata arama: "YouTube video kimliği olan" + "bu sınıftan olan" kayıtlar (alt sınıflar dahil P31)
    const found = new Set();
    for (const c of classes) {
        let offset = 0;
        for (let page = 0; page < 5; page++) {
            const d = await api({ action: 'query', list: 'search', srsearch: `haswbstatement:P1651 haswbstatement:P31=${c}`, srlimit: '500', sroffset: String(offset), srnamespace: '0' });
            (d.query && d.query.search || []).forEach(x => found.add(x.title));
            if (!d.continue) break;
            offset = d.continue.sroffset;
        }
        // alt sınıflar: bu sınıfın alt sınıflarından olanlar
        const subs = await api({ action: 'query', list: 'search', srsearch: `haswbstatement:P279=${c}`, srlimit: '100', srnamespace: '0' });
        for (const sub of (subs.query && subs.query.search || []).map(x => x.title)) {
            const d = await api({ action: 'query', list: 'search', srsearch: `haswbstatement:P1651 haswbstatement:P31=${sub}`, srlimit: '200', srnamespace: '0' });
            (d.query && d.query.search || []).forEach(x => found.add(x.title));
            await sleep(150);
        }
        await sleep(300);
    }
    console.log(`Aday: ${found.size}`);

    // Ayrıntılar
    const ids = [...found];
    const ents = {};
    for (let i = 0; i < ids.length; i += 50) {
        const d = await api({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'labels|sitelinks|claims', languages: 'tr|en|mul' });
        Object.assign(ents, d.entities || {});
        await sleep(250);
    }
    const cands = Object.entries(ents).map(([q, e]) => ({
        q, e, name: label(e, 'en', 'mul') || label(e, 'tr'), nameTr: label(e, 'tr') || label(e, 'en', 'mul'),
        fame: fameOf(e), yt: claimVals(e, 'P1651').filter(v => /^[\w-]{11}$/.test(v)),
        year: (claimVals(e, 'P577').concat(claimVals(e, 'P571'))[0] || {}).time?.slice(1, 5) || '',
    })).filter(c => c.name && c.yt.length && !/^Q\d+$/.test(c.name)).sort((a, b) => b.fame - a.fame);

    // YouTube oEmbed: 200 = yayında ve gömülebilir, 401 = gömme kapalı, 404 = silinmiş/gizli
    const rows = [], report = [];
    for (const c of cands) {
        if (rows.length >= N) break;
        let ok = null;
        for (const id of c.yt) {
            const r = await getJSON(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
            if (r.status === 200 && r.json) { ok = { id, title: r.json.title, author: r.json.author_name }; break; }
            report.push(`- ${c.name}: ${id} kullanılamıyor (${r.status === 401 ? 'gömme kapalı' : r.status === 404 ? 'video yok' : 'HTTP ' + r.status})`);
            await sleep(300);
        }
        if (!ok) continue;
        rows.push({ id: slug(c.name) || c.q.toLowerCase(), name: c.name, name_tr: c.nameTr, wikidata: c.q, youtube: ok.id,
            yt_title: ok.title, yt_author: ok.author, year: c.year, fame: c.fame });
        await sleep(300);
    }
    // aynı ad / aynı video tekrarını at
    const seen = new Set();
    const uniq = rows.filter(r => { const k = fold(r.name); if (seen.has(k) || seen.has(r.youtube)) return false; seen.add(k); seen.add(r.youtube); return true; });

    const summary = [
        '# Meme videoları raporu', '',
        `- Wikidata adayı: **${cands.length}**, seçilen: **${uniq.length}**`, '',
        '## Seçilenler (ad — YouTube başlığı — kanal — tanınırlık)', '',
        ...uniq.map((r, i) => `${i + 1}. ${r.name}${r.name_tr !== r.name ? ` / ${r.name_tr}` : ''} — "${r.yt_title}" — ${r.yt_author} — ${r.fame} (https://youtu.be/${r.youtube})`), '',
        '## Kullanılamayan videolar', '', report.length ? report.join('\n') : '(yok)', '',
        '## Sıradaki adaylar (seçilmedi)', '', ...cands.slice(uniq.length, uniq.length + 40).map(c => `- ${c.name} (${c.fame})`), '',
    ].join('\n');
    console.log(summary);
    if (DRY) return;
    if (uniq.length < 20) { console.error('Çok az video bulundu, dosya yazılmadı.'); process.exit(1); }
    fs.writeFileSync(path.join(DIR, 'memes.csv'), toCSV(['id', 'name', 'name_tr', 'wikidata', 'youtube', 'yt_title', 'yt_author', 'year', 'fame', 'start'], uniq));
    fs.writeFileSync(path.join(DIR, 'MEME_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
