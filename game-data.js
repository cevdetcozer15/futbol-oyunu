// Kesişim oyunu - veri katmanı
// data/ klasöründeki dört CSV'yi okur, indeksleri kurar, tur üretir ve cevap kontrol eder.
// Socket / Express bilgisi içermez; böylece tek başına test edilebilir.

const fs = require('fs');
const path = require('path');

// ---------- yardımcılar ----------
function cleanText(text) {
    if (!text) return '';
    return String(text).toLocaleLowerCase('tr-TR')
        .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i')
        .replace(/ö/g, 'o').replace(/ç/g, 'c')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9/\- ]/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

// Basit CSV okuyucu (tırnaklı alanları destekler)
function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') inQuotes = false;
            else field += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some(f => f.trim() !== '')) rows.push(row);
            row = [];
        } else field += ch;
    }
    row.push(field);
    if (row.some(f => f.trim() !== '')) rows.push(row);
    const header = rows.shift().map(h => h.trim());
    return rows.map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}

// Dice katsayısı (string-similarity paketinin yaptığı hesap)
function bigrams(s) {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
        const b = s.substr(i, 2);
        m.set(b, (m.get(b) || 0) + 1);
    }
    return m;
}
function similarity(a, b) {
    a = a.replace(/\s+/g, ''); b = b.replace(/\s+/g, '');
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const A = bigrams(a), B = bigrams(b);
    let inter = 0;
    for (const [k, v] of A) if (B.has(k)) inter += Math.min(v, B.get(k));
    return (2 * inter) / (a.length - 1 + b.length - 1);
}

const splitList = s => (s ? s.split('|').map(x => cleanText(x)).filter(Boolean) : []);
const NAME_PARTICLES = new Set(['de', 'da', 'do', 'dos', 'das', 'van', 'von', 'der', 'den', 'di', 'del', 'la', 'le', 'el', 'al', 'jr', 'junior']);

// ---------- yükleme ----------
// CSV'lerin yerini bul: data/ klasörü (klasörlü yapı) ya da dosyanın yanı (düz yapı)
function findDataDir() {
    for (const d of [path.join(__dirname, '..', 'data'), path.join(__dirname, 'data'), __dirname, process.cwd()]) {
        if (fs.existsSync(path.join(d, 'teams.csv'))) return d;
    }
    throw new Error('teams.csv bulunamadı. CSV dosyaları server.js ile aynı yerde ya da data/ klasöründe olmalı.');
}

function loadData(dir = findDataDir()) {
    const read = f => parseCSV(fs.readFileSync(path.join(dir, f), 'utf8'));
    const errors = [];

    const countries = new Map();
    for (const r of read('countries.csv')) countries.set(cleanText(r.name), { name: r.name, flag: r.flag_code });

    const teams = new Map();
    const teamAlias = new Map();
    for (const r of read('teams.csv')) {
        const t = {
            id: r.id, name: r.name, country: cleanText(r.country), countryName: r.country,
            tier: Number(r.tier) || 3, bigFour: r.big_four === '1', logo: r.logo || '',
        };
        if (teams.has(t.id)) errors.push(`teams.csv: tekrar eden id ${t.id}`);
        teams.set(t.id, t);
        for (const a of [t.id, t.name, ...splitList(r.aliases)]) {
            const k = cleanText(a);
            if (teamAlias.has(k) && teamAlias.get(k) !== t.id) errors.push(`teams.csv: "${a}" hem ${teamAlias.get(k)} hem ${t.id} için alias`);
            teamAlias.set(k, t.id);
        }
    }

    const players = new Map();
    for (const r of read('players.csv')) {
        const nat = cleanText(r.nationality);
        if (!countries.has(nat)) errors.push(`players.csv: ${r.id} bilinmeyen ülke "${r.nationality}"`);
        if (players.has(r.id)) errors.push(`players.csv: tekrar eden id ${r.id}`);
        const full = cleanText(r.name);
        const tokens = full.split(' ').filter(w => w.length >= 3 && !NAME_PARTICLES.has(w));
        players.set(r.id, { id: r.id, name: r.name, nationality: nat, clean: full, tokens, aliases: splitList(r.aliases), teams: new Set() });
    }

    const teamPlayers = new Map([...teams.keys()].map(id => [id, new Set()]));
    for (const r of read('memberships.csv')) {
        const p = players.get(r.player_id), t = teams.get(r.team_id);
        if (!p) { errors.push(`memberships.csv: bilinmeyen oyuncu ${r.player_id}`); continue; }
        if (!t) { errors.push(`memberships.csv: bilinmeyen takım ${r.team_id} (${r.player_id})`); continue; }
        p.teams.add(t.id); teamPlayers.get(t.id).add(p.id);
    }

    // Ortak oyuncusu olan tüm takım çiftleri
    const pairMap = new Map();
    for (const p of players.values()) {
        const ts = [...p.teams].sort();
        for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
            const key = ts[i] + '|' + ts[j];
            if (!pairMap.has(key)) pairMap.set(key, { a: ts[i], b: ts[j], players: [] });
            pairMap.get(key).players.push(p.id);
        }
    }
    const pairs = [...pairMap.values()];

    // Takım + uyruk çiftleri (ülke modu); takımın kendi ülkesi hariç
    const natMap = new Map();
    for (const p of players.values()) for (const tid of p.teams) {
        if (teams.get(tid).country === p.nationality) continue;
        const key = tid + '|' + p.nationality;
        if (!natMap.has(key)) natMap.set(key, { a: tid, nat: p.nationality, players: [] });
        natMap.get(key).players.push(p.id);
    }
    const countryPairs = [...natMap.values()];

    return new GameData({ teams, players, countries, teamAlias, teamPlayers, pairs, pairMap, countryPairs, errors });
}

// ---------- oyun verisi ----------
class GameData {
    constructor(d) {
        Object.assign(this, d);
        const T = id => this.teams.get(id);
        const tier1 = p => T(p.a).tier === 1, tier1b = p => T(p.b).tier === 1;
        // Zorluk havuzları önceden hesaplanır
        this.pools = {
            easy: this.pairs.filter(p => tier1(p) && tier1b(p)),
            medium: this.pairs.filter(p => (tier1(p) !== tier1b(p)) && Math.max(T(p.a).tier, T(p.b).tier) <= 2),
            // zor: bir elit + bir küçük takım, ya da iki orta seviye takım
            hard: this.pairs.filter(p => {
                const lo = Math.min(T(p.a).tier, T(p.b).tier), hi = Math.max(T(p.a).tier, T(p.b).tier);
                return (lo === 1 && hi === 3) || (lo === 2 && hi === 2);
            }),
            very_hard: this.pairs.filter(p => !tier1(p) && !tier1b(p) && Math.max(T(p.a).tier, T(p.b).tier) === 3),
            superlig: this.pairs.filter(p => (T(p.a).bigFour || T(p.b).bigFour) && Math.min(T(p.a).tier, T(p.b).tier) <= 2),
            country: this.countryPairs.filter(p => T(p.a).tier <= 2),
        };
    }

    stats() {
        return {
            players: this.players.size, teams: this.teams.size,
            memberships: [...this.players.values()].reduce((s, p) => s + p.teams.size, 0),
            pools: Object.fromEntries(Object.entries(this.pools).map(([k, v]) => [k, v.length])),
            errors: this.errors.length,
        };
    }

    teamView(id) {
        const t = this.teams.get(id);
        return { id: t.id, name: t.name, logo: t.logo };
    }
    countryView(nat) {
        const c = this.countries.get(nat);
        const raw = c ? c.name : nat;
        const name = raw.split(' ').map(w => w.charAt(0).toLocaleUpperCase('tr-TR') + w.slice(1)).join(' ');
        return { id: nat, name: raw.length <= 3 ? raw.toLocaleUpperCase('tr-TR') : name, flag: c ? c.flag : '' };
    }

    // Kullanıcının yazdığı takımı bul: önce birebir alias, sonra benzerlik
    resolveTeam(input) {
        const c = cleanText(input);
        if (!c) return null;
        if (this.teamAlias.has(c)) return this.teamAlias.get(c);
        let best = null, bestScore = 0;
        for (const [alias, id] of this.teamAlias) {
            const s = similarity(c, alias);
            if (s > bestScore) { bestScore = s; best = id; }
        }
        return bestScore >= 0.75 ? best : null;
    }
    resolveCountry(input) {
        const c = cleanText(input);
        if (!c) return null;
        if (this.countries.has(c)) return c;
        let best = null, bestScore = 0;
        for (const k of this.countries.keys()) {
            const s = similarity(c, k);
            if (s > bestScore) { bestScore = s; best = k; }
        }
        return bestScore >= 0.75 ? best : null;
    }

    commonPlayers(teamA, teamB) {
        const a = this.teamPlayers.get(teamA), b = this.teamPlayers.get(teamB);
        if (!a || !b) return [];
        return [...a].filter(pid => b.has(pid));
    }
    teamCountryPlayers(teamA, nat) {
        const a = this.teamPlayers.get(teamA);
        if (!a) return [];
        return [...a].filter(pid => this.players.get(pid).nationality === nat);
    }

    _makeRound(mode, aId, bId, answers) {
        const flip = Math.random() < 0.5 && mode !== 'country';
        const teamA = this.teamView(flip ? bId : aId);
        const teamB = mode === 'country' ? this.countryView(bId) : this.teamView(flip ? aId : bId);
        return { mode, teamA, teamB, key: [aId, bId].sort().join('|'), answers };
    }

    // Rastgele tur: mode = teams | superlig | country, recent = son kullanılan anahtarlar
    randomRound(mode, difficulty = 'hard', recent = new Set()) {
        let pool;
        if (mode === 'superlig') pool = this.pools.superlig;
        else if (mode === 'country') pool = this.pools.country;
        else pool = this.pools[difficulty] || this.pools.hard;
        if (!pool.length) pool = this.pairs;

        let pick = null;
        for (let i = 0; i < 40; i++) {
            const c = pool[Math.floor(Math.random() * pool.length)];
            const key = mode === 'country' ? [c.a, c.nat].sort().join('|') : c.a + '|' + c.b;
            pick = c;
            if (!recent.has(key)) break;
        }
        if (mode === 'country') return this._makeRound('country', pick.a, pick.nat, pick.players);
        return this._makeRound(mode, pick.a, pick.b, pick.players);
    }

    // Oyuncuların seçtiği takımlarla tur. inputB boşsa (tek oyuncu) rakip takımı biz seçeriz.
    customRound(mode, inputA, inputB) {
        const aId = this.resolveTeam(inputA);
        if (!aId) return { error: `"${inputA}" diye bir takım bulamadım.` };

        if (mode === 'country') {
            if (inputB) {
                const nat = this.resolveCountry(inputB);
                if (!nat) return { error: `"${inputB}" diye bir ülke bulamadım.` };
                const ans = this.teamCountryPlayers(aId, nat);
                if (!ans.length) return { error: `${this.teams.get(aId).name} takımında oynamış ${this.countryView(nat).name} uyruklu kimse yok.` };
                return this._makeRound('country', aId, nat, ans);
            }
            const options = this.countryPairs.filter(p => p.a === aId);
            if (!options.length) return { error: `${this.teams.get(aId).name} için uygun ülke bulunamadı.` };
            const c = options[Math.floor(Math.random() * options.length)];
            return this._makeRound('country', aId, c.nat, c.players);
        }

        if (inputB) {
            const bId = this.resolveTeam(inputB);
            if (!bId) return { error: `"${inputB}" diye bir takım bulamadım.` };
            if (aId === bId) return { error: 'İki farklı takım seçmelisiniz.' };
            const ans = this.commonPlayers(aId, bId);
            if (!ans.length) return { error: `${this.teams.get(aId).name} ve ${this.teams.get(bId).name} arasında ortak oyuncu yok. Başka deneyin.` };
            return this._makeRound(mode, aId, bId, ans);
        }

        let partners = this.pairs.filter(p => p.a === aId || p.b === aId).map(p => ({ id: p.a === aId ? p.b : p.a, players: p.players }));
        if (mode === 'superlig' && !this.teams.get(aId).bigFour) partners = partners.filter(p => this.teams.get(p.id).bigFour);
        const known = partners.filter(p => this.teams.get(p.id).tier <= 2);
        const list = known.length ? known : partners;
        if (!list.length) return { error: `${this.teams.get(aId).name} için ortak oyuncusu olan başka takım yok.` };
        const c = list[Math.floor(Math.random() * list.length)];
        return this._makeRound(mode, aId, c.id, c.players);
    }

    // Cevap kontrolü: sadece bu turun doğru cevapları içinde arar
    matchAnswer(answerIds, input) {
        const c = cleanText(input);
        if (c.length < 3) return null;
        let best = null, bestScore = 0;
        for (const pid of answerIds) {
            const p = this.players.get(pid);
            let score = 0;
            if (p.clean === c || p.aliases.includes(c) || p.tokens.includes(c)) score = 1;
            else if (c.length >= 4 && p.clean.includes(c)) score = 0.95;
            else {
                for (const t of [p.clean, ...p.aliases]) score = Math.max(score, similarity(c, t));
                for (const t of p.tokens) if (t.length >= 4) score = Math.max(score, similarity(c, t) - 0.05);
            }
            if (score > bestScore) { bestScore = score; best = p; }
        }
        return bestScore >= 0.75 ? best : null;
    }

    answerNames(answerIds, limit = 6) {
        const names = answerIds.map(id => this.players.get(id).name);
        return names.length > limit ? [...names.slice(0, limit), `+${names.length - limit} kişi daha`] : names;
    }
}

module.exports = { loadData, findDataDir, cleanText, similarity, parseCSV };
