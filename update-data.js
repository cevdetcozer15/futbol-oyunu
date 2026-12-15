#!/usr/bin/env node
// =====================================================================
//  Kesişim — Wikidata'dan otomatik veri güncelleme
//
//  Ne yapar?
//   1) teams.csv'deki her takımın Wikidata kimliğini (Q...) bulur ve
//      "wikidata" sütununa yazar. (Bir kez bulunur, sonra tekrar aranmaz.)
//   2) Her takım için Wikidata'da "bu kulüpte oynadı" kaydı olan futbolcuları çeker.
//   3) Mevcut oyunculara eksik takımlarını EKLER (hiçbir şeyi silmez).
//   4) Yeterince tanınan, en az iki takımımızda oynamış yeni oyuncuları ekler.
//   5) Sonuçları kontrol eder; hata varsa dosyalara dokunmaz.
//   6) GUNCELLEME_RAPORU.md ve GUNCELLEME_OZET.md yazar.
//
//  Çalıştırma:  node update-data.js            (her şey)
//               node update-data.js --dry      (dosya yazmadan dene)
//               node update-data.js --teams-only
//  Node 18+ gerekir (fetch yerleşik). Ek paket gerekmez.
// =====================================================================

const fs = require('fs');
const path = require('path');

const libPath = ['../lib/game-data.js', '../game-data.js', './lib/game-data.js', './game-data.js']
    .map(c => path.join(__dirname, c)).find(p => fs.existsSync(p));
const { parseCSV, cleanText, findDataDir, loadData } = require(libPath);

const ARGS = new Set(process.argv.slice(2));
const DRY = ARGS.has('--dry');
const TEAMS_ONLY = ARGS.has('--teams-only');

// ---------- ayarlar ----------
const CFG = {
    COLLECT_MIN_LINKS: 6,     // Wikidata'dan çekilen oyuncunun en az kaç dilde maddesi olsun
    NEW_MIN_LINKS: 12,        // yeni oyuncu eklemek için (genel)
    NEW_MIN_LINKS_TR: 6,      // yeni oyuncu eklemek için (büyük 4'te oynamışsa)
    NEW_SINGLE_TEAM_LINKS: 40,// tek takımlı oyuncular (ülke modu için) çok tanınmış olmalı
    MIN_BIRTH_YEAR: 1955,
    DELAY_MS: Number(process.env.DELAY_MS ?? 350),
};
const UA = 'KesisimFutbolOyunu/2.0 (https://github.com/cevdetcozer15/futbol-oyunu; veri guncelleme betigi)';
const SPARQL = 'https://query.wikidata.org/sparql';
const API = 'https://www.wikidata.org/w/api.php';
const FOOTBALLER = 'Q937857';

// Arama için İngilizce kulüp adları (Türkçe/kısa adı olanlar ve karışabilecekler)
const HINTS = {
    'galatasaray': 'Galatasaray S.K. (football)', 'fenerbahce': 'Fenerbahçe S.K. (football)', 'besiktas': 'Beşiktaş J.K.',
    'basaksehir': 'İstanbul Başakşehir F.K.', 'rizespor': 'Çaykur Rizespor', 'karagumruk': 'Fatih Karagümrük S.K.',
    'ankaragucu': 'MKE Ankaragücü', 'kecioerengucu': 'Ankara Keçiörengücü S.K.', 'gaziantep-fk': 'Gaziantep F.K.',
    'genclerbirligi': 'Gençlerbirliği S.K.', 'goztepe': 'Göztepe S.K.', 'istanbulspor': 'İstanbulspor',
    'bodrum-fk': 'Bodrum F.K.', 'adana-demirspor': 'Adana Demirspor', 'yeni-malatyaspor': 'Yeni Malatyaspor',
    'kayseri-erciyesspor': 'Kayseri Erciyesspor', 'mersin-idmanyurdu': 'Mersin İdman Yurdu',
    'manchester-city': 'Manchester City F.C.', 'manchester-united': 'Manchester United F.C.', 'arsenal': 'Arsenal F.C.',
    'chelsea': 'Chelsea F.C.', 'liverpool': 'Liverpool F.C.', 'tottenham': 'Tottenham Hotspur F.C.', 'everton': 'Everton F.C.',
    'newcastle': 'Newcastle United F.C.', 'west-ham': 'West Ham United F.C.', 'wolves': 'Wolverhampton Wanderers F.C.',
    'leicester': 'Leicester City F.C.', 'brighton': 'Brighton & Hove Albion F.C.', 'leeds': 'Leeds United F.C.',
    'derby': 'Derby County F.C.', 'preston': 'Preston North End F.C.', 'qpr': 'Queens Park Rangers F.C.', 'west-brom': 'West Bromwich Albion F.C.',
    'atletico-madrid': 'Atlético Madrid', 'barcelona': 'FC Barcelona', 'real-madrid': 'Real Madrid CF', 'sevilla': 'Sevilla FC',
    'valencia': 'Valencia CF', 'villarreal': 'Villarreal CF', 'athletic-bilbao': 'Athletic Bilbao', 'deportivo': 'Deportivo de La Coruña',
    'inter': 'Inter Milan', 'ac-milan': 'AC Milan', 'juventus': 'Juventus FC', 'roma': 'AS Roma', 'napoli': 'SSC Napoli', 'lazio': 'SS Lazio',
    'atalanta': 'Atalanta BC', 'fiorentina': 'ACF Fiorentina', 'torino': 'Torino FC', 'bologna': 'Bologna FC 1909', 'genoa': 'Genoa CFC',
    'parma': 'Parma Calcio 1913', 'como': 'Como 1907', 'venezia': 'Venezia FC', 'bari': 'SSC Bari', 'palermo': 'Palermo FC',
    'bayern': 'FC Bayern Munich', 'dortmund': 'Borussia Dortmund', 'leverkusen': 'Bayer 04 Leverkusen', 'rb-leipzig': 'RB Leipzig',
    'stuttgart': 'VfB Stuttgart', 'frankfurt': 'Eintracht Frankfurt', 'wolfsburg': 'VfL Wolfsburg', 'schalke': 'FC Schalke 04',
    'werder-bremen': 'SV Werder Bremen', 'gladbach': 'Borussia Mönchengladbach', 'freiburg': 'SC Freiburg', 'koln': '1. FC Köln',
    'hoffenheim': 'TSG 1899 Hoffenheim', 'hamburg': 'Hamburger SV', 'mainz': '1. FSV Mainz 05', 'hannover': 'Hannover 96',
    'augsburg': 'FC Augsburg', '1860-munich': 'TSV 1860 Munich', 'bochum': 'VfL Bochum', 'hertha': 'Hertha BSC',
    'st-pauli': 'FC St. Pauli', 'fortuna-dusseldorf': 'Fortuna Düsseldorf', 'karlsruher': 'Karlsruher SC', 'union-berlin': '1. FC Union Berlin',
    'psg': 'Paris Saint-Germain F.C.', 'marseille': 'Olympique de Marseille', 'lyon': 'Olympique Lyonnais', 'monaco': 'AS Monaco FC',
    'lille': 'Lille OSC', 'rennes': 'Stade Rennais F.C.', 'nice': 'OGC Nice', 'lens': 'RC Lens', 'bordeaux': 'FC Girondins de Bordeaux',
    'toulouse': 'Toulouse FC', 'strasbourg': 'RC Strasbourg Alsace', 'nantes': 'FC Nantes', 'angers': 'Angers SCO', 'metz': 'FC Metz',
    'saint-etienne': 'AS Saint-Étienne', 'amiens': 'Amiens SC', 'bastia': 'SC Bastia', 'le-havre': 'Le Havre AC', 'troyes': 'ES Troyes AC',
    'guingamp': 'En Avant Guingamp', 'dijon': 'Dijon FCO', 'le-mans': 'Le Mans FC', 'lorient': 'FC Lorient', 'sochaux': 'FC Sochaux-Montbéliard',
    'valenciennes': 'Valenciennes FC', 'clermont': 'Clermont Foot',
    'ajax': 'AFC Ajax', 'psv': 'PSV Eindhoven', 'feyenoord': 'Feyenoord', 'az': 'AZ Alkmaar', 'twente': 'FC Twente', 'heerenveen': 'SC Heerenveen',
    'nec': 'NEC Nijmegen', 'groningen': 'FC Groningen',
    'porto': 'FC Porto', 'benfica': 'S.L. Benfica', 'sporting': 'Sporting CP', 'braga': 'S.C. Braga', 'vitoria-guimaraes': 'Vitória S.C.',
    'club-brugge': 'Club Brugge KV', 'anderlecht': 'R.S.C. Anderlecht', 'genk': 'K.R.C. Genk', 'standard-liege': 'Standard Liège',
    'union-sg': 'Royale Union Saint-Gilloise', 'antwerp': 'Royal Antwerp F.C.', 'charleroi': 'R. Charleroi S.C.',
    'celtic': 'Celtic F.C.', 'rangers': 'Rangers F.C.', 'dundee-united': 'Dundee United F.C.',
    'shakhtar': 'FC Shakhtar Donetsk', 'dynamo-kyiv': 'FC Dynamo Kyiv', 'dinamo-zagreb': 'GNK Dinamo Zagreb', 'osijek': 'NK Osijek',
    'olympiacos': 'Olympiacos F.C.', 'panathinaikos': 'Panathinaikos F.C.', 'paok': 'PAOK FC', 'aek': 'AEK Athens F.C.', 'omonia': 'AC Omonia',
    'salzburg': 'FC Red Bull Salzburg', 'rapid-wien': 'SK Rapid Wien', 'austria-wien': 'FK Austria Wien', 'lask': 'LASK',
    'zenit': 'FC Zenit Saint Petersburg', 'cska-moscow': 'PFC CSKA Moscow', 'spartak-moscow': 'FC Spartak Moscow',
    'lokomotiv-moscow': 'FC Lokomotiv Moscow', 'dynamo-moscow': 'FC Dynamo Moscow', 'anzhi': 'FC Anzhi Makhachkala',
    'basel': 'FC Basel', 'partizan': 'FK Partizan', 'copenhagen': 'F.C. Copenhagen', 'nordsjaelland': 'FC Nordsjælland',
    'midtjylland': 'FC Midtjylland', 'bodo-glimt': 'FK Bodø/Glimt', 'rosenborg': 'Rosenborg BK', 'molde': 'Molde FK', 'lyn': 'FC Lyn Oslo',
    'sparta-prague': 'AC Sparta Prague', 'kosice': 'FC VSS Košice', 'zeljeznicar': 'FK Željezničar Sarajevo', 'qarabag': 'Qarabağ FK',
    'hapoel-beer-sheva': "Hapoel Be'er Sheva F.C.",
    'inter-miami': 'Inter Miami CF', 'la-galaxy': 'LA Galaxy', 'lafc': 'Los Angeles FC', 'boca-juniors': 'Boca Juniors',
    'river-plate': 'Club Atlético River Plate', 'tigre': 'Club Atlético Tigre', 'belgrano': 'Club Atlético Belgrano',
    'flamengo': 'CR Flamengo', 'palmeiras': 'SE Palmeiras', 'sao-paulo': 'São Paulo FC', 'santos': 'Santos FC',
    'corinthians': 'Sport Club Corinthians Paulista', 'atletico-mineiro': 'Clube Atlético Mineiro', 'atletico-paranaense': 'Club Athletico Paranaense',
    'bahia': 'Esporte Clube Bahia', 'cruzeiro': 'Cruzeiro Esporte Clube', 'gremio': 'Grêmio Foot-Ball Porto Alegrense', 'vasco': 'CR Vasco da Gama',
    'fluminense': 'Fluminense FC', 'atletico-nacional': 'Atlético Nacional', 'danubio': 'Danubio F.C.', 'defensor': 'Defensor Sporting',
    'al-nassr': 'Al-Nassr FC', 'al-hilal': 'Al Hilal SFC', 'al-ittihad': 'Ittihad FC', 'al-ahli': 'Al-Ahli Saudi FC',
    'al-shabab': 'Al-Shabab FC (Riyadh)', 'al-fayha': 'Al-Fayha FC', 'al-tai': 'Al-Taee', 'al-qadsiah': 'Al-Qadsiah FC',
    'al-sadd': 'Al Sadd SC', 'al-duhail': 'Al-Duhail SC', 'al-jazira': 'Al Jazira Club', 'vissel-kobe': 'Vissel Kobe',
    'kawasaki-frontale': 'Kawasaki Frontale', 'shanghai-port': 'Shanghai Port F.C.', 'hebei': 'Hebei F.C.', 'jiangsu-suning': 'Jiangsu F.C.',
    'swansea': 'Swansea City A.F.C.', 'cardiff': 'Cardiff City F.C.', 'stoke': 'Stoke City F.C.', 'coventry': 'Coventry City F.C.',
    'birmingham': 'Birmingham City F.C.', 'blackburn': 'Blackburn Rovers F.C.', 'norwich': 'Norwich City F.C.', 'watford': 'Watford F.C.',
    'burnley': 'Burnley F.C.', 'bolton': 'Bolton Wanderers F.C.', 'wigan': 'Wigan Athletic F.C.', 'sunderland': 'Sunderland A.F.C.',
    'hull-city': 'Hull City A.F.C.', 'southampton': 'Southampton F.C.', 'sheffield-united': 'Sheffield United F.C.',
    'middlesbrough': 'Middlesbrough F.C.', 'reading': 'Reading F.C.', 'fulham': 'Fulham F.C.', 'crystal-palace': 'Crystal Palace F.C.',
    'nottingham-forest': 'Nottingham Forest F.C.', 'bournemouth': 'AFC Bournemouth', 'brentford': 'Brentford F.C.',
    'aston-villa': 'Aston Villa F.C.', 'celta-vigo': 'RC Celta de Vigo', 'getafe': 'Getafe CF', 'girona': 'Girona FC', 'osasuna': 'CA Osasuna',
    'mallorca': 'RCD Mallorca', 'malaga': 'Málaga CF', 'espanyol': 'RCD Espanyol', 'alaves': 'Deportivo Alavés', 'granada': 'Granada CF',
    'levante': 'Levante UD', 'cadiz': 'Cádiz CF', 'leganes': 'CD Leganés', 'rayo-vallecano': 'Rayo Vallecano', 'real-betis': 'Real Betis',
    'real-sociedad': 'Real Sociedad', 'udinese': 'Udinese Calcio', 'sassuolo': 'US Sassuolo Calcio', 'sampdoria': 'UC Sampdoria',
    'cagliari': 'Cagliari Calcio', 'empoli': 'Empoli FC', 'hellas-verona': 'Hellas Verona FC', 'reggina': 'Reggina 1914', 'vicenza': 'L.R. Vicenza',
    'sparta-rotterdam': 'Sparta Rotterdam', 'vitesse': 'SBV Vitesse', 'gil-vicente': 'Gil Vicente F.C.', 'famalicao': 'F.C. Famalicão',
    'rio-ave': 'Rio Ave F.C.', 'boavista': 'Boavista F.C.', 'feirense': 'C.D. Feirense',
};

// Wikidata ülke etiketleri (Türkçe) -> bizim ülke adlarımız
const COUNTRY_QID = { Q21: 'ingiltere', Q22: 'iskoçya', Q25: 'galler', Q26: 'kuzey irlanda', Q145: 'ingiltere' };
const COUNTRY_ALIASES = {
    'amerika birleşik devletleri': 'abd', 'çek cumhuriyeti': 'çekya', 'kongo demokratik cumhuriyeti': 'demokratik kongo cumhuriyeti',
    'bosna-hersek': 'bosna hersek', 'kore cumhuriyeti': 'güney kore', 'birleşik arap emirlikleri': 'bae', 'birleşik krallık': 'ingiltere',
    'cabo verde': 'yeşil burun adaları', 'çin halk cumhuriyeti': 'çin', 'kosova cumhuriyeti': 'kosova', 'makedonya': 'kuzey makedonya',
    'côte d\'ivoire': 'fildişi sahili', 'fildişi kıyısı': 'fildişi sahili', 'hollanda krallığı': 'hollanda',
};
const EXTRA_FLAGS = { 'kuzey irlanda': 'gb-nir' };

// ---------- yardımcılar ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const qidOf = uri => String(uri).split('/').pop();
const val = (b, k) => (b[k] ? b[k].value : undefined);
const trLower = s => String(s || '').toLocaleLowerCase('tr-TR').trim();
const log = (...a) => console.log(...a);

async function getJSON(url, opts = {}, tries = 5) {
    for (let i = 0; i < tries; i++) {
        try {
            const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
            if (res.status === 429 || res.status >= 500) {
                const wait = (Number(res.headers.get('retry-after')) || 10 * (i + 1)) * 1000;
                log(`  ! ${res.status}, ${wait / 1000} sn bekleniyor...`);
                await sleep(wait); continue;
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return await res.json();
        } catch (e) {
            if (i === tries - 1) throw new Error(`İstek başarısız (${e.message}): ${url.slice(0, 100)}`);
            await sleep(4000 * (i + 1));
        }
    }
}
async function sparql(query) {
    const json = await getJSON(SPARQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
        body: 'query=' + encodeURIComponent(query),
    });
    await sleep(CFG.DELAY_MS);
    return json.results.bindings;
}
async function searchEntities(term) {
    const url = `${API}?action=wbsearchentities&format=json&language=en&uselang=en&type=item&limit=7&search=${encodeURIComponent(term)}`;
    const json = await getJSON(url);
    await sleep(CFG.DELAY_MS);
    return (json.search || []).map(r => ({ id: r.id, label: r.label || '', description: r.description || '' }));
}

// ---------- CSV ----------
function readTable(file) {
    const text = fs.readFileSync(path.join(DIR, file), 'utf8');
    const header = text.replace(/^﻿/, '').split(/\r?\n/)[0].split(',').map(h => h.trim());
    return { header, rows: parseCSV(text) };
}
const csvField = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
function tableText(header, rows) {
    return '﻿' + [header.join(','), ...rows.map(r => header.map(h => csvField(r[h])).join(','))].join('\n') + '\n';
}
function slug(s) { return cleanText(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

// ---------- ana akış ----------
const DIR = findDataDir();

async function main() {
    const started = Date.now();
    log(`Veri klasörü: ${DIR}${DRY ? '  (DENEME: dosya yazılmayacak)' : ''}`);

    const teamsT = readTable('teams.csv');
    const playersT = readTable('players.csv');
    const memT = readTable('memberships.csv');
    const countriesT = readTable('countries.csv');
    for (const [t, col] of [[teamsT, 'wikidata'], [playersT, 'wikidata'], [memT, 'source']]) if (!t.header.includes(col)) t.header.push(col);
    memT.rows.forEach(r => { if (!r.source) r.source = 'manuel'; });

    const report = { resolved: [], unresolved: [], newPlayers: [], added: [], notOnWikidata: [], skippedNoNat: [], newCountries: [] };

    // ---- 1) takım kimlikleri ----
    log('\n[1/4] Takımların Wikidata kimlikleri');
    for (const team of teamsT.rows) {
        if (team.wikidata) continue;
        // İpucu adıyla bulunanlar 3 kat ağırlıklı (aynı adlı başka kulüplerle karışmasın diye)
        const terms = HINTS[team.id] ? [[HINTS[team.id], 3], [team.name, 1]] : [[team.name, 1]];
        const cands = new Map();
        for (const [term, weight] of terms) for (const c of await searchEntities(term)) {
            if (/women|kadın|féminin|femenino|basketball|volleyball|handball|futsal|reserve|youth|under-\d|B team/i.test(c.description)) continue;
            const prev = cands.get(c.id);
            cands.set(c.id, { ...c, weight: Math.max(weight, prev ? prev.weight : 0) });
        }
        if (!cands.size) { report.unresolved.push(team); log(`  ✘ ${team.name}: arama sonucu yok`); continue; }
        const rows = await sparql(`SELECT ?c (COUNT(DISTINCT ?p) AS ?n) WHERE {
            VALUES ?c { ${[...cands.keys()].map(q => 'wd:' + q).join(' ')} }
            ?p wdt:P54 ?c ; wdt:P106 wd:${FOOTBALLER} .
        } GROUP BY ?c`);
        let best = null, bestN = 0, bestScore = 0;
        for (const r of rows) {
            const q = qidOf(val(r, 'c')), n = Number(val(r, 'n')), score = n * cands.get(q).weight;
            if (score > bestScore) { bestScore = score; bestN = n; best = q; }
        }
        if (!best || bestN < 5) { report.unresolved.push(team); log(`  ✘ ${team.name}: futbol kulübü bulunamadı`); continue; }
        team.wikidata = best;
        const c = cands.get(best);
        report.resolved.push({ team, qid: best, label: c.label, description: c.description, players: bestN });
        log(`  ✔ ${team.name} -> ${best} (${c.label}, ${bestN} futbolcu)`);
    }
    if (TEAMS_ONLY) return finish({ teamsT, playersT, memT, countriesT, report, started });

    // ---- 2) kulüp başına oyuncular ----
    log('\n[2/4] Kulüplerin oyuncuları çekiliyor');
    // Aynı Wikidata kaydına birden fazla takım bağlı olabilir (ör. Ankaraspor/Osmanlıspor). "yok" yazılan takımlar atlanır.
    const teamByQid = new Map();
    for (const t of teamsT.rows) {
        if (!/^Q\d+$/.test(t.wikidata || '')) continue;
        if (!teamByQid.has(t.wikidata)) teamByQid.set(t.wikidata, []);
        teamByQid.get(t.wikidata).push(t);
    }
    const cand = new Map(); // qid -> {qid,name,links,teams:Set}
    let i = 0;
    for (const [qid, teamList] of teamByQid) {
        i++;
        const team = teamList[0];
        const rows = await sparql(`SELECT ?p ?pLabel ?links ?birth WHERE {
            ?p p:P54 ?st . ?st ps:P54 wd:${qid} . ?st wikibase:rank ?rank .
            FILTER(?rank != wikibase:DeprecatedRank)
            ?p wdt:P106 wd:${FOOTBALLER} ; wikibase:sitelinks ?links .
            FILTER(?links >= ${CFG.COLLECT_MIN_LINKS})
            FILTER NOT EXISTS { ?p wdt:P21 wd:Q6581072 }
            OPTIONAL { ?p wdt:P569 ?birth }
            SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul,tr,es,pt,de,fr,it,nl". }
        }`);
        let n = 0;
        for (const r of rows) {
            const birth = val(r, 'birth');
            if (birth && Number(birth.slice(0, 4)) < CFG.MIN_BIRTH_YEAR) continue;
            const pq = qidOf(val(r, 'p'));
            const name = val(r, 'pLabel');
            if (!name || /^Q\d+$/.test(name)) continue;
            if (!cand.has(pq)) cand.set(pq, { qid: pq, name, links: Number(val(r, 'links')), teams: new Set() });
            for (const t of teamList) cand.get(pq).teams.add(t.id);
            n++;
        }
        log(`  (${i}/${teamByQid.size}) ${teamList.map(t => t.name).join(' / ')}: ${n} oyuncu`);
    }

    // ---- 3) birleştirme ----
    log('\n[3/4] Mevcut veriyle birleştiriliyor');
    const teamInfo = new Map(teamsT.rows.map(t => [t.id, t]));
    const memOf = new Map(playersT.rows.map(p => [p.id, new Set()]));
    for (const m of memT.rows) if (memOf.has(m.player_id)) memOf.get(m.player_id).add(m.team_id);
    const byQid = new Map(playersT.rows.filter(p => p.wikidata).map(p => [p.wikidata, p]));
    const PARTICLES = new Set(['de', 'da', 'do', 'dos', 'das', 'van', 'von', 'der', 'den', 'di', 'del', 'la', 'le', 'el', 'al', 'jr', 'junior']);
    const toks = n => cleanText(n).split(' ').filter(w => w && !PARTICLES.has(w));
    const byToken = new Map();
    for (const p of playersT.rows) {
        for (const k of new Set([...toks(p.name), ...(p.aliases || '').split('|').flatMap(toks)])) {
            if (k.length < 3) continue;
            if (!byToken.has(k)) byToken.set(k, []);
            byToken.get(k).push(p);
        }
    }
    const usedIds = new Set(playersT.rows.map(p => p.id));
    const toAdd = [];

    // Eşleştirme: önce Wikidata kimliği, sonra isim + ortak takım sayısına göre en iyi eşleşme.
    // Aynı isimli iki farklı futbolcu varsa, bizdeki oyuncuyla en çok ortak takımı olan seçilir.
    const assigned = new Map(); // cand qid -> player row
    const taken = new Set();
    for (const c of cand.values()) { const p = byQid.get(c.qid); if (p) { assigned.set(c.qid, p); taken.add(p.id); } }
    const scored = [];
    for (const c of cand.values()) {
        if (assigned.has(c.qid)) continue;
        const ct = toks(c.name), cClean = cleanText(c.name);
        const options = new Set(ct.flatMap(t => byToken.get(t) || []));
        for (const p of options) {
            if (p.wikidata || taken.has(p.id)) continue;
            const mine = memOf.get(p.id);
            const shared = [...mine].filter(t => c.teams.has(t)).length;
            const pt = toks(p.name);
            const exact = cleanText(p.name) === cClean || (p.aliases || '').split('|').some(a => cleanText(a) === cClean);
            const subset = pt.length > 0 && (pt.every(t => ct.includes(t)) || ct.every(t => pt.includes(t)));
            const lastEq = pt.length > 0 && ct.length > 0 && pt[pt.length - 1] === ct[ct.length - 1];
            const ok = exact ? (shared >= 1 || mine.size === 0)
                : ((subset || lastEq) && mine.size > 0 && shared >= Math.min(2, mine.size));
            if (ok) scored.push({ score: shared * 10 + (exact ? 5 : 0) + (subset ? 2 : 0), c, p });
        }
    }
    scored.sort((a, b) => b.score - a.score);
    for (const { c, p } of scored) {
        if (assigned.has(c.qid) || taken.has(p.id)) continue;
        assigned.set(c.qid, p); taken.add(p.id); p.wikidata = c.qid;
    }

    for (const c of cand.values()) {
        const p = assigned.get(c.qid);
        if (p) {
            const have = memOf.get(p.id);
            const add = [...c.teams].filter(t => !have.has(t));
            for (const t of add) { memT.rows.push({ player_id: p.id, team_id: t, source: 'wikidata' }); have.add(t); }
            if (add.length) report.added.push({ name: p.name, teams: add });
            const missing = [...have].filter(t => !c.teams.has(t) && teamInfo.get(t) && /^Q\d+$/.test(teamInfo.get(t).wikidata || ''));
            if (missing.length) report.notOnWikidata.push({ name: p.name, teams: missing });
            continue;
        }
        // yeni oyuncu mu?
        const ts = [...c.teams].map(t => teamInfo.get(t));
        const big = ts.some(t => t.big_four === '1');
        const known = ts.some(t => Number(t.tier) <= 2);
        const ok = (c.teams.size >= 2 && known && (c.links >= CFG.NEW_MIN_LINKS || (big && c.links >= CFG.NEW_MIN_LINKS_TR)))
            || (c.teams.size === 1 && Number(ts[0].tier) <= 2 && c.links >= CFG.NEW_SINGLE_TEAM_LINKS);
        if (ok) toAdd.push(c);
    }

    // ---- 4) yeni oyuncuların uyrukları ----
    log(`\n[4/4] ${toAdd.length} yeni oyuncunun uyruğu çekiliyor`);
    const countryNames = new Set(countriesT.rows.map(r => trLower(r.name)));
    const nat = new Map();
    for (let k = 0; k < toAdd.length; k += 150) {
        const chunk = toAdd.slice(k, k + 150);
        const rows = await sparql(`SELECT ?p ?c ?cLabel ?iso ?kind WHERE {
            VALUES ?p { ${chunk.map(c => 'wd:' + c.qid).join(' ')} }
            { ?p wdt:P1532 ?c . BIND(1 AS ?kind) } UNION { ?p wdt:P27 ?c . BIND(2 AS ?kind) }
            OPTIONAL { ?c wdt:P297 ?iso }
            SERVICE wikibase:label { bd:serviceParam wikibase:language "tr,en,mul". }
        }`);
        for (const r of rows) {
            const pq = qidOf(val(r, 'p')), kind = Number(val(r, 'kind'));
            const prev = nat.get(pq);
            if (prev && prev.kind <= kind) continue;
            const cq = qidOf(val(r, 'c'));
            let name = COUNTRY_QID[cq] || trLower(val(r, 'cLabel'));
            name = COUNTRY_ALIASES[name] || name;
            nat.set(pq, { kind, name, iso: (val(r, 'iso') || '').toLowerCase() });
        }
    }
    for (const c of toAdd) {
        const n = nat.get(c.qid);
        if (!n || /^q\d+$/.test(n.name)) { report.skippedNoNat.push(c); continue; }
        if (!countryNames.has(n.name)) {
            countriesT.rows.push({ name: n.name, flag_code: EXTRA_FLAGS[n.name] || n.iso });
            countryNames.add(n.name); report.newCountries.push(n.name);
        }
        let id = slug(c.name) || c.qid.toLowerCase();
        while (usedIds.has(id)) id += '-2';
        usedIds.add(id);
        playersT.rows.push({ id, name: c.name, aliases: '', nationality: n.name, wikidata: c.qid });
        for (const t of c.teams) memT.rows.push({ player_id: id, team_id: t, source: 'wikidata' });
        report.newPlayers.push({ name: c.name, teams: [...c.teams], nat: n.name, links: c.links });
    }

    return finish({ teamsT, playersT, memT, countriesT, report, started });
}

function finish({ teamsT, playersT, memT, countriesT, report, started }) {
    playersT.rows.sort((a, b) => cleanText(a.name).localeCompare(cleanText(b.name)));
    memT.rows.sort((a, b) => (a.player_id + '|' + a.team_id).localeCompare(b.player_id + '|' + b.team_id));
    const files = {
        'teams.csv': tableText(teamsT.header, teamsT.rows),
        'players.csv': tableText(playersT.header, playersT.rows),
        'memberships.csv': tableText(memT.header, memT.rows),
        'countries.csv': tableText(['name', 'flag_code'], countriesT.rows),
    };

    // Önce geçici klasörde doğrula; hata varsa gerçek dosyalara dokunma
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kesisim-'));
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(tmp, f), t);
    const data = loadData(tmp);
    if (data.errors.length) {
        console.error('\nDOĞRULAMA HATASI, dosyalar değiştirilmedi:\n' + data.errors.slice(0, 30).join('\n'));
        process.exit(1);
    }
    const stats = data.stats();

    const R = report, lines = [];
    lines.push(`# Veri güncelleme raporu (${new Date().toISOString().slice(0, 10)})`, '');
    lines.push(`- Oyuncu: **${stats.players}**, takım: **${stats.teams}**, oyuncu-takım bağı: **${stats.memberships}**`);
    lines.push(`- Yeni oyuncu: **${R.newPlayers.length}**`);
    lines.push(`- Mevcut oyunculara eklenen takım: **${R.added.reduce((s, a) => s + a.teams.length, 0)}** (${R.added.length} oyuncu)`);
    lines.push(`- Bu çalıştırmada kimliği bulunan takım: **${R.resolved.length}**, bulunamayan: **${R.unresolved.length}**`);
    lines.push(`- Soru havuzları: ${Object.entries(stats.pools).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    lines.push(`- Süre: ${Math.round((Date.now() - started) / 1000)} sn`, '');
    const summary = lines.join('\n') + '\nAyrıntılar için `GUNCELLEME_RAPORU.md` dosyasına bakın. Doğruysa **Merge pull request** ile yayına alın.\n';

    if (R.unresolved.length) {
        lines.push('## Wikidata kimliği bulunamayan takımlar', 'teams.csv içinde bu satırların `wikidata` sütununa Q kodunu elle yazabilirsiniz.', '');
        R.unresolved.forEach(t => lines.push(`- ${t.name} (\`${t.id}\`)`)); lines.push('');
    }
    if (R.resolved.length) {
        lines.push('## Bulunan takım kimlikleri (kontrol edin)', 'Yanlış eşleşme varsa teams.csv içindeki `wikidata` sütununu düzeltin.', '', '| Takım | Wikidata | Bulunan | Açıklama |', '|---|---|---|---|');
        R.resolved.forEach(r => lines.push(`| ${r.team.name} | [${r.qid}](https://www.wikidata.org/wiki/${r.qid}) | ${r.label} | ${r.description} |`)); lines.push('');
    }
    if (R.newPlayers.length) {
        lines.push('## Yeni oyuncular', '');
        R.newPlayers.forEach(p => lines.push(`- ${p.name} (${p.nat}): ${p.teams.join(', ')}`)); lines.push('');
    }
    if (R.added.length) {
        lines.push('## Mevcut oyunculara eklenen takımlar', '');
        R.added.forEach(a => lines.push(`- ${a.name}: + ${a.teams.join(', ')}`)); lines.push('');
    }
    if (R.notOnWikidata.length) {
        lines.push('## Bizde olup Wikidata\'da görünmeyen kayıtlar (silinmedi, kontrol edin)', '');
        R.notOnWikidata.forEach(a => lines.push(`- ${a.name}: ${a.teams.join(', ')}`)); lines.push('');
    }
    if (R.newCountries.length) lines.push('## Eklenen ülkeler', '', R.newCountries.map(c => `- ${c}`).join('\n'), '');
    if (R.skippedNoNat.length) lines.push(`## Uyruğu bulunamadığı için eklenmeyen oyuncular (${R.skippedNoNat.length})`, '', R.skippedNoNat.map(c => `- ${c.name}`).join('\n'), '');

    if (DRY) { log('\n' + summary); log('(--dry: dosyalar yazılmadı)'); return; }
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(DIR, f), t);
    const outDir = process.cwd();
    fs.writeFileSync(path.join(outDir, 'GUNCELLEME_RAPORU.md'), lines.join('\n') + '\n');
    fs.writeFileSync(path.join(outDir, 'GUNCELLEME_OZET.md'), summary);
    log('\n' + summary);
}

main().catch(e => { console.error('\nHATA:', e.message); process.exit(1); });
