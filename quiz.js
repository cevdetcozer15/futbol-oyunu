// =====================================================================
//  FİLM ve DİZİ bilgi yarışması
//   - Veri: films.csv, series.csv, cast-works.csv (build-quiz-data.js)
//   - Tek oyunculu: GET /api/quiz/:cat?n=10   (cat = film | dizi)
//   - Online: socket.io "quiz:*" olayları, 4 haneli oda kodu, 2-8 oyuncu
//  Sorular kolay tutulur: yıl sorulmaz; oyuncu, karakter, Türkçe ad,
//  ünlü yönetmen ve kanal soruları. Her soruda tek doğru şık vardır.
// =====================================================================
const fs = require('fs');
const path = require('path');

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
    const head = rows.shift() || [];
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
function readCSV(dir, name) {
    const file = [path.join(dir, name), path.join(dir, 'data', name), path.join(process.cwd(), name)].find(f => fs.existsSync(f));
    return file ? parseCSV(fs.readFileSync(file, 'utf8')) : [];
}

// ---------- yardımcılar ----------
const rand = n => Math.floor(Math.random() * n);
const pick = arr => arr[rand(arr.length)];
function shuffle(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const fold = s => String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();
const split = v => (v ? v.split('|').map(s => s.trim()).filter(Boolean) : []);

function loadData(dir) {
    // cast-works: oyuncu adı → bu veri setinde oynadığı tüm yapımlar (Wikidata kodu)
    // char-works: karakter adı → geçtiği tüm yapımlar (aynı karakter iki dizide olabilir: Saul Goodman)
    const works = new Map(), charWorks = new Map(), charFame = new Map();
    for (const r of readCSV(dir, 'cast-works.csv')) {
        const map = r.type === 'character' ? charWorks : works;
        if (r.type === 'character' && r.fame) charFame.set(fold(r.name), parseInt(r.fame, 10) || 0);
        const k = fold(r.name);
        const set = map.get(k) || new Set();
        split(r.works).forEach(q => set.add(q));
        map.set(k, set);
    }
    const toItem = r => ({
        id: r.id, kind: r.kind, origin: r.origin, q: r.wikidata, title: r.title, titleTr: r.title_tr || r.title,
        year: parseInt(r.year, 10) || null, imdb: r.imdb,
        directors: split(r.directors), famousDirectors: split(r.directors_famous),
        cast: split(r.cast), characters: split(r.characters), networks: split(r.network),
    });
    const items = {
        film: readCSV(dir, 'films.csv').map(toItem).filter(i => i.title),
        dizi: readCSV(dir, 'series.csv').map(toItem).filter(i => i.title),
        // MEME: YouTube videosu 3 sn oynar, hangi meme olduğu sorulur
        meme: readCSV(dir, 'memes.csv').filter(r => /^[\w-]{11}$/.test(r.youtube)).map(r => ({
            id: r.id, kind: 'meme', name: r.name, nameTr: r.name_tr || '', youtube: r.youtube,
            start: Math.max(0, parseFloat(r.start) || 0), ytTitle: r.yt_title || '', cast: [], characters: [],
        })),
    };
    // Eski biçimli films.csv (cast_all sütunu) ile de çalış: oyuncu listesini ters indekse ekle
    for (const r of readCSV(dir, 'films.csv')) {
        if (!r.cast_all) continue;
        for (const name of split(r.cast_all)) {
            const k = fold(name);
            const set = works.get(k) || new Set();
            set.add(r.wikidata); works.set(k, set);
        }
    }
    // Satırdaki listeleri de ekle (ters indekste eksik kalmasın)
    for (const list of Object.values(items)) for (const it of list) {
        for (const a of it.cast) { const k = fold(a); const set = works.get(k) || new Set(); set.add(it.q); works.set(k, set); }
        for (const c of it.characters) { const k = fold(c); const set = charWorks.get(k) || new Set(); set.add(it.q); charWorks.set(k, set); }
    }
    // Hazır soru bankası (film-sorular.csv, dizi-sorular.csv): varsa otomatik üretilen soruların yerine geçer
    const bank = {};
    for (const cat of ['film', 'dizi']) {
        bank[cat] = readCSV(dir, `${cat}-sorular.csv`)
            .map((r, i) => ({ id: `${cat}-${i}`, q: (r.soru || '').trim(), correct: (r.dogru || '').trim(),
                wrongs: [r.yanlis1, r.yanlis2, r.yanlis3].map(x => (x || '').trim()).filter(Boolean), info: (r.bilgi || '').trim(),
                emoji: (r.emoji || '').trim(), image: /^https:\/\//.test((r.gorsel || '').trim()) ? r.gorsel.trim() : '',
                answerImage: /^https:\/\//.test((r.gorsel_cevap || '').trim()) ? r.gorsel_cevap.trim() : '' }))
            .filter(b => b.q && b.correct && b.wrongs.length === 3);
    }
    return { items, works, charWorks, charFame, bank, recent: {} };
}

// Ekranda gösterilen ad: Türkçe adı farklıysa ikisi birden ("Baba (The Godfather)")
// İki ad birbirine çok benziyorsa (Matrix / The Matrix) Türkçe ad sorusu cevabı ele verir
function similar(a, b) {
    a = fold(a).replace(/[^a-z0-9]/g, ''); b = fold(b).replace(/[^a-z0-9]/g, '');
    if (!a || !b) return true;
    if (a.includes(b) || b.includes(a)) return true;
    const grams = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
    const ga = grams(a), gb = grams(b); let inter = 0;
    for (const [g, n] of ga) inter += Math.min(n, gb.get(g) || 0);
    return (2 * inter) / Math.max(1, a.length + b.length - 2) >= 0.5;
}
const displayName = it => (fold(it.titleTr) === fold(it.title) ? it.title : `${it.titleTr} (${it.title})`);

function makeQuestion(text, correct, wrongs, info, it) {
    const options = shuffle([correct, ...wrongs.slice(0, 3)]);
    return { q: text, options, answer: options.indexOf(correct), info, imdb: it && it.imdb };
}
// havuzdan koşula uyan, birbirinden farklı n öğe
function distinct(pool, n, ok, key = x => x) {
    const out = []; const seen = new Set();
    for (const x of shuffle(pool)) {
        const k = fold(key(x));
        if (seen.has(k) || !ok(x)) continue;
        seen.add(k); out.push(x);
        if (out.length === n) break;
    }
    return out;
}

const MEME_CLIP = 7;  // saniye: soru sırasında sessiz oynayan kısım
// Şık: film / dizi / viral video adı. Aynı filmden birden çok sahne olabilir (name_tr = sahne)
const memeName = m => m.name;
function makeMemeGenerators(DATA) {
    const items = DATA.items.meme;
    return {
        meme(used) {
            const m = pick(items.filter(x => !used.has(x.id)));
            if (!m) return null;
            // Aynı söz iki kez şık olamaz
            const wrongs = distinct(items, 3, x => fold(x.name) !== fold(m.name), memeName).map(memeName);
            if (wrongs.length < 3) return null;
            items.filter(x => fold(x.name) === fold(m.name)).forEach(x => used.add(x.id));
            // Video sesi kapalı oynar (söz duyulup cevap ele verilmesin); cevaptan sonra sesli baştan oynar
            const q = makeQuestion('🤐 Ses kapalı! Bu videonun meşhur sözü hangisi?', memeName(m), wrongs, `"${m.name}"`, null);
            q.media = { youtube: m.youtube, start: m.start, stopAt: m.start + MEME_CLIP, muted: true };
            return q;
        },
        // Kesme ekranında işaretlenmiş sahneler: video replikte durur, devamı sorulur
        replik(used) {
            const cuts = DATA.cuts || new Map();
            const m = pick(items.filter(x => !used.has(x.id) && cuts.has(x.id)));
            if (!m) return null;
            const c = cuts.get(m.id);
            items.filter(x => fold(x.name) === fold(m.name)).forEach(x => used.add(x.id));
            const q = makeQuestion('🎬 Devamı ne?', c.answer, c.wrongs, `${m.name}${m.nameTr ? ': "' + m.nameTr + '"' : ''}`, null);
            q.media = { youtube: m.youtube, start: m.start, stopAt: c.cut };
            return q;
        },
    };
}

function makeGenerators(DATA, cat) {
    if (cat === 'meme') return makeMemeGenerators(DATA);
    const items = DATA.items[cat];
    const isFilm = cat === 'film';
    const word = isFilm ? 'film' : 'dizi';
    const wordGen = isFilm ? 'filmin' : 'dizinin';   // ilgi hali: "filmin", "dizinin"
    const playedIn = (actor, it) => {
        const w = DATA.works.get(fold(actor));
        return (w && w.has(it.q)) || it.cast.some(c => fold(c) === fold(actor));
    };
    const info = it => [displayName(it), it.year,
        it.directors.length && isFilm ? 'Yönetmen: ' + it.directors.join(', ') : '',
        it.networks.length && !isFilm ? 'Kanal: ' + it.networks.join(', ') : '',
        it.cast.length ? 'Oyuncular: ' + it.cast.slice(0, 4).join(', ') : ''].filter(Boolean).join(' · ');
    // Yanlış şıklar için aynı kökenden (Türk dizisine Türk dizisi) seçmek soruyu adil tutar
    const sameGroup = it => items.filter(x => isFilm || (x.origin === 'tr') === (it.origin === 'tr'));
    // Yönetmen soruları: çok tanınan ve bu listede en az 2 filmi olan yönetmenler (Nolan, Spielberg, Kubrick...)
    const dirCount = new Map();
    items.forEach(i => i.famousDirectors.forEach(d => dirCount.set(fold(d), (dirCount.get(fold(d)) || 0) + 1)));
    const bigDir = d => (dirCount.get(fold(d)) || 0) >= 2;
    const famousDirectors = [...new Set(items.flatMap(i => i.famousDirectors).filter(bigDir))];
    // Karakter soruları: Türk dizilerinde hepsi, diğerlerinde tanınan karakterler (20+ dilde sayfası olan)
    // Genel ya da mitolojik/dini figürler başka eserlerde de geçer: sorulmaz
    const GENERIC_CHARS = new Set(['death', 'saint joseph', 'odin', 'cain', 'lilith', 'presence', 'god', 'jesus', 'satan', 'lucifer']);
    const askChars = it => it.characters.filter(c => !GENERIC_CHARS.has(fold(c))
        && (it.origin === 'tr' || !DATA.charFame.has(fold(c)) || DATA.charFame.get(fold(c)) >= 20));
    const allNetworks = [...new Set(items.filter(i => i.origin === 'tr').flatMap(i => i.networks))];
    const allChars = it => items.filter(x => x !== it).flatMap(x => x.characters);

    const fresh = (used, cond) => items.filter(x => !used.has(x.id) && cond(x));

    return {
        // "X bu filmlerden/dizilerden hangisinde oynadı?"
        actor(used) {
            const it = pick(fresh(used, x => x.cast.length));
            if (!it) return null;
            const a = pick(it.cast);
            const wrongs = distinct(sameGroup(it), 3, x => x !== it && !playedIn(a, x), displayName).map(displayName);
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`⭐ ${a} bu ${word}lerden hangisinde oynadı?`, displayName(it), wrongs, info(it), it);
        },
        // "X ve Y hangi filmde birlikte oynadı?"
        duo(used) {
            const it = pick(fresh(used, x => x.cast.length >= 2));
            if (!it) return null;
            const [a, b] = shuffle(it.cast);
            const wrongs = distinct(sameGroup(it), 3, x => x !== it && !(playedIn(a, x) && playedIn(b, x)), displayName).map(displayName);
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`🤝 ${a} ve ${b} hangi ${word}de birlikte oynadı?`, displayName(it), wrongs, info(it), it);
        },
        // "'Walter White' hangi dizinin karakteri?"
        character(used) {
            const it = pick(fresh(used, x => askChars(x).length));
            if (!it) return null;
            const c = pick(askChars(it));
            const inIt = x => (DATA.charWorks.get(fold(c)) || new Set()).has(x.q) || x.characters.some(y => fold(y) === fold(c));
            const wrongs = distinct(sameGroup(it), 3, x => x !== it && !inIt(x), displayName).map(displayName);
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`🎭 "${c}" hangi ${wordGen} karakteri?`, displayName(it), wrongs, info(it), it);
        },
        // Türkiye'deki adı verilir, orijinal adı sorulur
        trName(used) {
            const it = pick(fresh(used, x => x.origin !== 'tr' && !similar(x.titleTr, x.title)));
            if (!it) return null;
            // Aynı Türkçe adı taşıyan başka yapım ("Baba": The Godfather / The Father) yanlış şık olamaz
            const wrongs = distinct(sameGroup(it), 3, x => x !== it && x.origin !== 'tr' && fold(x.titleTr) !== fold(it.titleTr), x => x.title).map(x => x.title);
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`🇹🇷 Türkiye'de "${it.titleTr}" adıyla bilinen ${wordGen} İngilizce adı nedir?`, it.title, wrongs, info(it), it);
        },
        // "X filminin yönetmeni kim?" (yalnızca çok tanınan yönetmenler)
        director(used) {
            if (!isFilm) return null;
            const it = pick(fresh(used, x => x.famousDirectors.some(bigDir)));
            if (!it) return null;
            const correct = pick(it.famousDirectors.filter(bigDir));
            const wrongs = distinct(famousDirectors, 3, d => !it.directors.some(x => fold(x) === fold(d)));
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`🎬 "${displayName(it)}" filminin yönetmeni kim?`, correct, wrongs, info(it), it);
        },
        // "Bu filmlerden hangisinin yönetmeni X?"
        byDirector(used) {
            if (!isFilm) return null;
            const it = pick(fresh(used, x => x.famousDirectors.some(bigDir)));
            if (!it) return null;
            const d = pick(it.famousDirectors.filter(bigDir));
            const wrongs = distinct(items, 3, x => x !== it && !x.directors.some(y => fold(y) === fold(d)), displayName).map(displayName);
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`🎥 Bu filmlerden hangisinin yönetmeni ${d}?`, displayName(it), wrongs, info(it), it);
        },
        // Türk dizileri: "X hangi kanalda yayınlandı?"
        network(used) {
            if (isFilm) return null;
            const it = pick(fresh(used, x => x.origin === 'tr' && x.networks.length));
            if (!it) return null;
            const correct = pick(it.networks);
            const wrongs = distinct(allNetworks, 3, n => !it.networks.some(x => fold(x) === fold(n)));
            if (wrongs.length < 3) return null;
            used.add(it.id);
            return makeQuestion(`📺 "${it.title}" dizisi hangi kanalda yayınlandı?`, correct, wrongs, info(it), it);
        },
    };
}

// Soru tipi planı: oyuncu soruları ağırlıklı, her tipten birkaç tane
const PLANS = {
    film: ['actor', 'duo', 'character', 'trName', 'actor', 'director', 'duo', 'character', 'byDirector', 'actor'],
    dizi: ['actor', 'character', 'network', 'duo', 'actor', 'trName', 'character', 'network', 'duo', 'actor'],
    meme: [...Array(5).fill('replik'), ...Array(5).fill('meme')],   // kesilmiş sahne yoksa hepsi "nereden"
};
// Hazır sorulardan n tane: son oyunlarda sorulanlar mümkünse tekrar gelmez
function makeBankQuiz(DATA, cat, n) {
    const bank = DATA.bank[cat];
    const recent = DATA.recent[cat] || (DATA.recent[cat] = []);
    const fresh = shuffle(bank.filter(b => !recent.includes(b.id)));
    const chosen = [...fresh, ...shuffle(bank.filter(b => recent.includes(b.id)))].slice(0, n);
    recent.push(...chosen.map(b => b.id));
    recent.splice(0, Math.max(0, recent.length - Math.floor(bank.length * 0.6)));
    return chosen.map(b => ({ type: 'hazir', ...makeQuestion((cat === 'film' ? '🎬 ' : '📺 ') + b.q, b.correct, b.wrongs, b.info),
        visual: (b.emoji || b.image) ? { emoji: b.emoji, image: b.image } : null,
        answerVisual: b.answerImage ? { emoji: b.emoji, image: b.answerImage } : null }));
}
function makeQuiz(DATA, cat, n = 10) {
    if (DATA.bank && DATA.bank[cat] && DATA.bank[cat].length >= n) return makeBankQuiz(DATA, cat, n);
    const gen = makeGenerators(DATA, cat);
    const plan = shuffle(PLANS[cat]);
    const types = Object.keys(gen);
    const used = new Set();
    const out = [];
    for (let i = 0; out.length < n && i < n * 8; i++) {
        const type = i < plan.length ? plan[i] : (cat === 'meme' ? 'meme' : pick(types));
        const q = gen[type](used);
        if (q) out.push({ type, ...q });
    }
    return out;
}

// =====================================================================
//  Online oda
// =====================================================================
const QUESTION_MS = +process.env.QUIZ_QUESTION_MS || 20000;
const REVEAL_MS = +process.env.QUIZ_REVEAL_MS || 4500;
const MAX_PLAYERS = 8;
const RECONNECT_GRACE_MS = +process.env.QUIZ_GRACE_MS || 60000;
const QUESTIONS_PER_GAME = 10;
const points = msLeft => 100 + Math.round(Math.max(0, msLeft) / 1000 * 5);

function attachOnline(io, DATA) {
    const rooms = {};
    const newCode = () => { let c; do { c = String(1000 + rand(9000)); } while (rooms[c]); return c; };
    const ch = code => 'quiz:' + code;

    function clearTimer(room) { if (room.timer) clearTimeout(room.timer); room.timer = null; }
    function publicState(room, idx) {
        const q = room.questions[room.qIndex];
        const showAnswer = room.status === 'reveal' || room.status === 'over';
        return {
            code: room.code, cat: room.cat, status: room.status, you: idx, host: room.host,
            total: room.questions.length, qIndex: room.qIndex,
            serverNow: Date.now(), deadline: room.deadline,
            players: room.players.map(p => ({
                name: p.name, score: p.score, correct: p.correct, wrong: p.wrong, skipped: p.skipped,
                answered: p.choice !== null, connected: !p.disconnectedAt,
                lastGain: showAnswer ? p.lastGain : 0,
                choice: showAnswer ? p.choice : null,
            })),
            question: q && room.status !== 'lobby' ? { q: q.q, options: q.options, media: q.media || null, visual: q.visual || null } : null,
            answer: showAnswer && q ? q.answer : null,
            info: showAnswer && q ? q.info : '',
            answerVisual: showAnswer && q ? q.answerVisual || null : null,   // cevap fotoğrafı soru sırasında gönderilmez
        };
    }
    function broadcast(room) {
        room.players.forEach((p, i) => { if (p.socketId) io.to(p.socketId).emit('quiz:state', publicState(room, i)); });
    }
    function startQuestion(room) {
        clearTimer(room);
        room.status = 'question';
        room.players.forEach(p => { p.choice = null; p.lastGain = 0; });
        room.deadline = Date.now() + QUESTION_MS;
        room.timer = setTimeout(() => reveal(room), QUESTION_MS + 300);
        broadcast(room);
    }
    function reveal(room) {
        if (room.status !== 'question') return;
        clearTimer(room);
        const q = room.questions[room.qIndex];
        // Puanlar ve sayaçlar cevap herkese açılırken işlenir (soru sırasında kimin doğru bildiği görünmesin)
        room.players.forEach(p => {
            if (p.choice === null) p.choice = -1;                 // süre doldu = geçti
            if (p.choice === -1) { p.skipped++; p.lastGain = 0; }
            else if (p.choice === q.answer) { p.correct++; p.score += p.lastGain; }
            else { p.wrong++; p.lastGain = 0; }
        });
        room.status = 'reveal';
        broadcast(room);
        room.timer = setTimeout(() => {
            if (room.qIndex + 1 < room.questions.length) { room.qIndex++; startQuestion(room); }
            else { room.status = 'over'; clearTimer(room); broadcast(room); }
        }, room.cat === 'meme' ? REVEAL_MS + 3500 : REVEAL_MS);  // meme'de videonun devamı izlensin
    }
    function maybeReveal(room) {
        const active = room.players.filter(p => !p.disconnectedAt);
        if (active.length && active.every(p => p.choice !== null)) reveal(room);
    }
    function newGame(room) {
        room.questions = makeQuiz(DATA, room.cat, QUESTIONS_PER_GAME);
        room.qIndex = 0;
        room.players.forEach(p => { p.score = 0; p.correct = 0; p.wrong = 0; p.skipped = 0; p.choice = null; p.lastGain = 0; });
        startQuestion(room);
    }
    function removePlayer(room, idx) {
        room.players.splice(idx, 1);
        if (!room.players.length) { clearTimer(room); delete rooms[room.code]; return; }
        if (room.host >= room.players.length || room.host === idx) room.host = 0;
        else if (room.host > idx) room.host--;
        if (room.status === 'question') maybeReveal(room);
        broadcast(room);
    }

    io.on('connection', socket => {
        const myIdx = room => room.players.findIndex(p => p.socketId === socket.id);
        const cleanName = n => String(n || '').trim().slice(0, 12) || 'Oyuncu';

        socket.on('quiz:create', ({ cat, name, clientId } = {}) => {
            if (!DATA.items[cat] || DATA.items[cat].length < 20) return socket.emit('quiz:error', 'Bu kategori henüz hazır değil.');
            const code = newCode();
            rooms[code] = {
                code, cat, status: 'lobby', host: 0, questions: [], qIndex: 0, deadline: 0, timer: null,
                players: [{ socketId: socket.id, clientId, name: cleanName(name), score: 0, correct: 0, wrong: 0, skipped: 0, choice: null, lastGain: 0 }],
            };
            socket.join(ch(code));
            broadcast(rooms[code]);
        });

        socket.on('quiz:join', ({ code, name, clientId, cat } = {}) => {
            const room = rooms[String(code || '').trim()];
            if (!room) return socket.emit('quiz:error', 'Oda bulunamadı.');
            if (cat && room.cat !== cat) return socket.emit('quiz:error', `Bu bir ${room.cat === 'film' ? 'FİLM' : 'DİZİ'} odası. Ana menüden ${room.cat === 'film' ? 'FİLM' : 'DİZİ'} kategorisini seçip katıl.`);
            const back = room.players.findIndex(p => p.clientId && p.clientId === clientId);
            if (back >= 0) { room.players[back].socketId = socket.id; room.players[back].disconnectedAt = null; socket.join(ch(room.code)); return broadcast(room); }
            if (room.status === 'question' || room.status === 'reveal') return socket.emit('quiz:error', 'Oyun devam ediyor, bitince katılabilirsin.');
            if (room.players.length >= MAX_PLAYERS) return socket.emit('quiz:error', 'Oda dolu.');
            let nm = cleanName(name);
            if (room.players.some(p => fold(p.name) === fold(nm))) nm = (nm.slice(0, 10) + ' ' + (room.players.length + 1));
            room.players.push({ socketId: socket.id, clientId, name: nm, score: 0, correct: 0, wrong: 0, skipped: 0, choice: null, lastGain: 0 });
            socket.join(ch(room.code));
            broadcast(room);
        });

        socket.on('quiz:rejoin', ({ code, clientId } = {}) => {
            const room = rooms[String(code || '')];
            const idx = room ? room.players.findIndex(p => p.clientId && p.clientId === clientId) : -1;
            if (idx < 0) return socket.emit('quiz:closed', 'Oda kapanmış.');
            room.players[idx].socketId = socket.id;
            room.players[idx].disconnectedAt = null;
            socket.join(ch(room.code));
            broadcast(room);
        });

        socket.on('quiz:start', ({ code } = {}) => {
            const room = rooms[code];
            if (!room || myIdx(room) !== room.host) return;
            if (room.status !== 'lobby' && room.status !== 'over') return;
            if (room.players.length < 2) return socket.emit('quiz:error', 'Başlamak için en az 2 oyuncu gerekli.');
            newGame(room);
        });

        // choice: 0-3 şık, -1 = geç
        socket.on('quiz:answer', ({ code, choice } = {}) => {
            const room = rooms[code];
            if (!room || room.status !== 'question') return;
            const idx = myIdx(room);
            if (idx < 0) return;
            const p = room.players[idx];
            if (p.choice !== null) return;
            const q = room.questions[room.qIndex];
            const c = Number.isInteger(choice) && choice >= 0 && choice < q.options.length ? choice : -1;
            p.choice = c;
            p.lastGain = c === q.answer ? points(room.deadline - Date.now()) : 0;  // açılışta eklenir
            broadcast(room);
            maybeReveal(room);
        });

        socket.on('quiz:leave', ({ code } = {}) => {
            const room = rooms[code];
            if (!room) return;
            const idx = myIdx(room);
            socket.leave(ch(code));
            if (idx >= 0) removePlayer(room, idx);
        });

        socket.on('disconnect', () => {
            for (const room of Object.values(rooms)) {
                const p = room.players.find(pl => pl.socketId === socket.id);
                if (!p) continue;
                p.disconnectedAt = Date.now();
                p.socketId = null;
                if (room.status === 'question') maybeReveal(room);
                broadcast(room);
                setTimeout(() => {
                    const i = room.players.indexOf(p);
                    if (rooms[room.code] === room && i >= 0 && p.disconnectedAt && Date.now() - p.disconnectedAt >= RECONNECT_GRACE_MS) removePlayer(room, i);
                }, RECONNECT_GRACE_MS + 100);
            }
        });
    });
    return rooms;
}

module.exports = function attachQuiz(app, io, dir = __dirname) {
    const DATA = loadData(dir);
    console.log(`🎬 Film: ${DATA.items.film.length}, 📺 Dizi: ${DATA.items.dizi.length}, 😂 Meme: ${DATA.items.meme.length}, oyuncu indeksi: ${DATA.works.size}`);
    app.get('/api/quiz/:cat', (req, res) => {
        const cat = req.params.cat;
        if (!DATA.items[cat] || DATA.items[cat].length < 20) return res.status(503).json({ error: 'Bu kategori henüz hazır değil.' });
        const n = Math.min(Math.max(parseInt(req.query.n, 10) || 10, 1), 20);
        res.set('Cache-Control', 'no-store').json({ total: DATA.items[cat].length, questions: makeQuiz(DATA, cat, n) });
    });
    // eski adres
    app.get('/api/film/quiz', (req, res) => res.redirect(307, '/api/quiz/film' + (req.query.n ? '?n=' + req.query.n : '')));
    const rooms = io ? attachOnline(io, DATA) : null;
    return { DATA, rooms };
};
module.exports.loadData = loadData;
module.exports.makeQuiz = makeQuiz;
