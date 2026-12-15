// =====================================================================
//  FİLM verisi: films-list.csv (IMDb ilk 250 film listesi, ad + yıl)
//  → Wikidata'dan doğrulanmış bilgilerle films.csv
//  Her film için: IMDb kodu, Türkçe adı, yılı, yönetmen(ler)i, oyuncuları.
//  Sorular yalnızca bu doğrulanmış veriden üretilir.
//  Kullanım: node build-films.js [--dry]
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const API = 'https://www.wikidata.org/w/api.php';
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
async function api(params) {
    const url = API + '?' + new URLSearchParams({ format: 'json', ...params });
    for (let i = 0; i < 5; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA } });
            if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
            if (!res.ok) throw new Error(res.status + ' ' + url.slice(0, 120));
            const j = await res.json();
            if (j.warnings) console.warn('API uyarısı:', JSON.stringify(j.warnings).slice(0, 300));
            return j;
        } catch (e) { if (i === 4) throw e; await sleep(2000 * (i + 1)); }
    }
    throw new Error('Wikidata yanıt vermedi');
}
// Not: sitelinks süzülmez; kaç dilde Wikipedia sayfası olduğu tanınırlık ölçüsü olarak kullanılır
async function getEntities(ids, props) {
    const out = {};
    const uniq = [...new Set(ids)].filter(q => /^Q\d+$/.test(q));
    const fetchChunk = async chunk => {
        const d = await api({ action: 'wbgetentities', ids: chunk.join('|'), props, languages: 'tr|en|mul' });
        if (d.error) {
            console.warn('wbgetentities hatası:', d.error.code, chunk.length);
            if (chunk.length > 1) { const h = Math.ceil(chunk.length / 2); await fetchChunk(chunk.slice(0, h)); await fetchChunk(chunk.slice(h)); }
            return;
        }
        Object.assign(out, d.entities || {});
    };
    for (let i = 0; i < uniq.length; i += 50) { await fetchChunk(uniq.slice(i, i + 50)); await sleep(300); }
    // Eksik ya da etiketsiz gelenleri tek tek yeniden iste
    const missing = uniq.filter(q => !out[q] || out[q].missing !== undefined || !out[q].labels || !Object.keys(out[q].labels).length);
    if (missing.length) console.log(`Yeniden istenen kayıt: ${missing.length}`);
    for (const q of missing) {
        const d = await api({ action: 'wbgetentities', ids: q, props, languages: 'tr|en|mul' });
        if (d.entities && d.entities[q]) out[q] = d.entities[q];
        await sleep(150);
    }
    return out;
}

// ---------- yardımcılar ----------
const claimIds = (ent, p) => ((ent.claims && ent.claims[p]) || [])
    .filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue)
    .map(c => c.mainsnak.datavalue.value.id).filter(Boolean);
const years = ent => ((ent.claims && ent.claims.P577) || [])
    .filter(c => c.mainsnak.datavalue).map(c => parseInt(c.mainsnak.datavalue.value.time.slice(1, 5), 10)).filter(Boolean);
const imdbOf = ent => ((ent.claims && ent.claims.P345) || []).map(c => c.mainsnak.datavalue && c.mainsnak.datavalue.value).find(v => /^tt\d+$/.test(v || ''));
const label = (ent, ...langs) => {
    for (const l of langs) if (ent.labels && ent.labels[l]) return ent.labels[l].value;
    const any = ent.labels && Object.values(ent.labels)[0];
    return any ? any.value : '';
};
const sitelinkCount = ent => Object.keys(ent.sitelinks || {}).length;
const slug = s => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// Türkçe Wikipedia başlığından film adı: "Baba (film)", "Joker (2019 filmi)" → "Baba", "Joker"
// "Hizmetçi (film, 2016)", "1917 (film, 2019)", "Joker (2019 filmi)", "Coco (film)" → parantez atılır
const trTitle = t => t.replace(/\s*\(([^)]*\bfilm[^)]*|\d{4})\)\s*$/i, '').trim();

(async () => {
    const list = parseCSV(fs.readFileSync(path.join(DIR, 'films-list.csv'), 'utf8')).rows;
    console.log(`Listede ${list.length} film var.`);

    // 1) Her film için aday Wikidata kayıtları: arama + İngilizce Wikipedia başlık tahminleri
    const chosen = [];
    const report = [];
    for (const f of list) {
        const year = parseInt(f.year, 10);
        const cands = new Set();
        const s = await api({ action: 'wbsearchentities', search: f.title, language: 'en', type: 'item', limit: '20' });
        (s.search || []).forEach(x => cands.add(x.id));
        const titles = [`${f.title} (${year} film)`, `${f.title} (film)`, f.title];
        for (const t of titles) {
            const d = await api({ action: 'wbgetentities', sites: 'enwiki', titles: t, props: 'info', normalize: '1' });
            Object.keys(d.entities || {}).filter(k => /^Q\d+$/.test(k)).forEach(k => cands.add(k));
        }
        const ents = await getEntities([...cands], 'claims|sitelinks|labels');
        // Film olmalı: IMDb film kodu + yönetmen + yayın yılı listedeki yıla ±1 uymalı
        const ok = Object.entries(ents).filter(([, e]) => imdbOf(e) && claimIds(e, 'P57').length && years(e).some(y => Math.abs(y - year) <= 1));
        // Puan: İngilizce adı birebir uyan + yılı tam tutan önce, sonra tanınırlık
        const fold = t => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
        const score = e => (fold(label(e, 'en', 'mul')) === fold(f.title) ? 1000 : 0)
            + (e.sitelinks && e.sitelinks.enwiki && fold(e.sitelinks.enwiki.title).startsWith(fold(f.title)) ? 300 : 0)
            + (years(e).includes(year) ? 200 : 0) + sitelinkCount(e);
        ok.sort((a, b) => score(b[1]) - score(a[1]));
        if (!ok.length) { report.push(`- ${f.title} (${year}): Wikidata'da bulunamadı`); continue; }
        const qid = ok[0][0];
        // Seçilen filmi tek başına yeniden iste (toplu yanıtta etiketler eksik gelebiliyor)
        const e = (await getEntities([qid], 'claims|sitelinks|labels'))[qid] || ok[0][1];
        const ys = years(e).filter(y => Math.abs(y - year) <= 1);
        // Wikidata listedeki yılı ±1 doğruladı: IMDb'nin yılı (listedeki) kullanılır
        chosen.push({ list: f, qid, ent: e, year, wdYear: Math.min(...ys) });
        await sleep(200);
    }

    // 2) Kişiler (yönetmen + oyuncu): ad ve tanınırlık (kaç dilde Wikipedia sayfası var)
    const personIds = chosen.flatMap(c => [...claimIds(c.ent, 'P57'), ...claimIds(c.ent, 'P161')]);
    const people = await getEntities(personIds, 'labels|sitelinks');
    // Kişi adları uluslararası yazımla (Kurosawa, Wachowski); "Bob Peterson (yönetmen)" gibi açıklamalar atılır
    const nameOf = q => ((people[q] && label(people[q], 'en', 'mul', 'tr')) || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    const fame = q => (people[q] ? sitelinkCount(people[q]) : 0);

    // 3) Satırlar
    const seenQ = new Set();
    const rows = [];
    for (const c of chosen) {
        if (seenQ.has(c.qid)) { report.push(`- ${c.list.title}: başka bir satırla aynı filme eşleşti (${c.qid}), atlandı`); continue; }
        seenQ.add(c.qid);
        const e = c.ent;
        const en = label(e, 'en', 'mul') || c.list.title;
        const trWiki = e.sitelinks && e.sitelinks.trwiki ? trTitle(e.sitelinks.trwiki.title) : '';
        const tr = trWiki || label(e, 'tr') || en;
        const directors = claimIds(e, 'P57').map(nameOf).filter(Boolean);
        const castAll = claimIds(e, 'P161').filter(q => nameOf(q));
        // Soru sorulacak oyuncular: oyuncu listesindeki ilk 6 içinden çok tanınan (40+ dilde Wikipedia sayfası olan), en çok 4 kişi
        const castFamous = castAll.slice(0, 6).filter(q => fame(q) >= 40).slice(0, 4);
        rows.push({
            id: slug(en) || c.qid.toLowerCase(), title: en, title_tr: tr, year: c.year,
            imdb: imdbOf(e), wikidata: c.qid,
            directors: directors.join('|'),
            cast: castFamous.map(nameOf).join('|'),
            cast_all: [...new Set(castAll.map(nameOf))].join('|'),
        });
        if (!years(e).includes(c.year)) report.push(`~ ${en}: yıl ${c.year} (Wikidata'da ${c.wdYear})`);
        if (!directors.length) report.push(`~ ${en}: yönetmen adı bulunamadı (${claimIds(e, 'P57').join(', ')})`);
        if (!castFamous.length) report.push(`~ ${en}: tanınmış oyuncu yok (oyuncu sorusu sorulmaz)`);
    }
    // aynı id çakışırsa yıl ekle
    const ids = new Map();
    for (const r of rows) { if (ids.has(r.id)) r.id = `${r.id}-${r.year}`; ids.set(r.id, true); }

    const summary = [
        '# Film verisi raporu', '',
        `- Listede: **${list.length}** film`,
        `- Doğrulanan: **${rows.length}** film`,
        `- Yönetmeni olan: **${rows.filter(r => r.directors).length}**, tanınmış oyuncusu olan: **${rows.filter(r => r.cast).length}**`, '',
        '## Notlar', '', report.length ? report.join('\n') : '(yok)', '',
        '## Örnek satırlar', '', ...rows.slice(0, 8).map(r => `- ${r.title_tr} (${r.title}, ${r.year}) — ${r.directors} — ${r.cast}`), '',
    ].join('\n');
    console.log(summary);
    if (DRY) return;
    if (rows.length < 150) { console.error('Çok az film doğrulandı, dosya yazılmadı.'); process.exit(1); }
    fs.writeFileSync(path.join(DIR, 'films.csv'), toCSV(['id', 'title', 'title_tr', 'year', 'imdb', 'wikidata', 'directors', 'cast', 'cast_all'], rows));
    fs.writeFileSync(path.join(DIR, 'FILM_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
