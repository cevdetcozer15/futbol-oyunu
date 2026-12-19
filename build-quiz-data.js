// =====================================================================
//  FİLM ve DİZİ verisi — Wikidata ile doğrulanır
//    films-list.csv  (ad, yıl)          → films.csv
//    series-list.csv (ad, yıl, köken)   → series.csv
//    + cast-works.csv: her tanınmış oyuncunun bu veri setinde oynadığı
//      TÜM yapımlar (Wikidata'da tersine arama). Yanlış şıkların gerçekten
//      yanlış olduğundan emin olmak için kullanılır.
//  Kullanım: node build-quiz-data.js [--dry]
// =====================================================================
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const DRY = process.argv.includes('--dry');
const UA = 'KesisimOyunu/1.0 (https://github.com/cevdetcozer15/futbol-oyunu)';
const API = 'https://www.wikidata.org/w/api.php';
const LANGS = 'tr|en|mul';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- CSV ----------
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
    return { head, rows: rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))) };
}
const esc = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const toCSV = (head, rows) => '\uFEFF' + [head.join(','), ...rows.map(r => head.map(h => esc(r[h] ?? '')).join(','))].join('\n') + '\n';

// ---------- ağ ----------
async function api(params) {
    const url = API + '?' + new URLSearchParams({ format: 'json', ...params });
    for (let i = 0; i < 5; i++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': UA } });
            if (res.status === 429 || res.status >= 500) { await sleep(3000 * (i + 1)); continue; }
            if (!res.ok) throw new Error(res.status + ' ' + url.slice(0, 120));
            const j = await res.json();
            if (j.warnings) console.warn('API uyarısı:', JSON.stringify(j.warnings).slice(0, 200));
            return j;
        } catch (e) { if (i === 4) throw e; await sleep(2000 * (i + 1)); }
    }
    throw new Error('Wikidata yanıt vermedi');
}
// sitelinks süzülmez: kaç dilde Wikipedia sayfası olduğu tanınırlık ölçüsüdür
async function getEntities(ids, props) {
    const out = {};
    const uniq = [...new Set(ids)].filter(q => /^Q\d+$/.test(q));
    const fetchChunk = async chunk => {
        const d = await api({ action: 'wbgetentities', ids: chunk.join('|'), props, languages: LANGS });
        if (d.error) {
            if (chunk.length > 1) { const h = Math.ceil(chunk.length / 2); await fetchChunk(chunk.slice(0, h)); await fetchChunk(chunk.slice(h)); }
            return;
        }
        Object.assign(out, d.entities || {});
    };
    for (let i = 0; i < uniq.length; i += 50) { await fetchChunk(uniq.slice(i, i + 50)); await sleep(250); }
    const missing = uniq.filter(q => !out[q] || out[q].missing !== undefined || !out[q].labels || !Object.keys(out[q].labels).length);
    for (const q of missing) {
        const d = await api({ action: 'wbgetentities', ids: q, props, languages: LANGS });
        if (d.entities && d.entities[q]) out[q] = d.entities[q];
        await sleep(120);
    }
    return out;
}

// ---------- yardımcılar ----------
const claimIds = (ent, p) => ((ent.claims && ent.claims[p]) || [])
    .filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue && c.mainsnak.datavalue.value && c.mainsnak.datavalue.value.id)
    .map(c => c.mainsnak.datavalue.value.id);
const yearsOf = (ent, props) => props.flatMap(p => ((ent.claims && ent.claims[p]) || [])
    .filter(c => c.mainsnak.datavalue && c.mainsnak.datavalue.value.time)
    .map(c => parseInt(c.mainsnak.datavalue.value.time.slice(1, 5), 10))).filter(Boolean);
const imdbOf = ent => ((ent.claims && ent.claims.P345) || []).map(c => c.mainsnak.datavalue && c.mainsnak.datavalue.value).find(v => /^tt\d+$/.test(v || ''));
const label = (ent, ...langs) => {
    for (const l of langs) if (ent && ent.labels && ent.labels[l]) return ent.labels[l].value;
    return '';
};
const fameOf = ent => Object.keys((ent && ent.sitelinks) || {}).length;
const fold = t => (t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
const slug = s => fold(s).replace(/ /g, '-').slice(0, 60);
const stripParen = t => (t || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
// "Hizmetçi (film, 2016)", "Joker (2019 filmi)", "Lost (dizi)", "Fargo (TV dizisi)" → parantez atılır
const cleanWikiTitle = t => t.replace(/\s*\(([^)]*\b(film|dizi|series)[^)]*|\d{4})\)\s*$/i, '').trim();

// ---------- bir listeyi Wikidata ile eşleştir ----------
async function resolveList(list, kind) {
    const isFilm = kind === 'film';
    const yearProps = isFilm ? ['P577'] : ['P580', 'P577'];
    const chosen = [], report = [];
    for (const f of list) {
        const year = parseInt(f.year, 10);
        const cands = new Set();
        const lang = f.origin === 'tr' ? 'tr' : 'en';
        const s = await api({ action: 'wbsearchentities', search: f.title, language: lang, type: 'item', limit: '20' });
        (s.search || []).forEach(x => cands.add(x.id));
        const guesses = isFilm
            ? [['enwiki', `${f.title} (${year} film)`], ['enwiki', `${f.title} (film)`], ['enwiki', f.title]]
            : f.origin === 'tr'
                ? [['trwiki', f.title], ['trwiki', `${f.title} (dizi)`], ['trwiki', `${f.title} (televizyon dizisi)`]]
                : [['enwiki', `${f.title} (TV series)`], ['enwiki', `${f.title} (American TV series)`], ['enwiki', `${f.title} (${year} TV series)`], ['enwiki', f.title]];
        for (const [site, t] of guesses) {
            const d = await api({ action: 'wbgetentities', sites: site, titles: t, props: 'info', normalize: '1' });
            Object.keys(d.entities || {}).filter(k => /^Q\d+$/.test(k)).forEach(k => cands.add(k));
        }
        const ents = await getEntities([...cands], 'claims|sitelinks|labels');
        const exact = e => [label(e, 'en'), label(e, 'mul'), label(e, 'tr')].some(l => fold(l) === fold(f.title))
            || (e.sitelinks && e.sitelinks.trwiki && fold(cleanWikiTitle(e.sitelinks.trwiki.title)) === fold(f.title));
        const ok = Object.entries(ents).filter(([, e]) => {
            const ys = yearsOf(e, yearProps);
            const yearOk = ys.some(y => Math.abs(y - year) <= 1);
            if (isFilm) return imdbOf(e) && yearOk && claimIds(e, 'P57').length > 0;
            // dizi: film olmamalı; kanal, sezon/bölüm sayısı ya da "televizyon dizisi" türü olmalı
            const p31 = claimIds(e, 'P31');
            if (p31.includes('Q11424')) return false;
            const seriesish = !!(e.claims && (e.claims.P449 || e.claims.P2437 || e.claims.P1113))
                || p31.some(q => ['Q5398426', 'Q1259759', 'Q581714', 'Q15416', 'Q21191270'].includes(q));
            if (!seriesish) return false;
            // Türk dizilerinde Wikidata'da IMDb kodu ya da yıl eksik olabiliyor: adı birebir uyuyorsa kabul
            if (f.origin === 'tr') return (yearOk || (!ys.length && exact(e))) && (imdbOf(e) || exact(e));
            return imdbOf(e) && yearOk;
        });
        const score = e => (exact(e) ? 1000 : 0)
            + (yearsOf(e, yearProps).includes(year) ? 200 : 0) + fameOf(e);
        ok.sort((a, b) => score(b[1]) - score(a[1]));
        if (!ok.length) {
            const seen = Object.entries(ents).slice(0, 4).map(([q, e]) => `${q} ${label(e, 'tr', 'en', 'mul')} [${yearsOf(e, yearProps).join('/') || 'yıl yok'}${imdbOf(e) ? '' : ', IMDb yok'}]`).join('; ');
            report.push(`- ${f.title} (${year}): Wikidata'da bulunamadı (adaylar: ${seen || 'yok'})`);
            continue;
        }
        const qid = ok[0][0];
        const e = (await getEntities([qid], 'claims|sitelinks|labels'))[qid] || ok[0][1];
        chosen.push({ list: f, qid, ent: e, year });
        await sleep(150);
    }
    return { chosen, report };
}

(async () => {
    const films = parseCSV(fs.readFileSync(path.join(DIR, 'films-list.csv'), 'utf8')).rows;
    const series = parseCSV(fs.readFileSync(path.join(DIR, 'series-list.csv'), 'utf8')).rows;
    console.log(`Liste: ${films.length} film, ${series.length} dizi`);
    const F = await resolveList(films, 'film');
    const S = await resolveList(series, 'dizi');
    // Türk dizileri: listedeki sırayla ilk 30 (sondakiler yedek)
    let trCount = 0;
    S.chosen = S.chosen.filter(c => c.list.origin !== 'tr' || ++trCount <= 30);
    const all = [...F.chosen.map(c => ({ ...c, kind: 'film' })), ...S.chosen.map(c => ({ ...c, kind: 'dizi' }))];

    // kişiler, karakterler, kanallar
    const linked = all.flatMap(c => [...claimIds(c.ent, 'P57'), ...claimIds(c.ent, 'P161'), ...claimIds(c.ent, 'P674'), ...claimIds(c.ent, 'P449')]);
    const ref = await getEntities(linked, 'labels|sitelinks');
    // Karakterler: gerçek kişiler (insan, Q5) soru olmaz; birden çok yapımda geçebilirler (Churchill, Elizabeth II)
    const charIds = [...new Set(all.flatMap(c => claimIds(c.ent, 'P674')))];
    const charEnt = await getEntities(charIds, 'claims');
    const isFictional = q => charEnt[q] && !claimIds(charEnt[q], 'P31').includes('Q5');
    const nameOf = q => stripParen(label(ref[q], 'en', 'mul', 'tr') || label(ref[q], 'tr'));
    const trNameOf = q => stripParen(label(ref[q], 'tr', 'mul', 'en'));
    const fame = q => fameOf(ref[q]);

    const rows = { film: [], dizi: [] };
    const report = [...F.report, ...S.report];
    const seen = new Set();
    const famousActors = new Map(); // ad -> qid
    const famousChars = new Map();  // karakter adı -> qid
    for (const c of all) {
        if (seen.has(c.qid)) { report.push(`- ${c.list.title}: başka satırla aynı kayda eşleşti (${c.qid}), atlandı`); continue; }
        seen.add(c.qid);
        const e = c.ent, tr = c.list.origin === 'tr';
        const en = label(e, 'en', 'mul') || c.list.title;
        const trWiki = e.sitelinks && e.sitelinks.trwiki ? cleanWikiTitle(e.sitelinks.trwiki.title) : '';
        const titleTr = trWiki || label(e, 'tr') || en;
        // Türk dizilerinde Türkçe ad esas alınır
        const title = tr ? titleTr : en;
        const castIds = claimIds(e, 'P161').filter(q => nameOf(q));
        // Soru sorulacak oyuncular: listenin başındaki, iyi bilinen isimler
        const minFame = tr ? 8 : 40;
        const castFamous = castIds.slice(0, tr ? 8 : 6).filter(q => fame(q) >= minFame).slice(0, 5);
        castFamous.forEach(q => famousActors.set(tr ? trNameOf(q) : nameOf(q), q));
        const charQs = claimIds(e, 'P674').filter(q => isFictional(q) && fame(q) >= (tr ? 2 : 8)).slice(0, 6);
        charQs.forEach(q => famousChars.set(tr ? trNameOf(q) : nameOf(q), q));
        const characters = charQs.map(q => tr ? trNameOf(q) : nameOf(q)).filter(Boolean);
        const directorIds = claimIds(e, 'P57');
        const row = {
            id: slug(title) || c.qid.toLowerCase(), kind: c.kind, origin: c.list.origin || '',
            title, title_tr: titleTr, year: c.year, imdb: imdbOf(e), wikidata: c.qid,
            directors: directorIds.map(nameOf).filter(Boolean).join('|'),
            directors_famous: directorIds.filter(q => fame(q) >= 45).map(nameOf).filter(Boolean).join('|'),
            cast: castFamous.map(q => tr ? trNameOf(q) : nameOf(q)).join('|'),
            characters: characters.join('|'),
            network: claimIds(e, 'P449').map(q => trNameOf(q)).filter(Boolean).join('|'),
        };
        rows[c.kind].push(row);
        if (!castFamous.length) report.push(`~ ${title}: tanınmış oyuncu yok (oyuncu sorusu sorulmaz)`);
    }
    for (const k of ['film', 'dizi']) {
        const ids = new Set();
        for (const r of rows[k]) { if (ids.has(r.id)) r.id = `${r.id}-${r.year}`; ids.add(r.id); }
    }

    // Tersine arama: her tanınmış oyuncunun Wikidata'da "oyuncu" (P161) olarak geçtiği tüm kayıtlar
    const allQ = new Set(all.map(c => c.qid));
    const castWorks = [];
    for (const [name, q] of famousActors) {
        const works = new Set(all.filter(c => claimIds(c.ent, 'P161').includes(q)).map(c => c.qid));
        let offset = 0;
        for (let page = 0; page < 6; page++) {
            const d = await api({ action: 'query', list: 'search', srsearch: `haswbstatement:P161=${q}`, srlimit: '500', sroffset: String(offset), srnamespace: '0' });
            (d.query && d.query.search || []).forEach(x => { if (allQ.has(x.title)) works.add(x.title); });
            if (!d.continue) break;
            offset = d.continue.sroffset;
        }
        castWorks.push({ type: 'actor', name, wikidata: q, fame: fame(q), works: [...works].join('|') });
        await sleep(120);
    }
    // Karakterler: hangi yapımlarda geçtiği (yapımın karakter listesi P674 + karakterin kendi "yer aldığı eser" P1441)
    for (const [name, q] of famousChars) {
        const works = new Set(all.filter(c => claimIds(c.ent, 'P674').includes(q)).map(c => c.qid));
        claimIds(charEnt[q] || {}, 'P1441').forEach(w => { if (allQ.has(w)) works.add(w); });
        const d = await api({ action: 'query', list: 'search', srsearch: `haswbstatement:P674=${q}`, srlimit: '500', srnamespace: '0' });
        (d.query && d.query.search || []).forEach(x => { if (allQ.has(x.title)) works.add(x.title); });
        castWorks.push({ type: 'character', name, wikidata: q, fame: fame(q), works: [...works].join('|') });
        await sleep(120);
    }

    const head = ['id', 'kind', 'origin', 'title', 'title_tr', 'year', 'imdb', 'wikidata', 'directors', 'directors_famous', 'cast', 'characters', 'network'];
    const count = (k, f) => rows[k].filter(r => r[f]).length;
    const summary = [
        '# Film ve dizi verisi raporu', '',
        `- Film: **${rows.film.length}** / ${films.length} (tanınmış oyuncusu olan ${count('film', 'cast')}, karakteri olan ${count('film', 'characters')}, ünlü yönetmenli ${count('film', 'directors_famous')})`,
        `- Dizi: **${rows.dizi.length}** / ${series.length} (Türk ${rows.dizi.filter(r => r.origin === 'tr').length}, yabancı ${rows.dizi.filter(r => r.origin !== 'tr').length}; oyuncusu olan ${count('dizi', 'cast')}, karakteri olan ${count('dizi', 'characters')}, kanalı olan ${count('dizi', 'network')})`,
        `- Tanınmış oyuncu: **${castWorks.filter(c => c.type === 'actor').length}**, karakter: **${castWorks.filter(c => c.type === 'character').length}**`, '',
        '## Birden çok yapımda geçen karakterler', '', ...castWorks.filter(c => c.type === 'character' && c.works.includes('|')).map(c => `- ${c.name}: ${c.works.split('|').map(q => (all.find(x => x.qid === q) || {}).list?.title || q).join(', ')}`), '',
        '## Diziler', '', ...rows.dizi.map(r => `- ${r.title}${r.title !== r.title_tr ? ` / ${r.title_tr}` : ''} (${r.year}) — ${r.network || '?'} — ${r.cast || '-'} — ${r.characters || '-'}`), '',
        '## Notlar', '', report.length ? report.join('\n') : '(yok)', '',
    ].join('\n');
    console.log(summary);
    if (DRY) return;
    if (rows.film.length < 150 || rows.dizi.length < 40) { console.error('Çok az kayıt doğrulandı, dosyalar yazılmadı.'); process.exit(1); }
    fs.writeFileSync(path.join(DIR, 'films.csv'), toCSV(head, rows.film));
    fs.writeFileSync(path.join(DIR, 'series.csv'), toCSV(head, rows.dizi));
    fs.writeFileSync(path.join(DIR, 'cast-works.csv'), toCSV(['type', 'name', 'wikidata', 'fame', 'works'], castWorks));
    fs.writeFileSync(path.join(DIR, 'QUIZ_RAPORU.md'), summary);
})().catch(e => { console.error(e); process.exit(1); });
