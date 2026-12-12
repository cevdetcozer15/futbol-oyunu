// =====================================================================
//  Eksik takım logolarını ve eski ülke bayraklarını tamamlar.
//  1) Wikipedia sayfasının ana görseli (bilgi kutusundaki güncel arma)
//     önce İngilizce, yoksa Türkçe / İspanyolca / Portekizce sayfa
//  2) Yoksa Wikidata "logo" (P154) — fotoğraflar ve eski logolar elenir
//  Her yeni adres indirilip resim olduğu doğrulanır; çalışmayan yazılmaz.
//  Kullanım: node fetch-logos.js [--dry] [--all]  (--all: mevcut logoları da yeniler)
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const ALL = process.argv.includes('--all');
const UA = 'KesisimFutbolOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- CSV ----------
function parseCSV(text) {
    text = text.replace(/^﻿/, '');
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
    return { head, rows: rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))) };
}
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '﻿' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';

// ---------- ağ ----------
async function getJSON(url, opts = {}) {
    for (let i = 0; i < 4; i++) {
        try {
            const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
            if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
            if (!res.ok) throw new Error(res.status + ' ' + url.slice(0, 120));
            return await res.json();
        } catch (e) { if (i === 3) throw e; await sleep(2000 * (i + 1)); }
    }
    throw new Error('Sunucu yanıt vermedi: ' + url.slice(0, 120));
}
// Adres gerçekten resim döndürüyor mu?
async function isImage(url) {
    for (let i = 0; i < 3; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
            if (res.status === 429 || res.status >= 500) { await sleep(2000 * (i + 1)); continue; }
            const type = res.headers.get('content-type') || '';
            await res.arrayBuffer();
            return res.ok && type.startsWith('image/');
        } catch (e) { await sleep(1500); }
    }
    return false;
}
const filePath = (file, width = 120) =>
    `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${width}`;

// ---------- ana akış ----------
(async () => {
    const teamsFile = path.join(DIR, 'teams.csv');
    const T = parseCSV(fs.readFileSync(teamsFile, 'utf8'));
    // Wikidata kodu eksik takımlar: İngilizce Wikipedia sayfa adından kodu bul
    const TITLE_HINTS = { 'Karşıyaka': 'Karşıyaka S.K.' };
    for (const r of T.rows.filter(r => !/^Q\d+$/.test(r.wikidata))) {
        const tries = [TITLE_HINTS[r.name], `${r.name} S.K.`, `${r.name} F.C.`].filter(Boolean);
        for (const title of tries) {
            const d = await getJSON('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=info&sites=enwiki&normalize=1&titles=' + encodeURIComponent(title));
            const q = Object.keys(d.entities || {}).find(k => /^Q\d+$/.test(k));
            if (q) { r.wikidata = q; console.log(`Wikidata kodu bulundu: ${r.name} → ${q} (${title})`); break; }
        }
    }
    const todo = T.rows.filter(r => /^Q\d+$/.test(r.wikidata) && (ALL || !r.logo.trim()));
    console.log(`Logosu eksik takım: ${todo.length} / ${T.rows.length}`);

    // 1) Wikidata API: logo (P154) ve Wikipedia sayfa adları
    const info = new Map();
    for (let i = 0; i < todo.length; i += 50) {
        const ids = [...new Set(todo.slice(i, i + 50).map(r => r.wikidata))];
        const data = await getJSON('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|sitelinks&sitefilter=enwiki|trwiki|eswiki|ptwiki&ids=' + ids.join('|'));
        for (const [q, ent] of Object.entries(data.entities || {})) {
            const claims = (ent.claims && ent.claims.P154) || [];
            // Tercihli (preferred) değer varsa önce o; bitiş tarihi (P582) olanlar eski logodur
            const ranked = claims.filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue && !(c.qualifiers && c.qualifiers.P582))
                .sort((x, y) => (y.rank === 'preferred') - (x.rank === 'preferred'));
            const titles = {};
            for (const [site, sl] of Object.entries(ent.sitelinks || {})) titles[site.replace('wiki', '')] = sl.title;
            info.set(q, { logos: ranked.map(c => c.mainsnak.datavalue.value), titles });
        }
        await sleep(800);
    }

    // 2) Wikipedia sayfa görselleri (her dil için toplu sorgu)
    const LANGS = ['en', 'tr', 'es', 'pt'];
    const wikiImg = new Map(); // "lang:title" -> { src, name }
    for (const lang of LANGS) {
        const titles = [...new Set(todo.map(r => (info.get(r.wikidata) || { titles: {} }).titles[lang]).filter(Boolean))];
        for (let i = 0; i < titles.length; i += 40) {
            const chunk = titles.slice(i, i + 40);
            const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail|name&pithumbsize=120&pilicense=any&titles=`
                + encodeURIComponent(chunk.join('|'));
            const data = await getJSON(url);
            const norm = new Map();
            for (const n of [...(data.query.normalized || []), ...(data.query.redirects || [])]) norm.set(n.to, n.from);
            for (const p of Object.values(data.query.pages || {})) {
                if (!p.thumbnail) continue;
                let t = p.title; while (norm.has(t)) t = norm.get(t);
                wikiImg.set(lang + ':' + t, { src: p.thumbnail.source, name: p.pageimage || '' });
            }
            await sleep(800);
        }
    }
    // Fotoğraflar jpg olur; armalar svg/png/gif. Eski logo, bayrak ve yazı logoları istenmez.
    const BAD = /former|old[ _]|eski[ _]logo|antiguo|vecchio|ehemalig|logo[ _]19\d\d|19\d\d[ _-]+(19|20)\d\d|flag|bandera|bandeira|wordmark|stadium|stadion|estadio|est[aá]dio|walk|contre|\bvs\b/i;
    const looksLikeLogo = name => /\.(svg|png|gif)$/i.test(name) && !BAD.test(name);

    // 3) Adresleri seç ve doğrula
    const report = [];
    let added = 0;
    for (const r of todo) {
        const inf = info.get(r.wikidata) || { logos: [], titles: {} };
        const candidates = [];
        const skipped = [];
        for (const lang of LANGS) {
            const w = inf.titles[lang] && wikiImg.get(lang + ':' + inf.titles[lang]);
            if (!w) continue;
            if (looksLikeLogo(w.name)) candidates.push({ url: w.src, how: lang + '.wikipedia', file: w.name });
            else skipped.push(w.name);
        }
        for (const f of inf.logos) {
            if (looksLikeLogo(f)) candidates.push({ url: filePath(f), how: 'wikidata', file: f });
            else skipped.push(f);
        }
        let chosen = null;
        for (const c of candidates) { if (await isImage(c.url)) { chosen = c; break; } await sleep(200); }
        if (chosen) { r.logo = chosen.url; added++; report.push(`+ ${r.name}: ${chosen.how} (${chosen.file})`); }
        else report.push(`- ${r.name}: bulunamadı${skipped.length ? ` (elenenler: ${[...new Set(skipped)].join(', ')})` : ''}`);
        await sleep(250);
    }

    // 4) Ülkeler: bayrak servisi (flagcdn) tanımadığı eski ülkeler için tam adres
    const countriesFile = path.join(DIR, 'countries.csv');
    const C = parseCSV(fs.readFileSync(countriesFile, 'utf8'));
    const flagCheck = [];
    for (const c of C.rows) {
        const url = /^https?:/.test(c.flag_code) ? c.flag_code : (c.flag_code ? `https://flagcdn.com/w80/${c.flag_code}.png` : '');
        const okFlag = url ? await isImage(url) : false;
        if (!okFlag) flagCheck.push(`! ${c.name}: bayrak açılmıyor (${c.flag_code || 'boş'})`);
        await sleep(100);
    }

    const missing = T.rows.filter(r => !r.logo.trim()).map(r => r.name);
    const summary = [
        '# Logo / bayrak güncelleme raporu', '',
        `- Yeni eklenen logo: **${added}**`,
        `- Logosu olan takım: **${T.rows.length - missing.length} / ${T.rows.length}**`,
        `- Açılmayan bayrak: **${flagCheck.length}**`, '',
        '## Takımlar', '', ...report.map(l => '    ' + l), '',
        '## Hâlâ logosu olmayanlar', '', missing.length ? missing.join(', ') : '(yok)', '',
        '## Bayrak kontrolü', '', flagCheck.length ? flagCheck.join('\n') : 'Tüm bayraklar açılıyor ✔', '',
    ].join('\n');
    console.log(summary);
    if (DRY) return;
    fs.writeFileSync(teamsFile, toCSV(T.head, T.rows));
    fs.writeFileSync(path.join(DIR, 'LOGO_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
