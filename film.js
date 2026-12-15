// =====================================================================
//  FİLM kategorisi — IMDb ilk 250 filmden 4 şıklı sorular
//  Veri: films.csv (build-films.js ile Wikidata'dan doğrulanır)
//  GET /api/film/quiz?n=10  → { questions: [{ q, options[4], answer, info }] }
// =====================================================================
const fs = require('fs');
const path = require('path');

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
    const head = rows.shift() || [];
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

function loadFilms(dir) {
    const candidates = [path.join(dir, 'films.csv'), path.join(dir, 'data', 'films.csv'), path.join(process.cwd(), 'films.csv')];
    const file = candidates.find(f => fs.existsSync(f));
    if (!file) return [];
    const split = v => (v ? v.split('|').map(s => s.trim()).filter(Boolean) : []);
    return parseCSV(fs.readFileSync(file, 'utf8')).map(r => ({
        id: r.id, title: r.title, titleTr: r.title_tr || r.title, year: parseInt(r.year, 10),
        imdb: r.imdb, directors: split(r.directors), cast: split(r.cast), castAll: new Set(split(r.cast_all)),
    })).filter(f => f.title && f.year);
}

// ---------- yardımcılar ----------
const rand = n => Math.floor(Math.random() * n);
const pick = arr => arr[rand(arr.length)];
function shuffle(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const fold = s => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '');
// Türkçe adı farklıysa ikisini birden göster: "Baba (The Godfather)"
const filmName = f => (fold(f.titleTr) === fold(f.title) ? f.title : `${f.titleTr} (${f.title})`);
// Doğru cevap + 3 yanlış şık → karıştırılmış soru
function makeQuestion(q, correct, wrongs, info, film) {
    const options = shuffle([correct, ...wrongs.slice(0, 3)]);
    return { q, options, answer: options.indexOf(correct), info, imdb: film && film.imdb };
}
// havuzdan koşula uyan, birbirinden ve doğru cevaptan farklı n öğe
function distinct(pool, n, ok, key = x => x) {
    const out = []; const seen = new Set();
    for (const x of shuffle(pool)) {
        const k = fold(String(key(x)));
        if (seen.has(k) || !ok(x)) continue;
        seen.add(k); out.push(x);
        if (out.length === n) break;
    }
    return out;
}

function makeGenerators(films) {
    const allDirectors = [...new Set(films.flatMap(f => f.directors))];
    const withDir = films.filter(f => f.directors.length);
    const withCast = films.filter(f => f.cast.length);
    // Oyuncu sorusunda yanlış şık olacak filmin oyuncu listesi dolu olmalı (eksik veri yanlış şık üretmesin)
    const castKnown = films.filter(f => f.castAll.size >= 5);
    const info = f => `${filmName(f)} · ${f.year}${f.directors.length ? ' · Yönetmen: ' + f.directors.join(', ') : ''}`;

    return {
        // "X filminin yönetmeni kim?"
        director(used) {
            const f = pick(withDir.filter(x => !used.has(x.id)));
            if (!f) return null;
            const correct = pick(f.directors);
            const wrongs = distinct(allDirectors, 3, d => !f.directors.some(x => fold(x) === fold(d)));
            if (wrongs.length < 3) return null;
            used.add(f.id);
            return makeQuestion(`🎬 "${filmName(f)}" filminin yönetmeni kim?`, correct, wrongs, info(f), f);
        },
        // "Hangi filmi X yönetti?"
        byDirector(used) {
            const f = pick(withDir.filter(x => !used.has(x.id)));
            if (!f) return null;
            const d = pick(f.directors);
            const wrongs = distinct(films, 3, x => x.id !== f.id && !x.directors.some(y => fold(y) === fold(d)) && x.directors.length, filmName).map(filmName);
            if (wrongs.length < 3) return null;
            used.add(f.id);
            return makeQuestion(`🎥 Bu filmlerden hangisinin yönetmeni ${d}?`, filmName(f), wrongs, info(f), f);
        },
        // "X hangi yıl vizyona girdi?"
        year(used) {
            const f = pick(films.filter(x => !used.has(x.id)));
            if (!f) return null;
            const now = new Date().getFullYear();
            const years = shuffle([-6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6].map(d => f.year + d).filter(y => y <= now)).slice(0, 3);
            used.add(f.id);
            return makeQuestion(`📅 "${filmName(f)}" hangi yıl vizyona girdi?`, String(f.year), years.map(String), info(f), f);
        },
        // "X hangi filmde oynadı?"
        actor(used) {
            const f = pick(withCast.filter(x => !used.has(x.id)));
            if (!f) return null;
            const a = pick(f.cast);
            const wrongs = distinct(castKnown, 3, x => x.id !== f.id && !x.castAll.has(a), filmName).map(filmName);
            if (wrongs.length < 3) return null;
            used.add(f.id);
            return makeQuestion(`⭐ ${a} bu filmlerden hangisinde oynadı?`, filmName(f), wrongs, info(f) + ` · Oyuncular: ${f.cast.join(', ')}`, f);
        },
        // "Hangisi daha önce vizyona girdi?" (yıllar en az 3 yıl arayla)
        oldest(used) {
            const chosen = [];
            for (const f of shuffle(films.filter(x => !used.has(x.id)))) {
                if (chosen.every(c => Math.abs(c.year - f.year) >= 3)) chosen.push(f);
                if (chosen.length === 4) break;
            }
            if (chosen.length < 4) return null;
            const old = chosen.reduce((a, b) => (a.year <= b.year ? a : b));
            used.add(old.id);
            return makeQuestion('⏳ Bu filmlerden hangisi daha önce vizyona girdi?', filmName(old),
                chosen.filter(c => c !== old).map(filmName),
                chosen.sort((a, b) => a.year - b.year).map(c => `${c.titleTr} ${c.year}`).join(' · '), old);
        },
    };
}

function makeQuiz(films, n = 10) {
    const gen = makeGenerators(films);
    // Soru tipi dağılımı: yönetmen ve oyuncu soruları ağırlıklı
    const plan = ['director', 'actor', 'year', 'byDirector', 'actor', 'oldest', 'director', 'year', 'actor', 'byDirector'];
    const used = new Set();
    const out = [];
    for (let i = 0; out.length < n && i < n * 6; i++) {
        const type = i < n ? plan[i % plan.length] : pick(Object.keys(gen));
        const q = gen[type](used);
        if (q) out.push({ type, ...q });
    }
    return shuffle(out);
}

module.exports = function attachFilm(app, dir = __dirname) {
    const films = loadFilms(dir);
    console.log(`🎬 Film verisi: ${films.length} film`);
    app.get('/api/film/quiz', (req, res) => {
        if (films.length < 20) return res.status(503).json({ error: 'Film verisi henüz hazır değil.' });
        const n = Math.min(Math.max(parseInt(req.query.n, 10) || 10, 1), 20);
        res.set('Cache-Control', 'no-store').json({ total: films.length, questions: makeQuiz(films, n) });
    });
    return films;
};
module.exports.loadFilms = loadFilms;
module.exports.makeQuiz = makeQuiz;
