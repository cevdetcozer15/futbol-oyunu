// =====================================================================
//  ÇİZİM — sırayla biri çizer, diğerleri tahmin eder (online oda)
//   - oda: 2-10 kişi, 4 haneli kod; oyun sürerken de katılınabilir
//   - her turda herkes bir kez çizer; çizen 3 kelimeden birini seçer
//   - kelime yalnızca çizene ve bilenlere gönderilir, diğerlerine harf
//     sayısı (süre ilerledikçe birkaç harf açılır)
//   - çizim komutları sunucuda tutulur: sonradan gelen / bağlantısı kopan
//     oyuncu resmi baştan alır
//   - kelimeler: cizim-kelimeler.csv (kelime, zorluk: kolay|orta|zor)
// =====================================================================
const fs = require('fs');
const path = require('path');

const CHOOSE_MS = +process.env.CIZIM_CHOOSE_MS || 15000;
const REVEAL_MS = +process.env.CIZIM_REVEAL_MS || 5500;
const GRACE_MS = +process.env.CIZIM_GRACE_MS || 60000;
const DRAW_SCALE = +process.env.CIZIM_DRAW_SCALE || 1;   // testte süreyi kısaltmak için
const MAX_PLAYERS = 10;
const ROUNDS = [1, 2, 3, 4, 5], SECONDS = [45, 60, 80, 100, 120];
const W = 800, H = 600;            // çizim alanının sanal boyutu (her ekranda aynı)
const MAX_POINTS = 60000;          // bir resimdeki en çok nokta
const MAX_OPS = 3000;

const rand = n => Math.floor(Math.random() * n);
const fold = t => String(t || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
}
// 1 harf hatası (kısa kelimede sayılmaz)
const isClose = (g, w) => w.length >= 4 && Math.abs(g.length - w.length) <= 1 && distance(g, w) === 1;

function loadWords(dir) {
    const out = { kolay: [], orta: [], zor: [] }; const seen = new Set();
    const lines = fs.readFileSync(path.join(dir, 'cizim-kelimeler.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1);
    for (const l of lines) {
        const [w, z] = l.split(',').map(s => (s || '').trim());
        if (!w || !out[z] || seen.has(fold(w))) continue;
        seen.add(fold(w)); out[z].push(w);
    }
    return out;
}

module.exports = function attachCizim(io, dir = __dirname) {
    const WORDS = loadWords(dir);
    console.log(`✏️ Çizim: ${WORDS.kolay.length + WORDS.orta.length + WORDS.zor.length} kelime`);
    const rooms = {};
    const newCode = () => { let c; do { c = String(1000 + rand(9000)); } while (rooms[c]); return c; };
    const online = room => room.players.filter(p => !p.disconnectedAt);
    const clear = room => { clearTimeout(room.timer); room.timer = null; (room.hintTimers || []).forEach(clearTimeout); room.hintTimers = []; };
    const inGame = room => ['choose', 'draw', 'reveal'].includes(room.status);
    const knows = (room, p) => p === room.drawer || p.guessed;
    const after = (room, fn, ms) => { room.timer = setTimeout(fn, ms); };

    function mask(room) { return [...room.word].map((c, i) => (/[\p{L}\p{N}]/u.test(c) && !room.hints.has(i) ? '_' : c)).join(''); }
    function stateFor(room, p) {
        const reveal = room.status === 'reveal';
        const drawing = room.status === 'draw' || reveal;
        return {
            code: room.code, status: room.status, you: p.id, host: room.players[0].id,
            rounds: room.rounds, seconds: room.seconds, round: room.round, serverNow: Date.now(), deadline: room.deadline,
            drawer: inGame(room) && room.drawer ? room.drawer.id : null, drawerName: inGame(room) && room.drawer ? room.drawer.name : '',
            choices: room.status === 'choose' && p === room.drawer ? room.choices : null,
            word: drawing ? (reveal || knows(room, p) ? room.word : null) : null,
            mask: room.status === 'draw' ? mask(room) : null,
            reason: reveal ? room.reason : '',
            players: room.players.map(x => ({ id: x.id, name: x.name, score: x.score, guessed: !!x.guessed, gain: reveal ? x.gain : 0, connected: !x.disconnectedAt })),
        };
    }
    function broadcast(room) { for (const p of room.players) if (p.socketId) io.to(p.socketId).emit('ciz:state', stateFor(room, p)); }
    function say(room, msg, ok = () => true) { for (const p of room.players) if (p.socketId && ok(p)) io.to(p.socketId).emit('ciz:chat', msg); }
    function sendCanvas(room, p) { if (p.socketId) io.to(p.socketId).emit('ciz:canvas', { ops: room.ops }); }

    function pickWords(room) {
        return ['kolay', 'orta', 'zor'].map(z => {
            let pool = WORDS[z].filter(w => !room.used.has(w));
            if (!pool.length) { WORDS[z].forEach(w => room.used.delete(w)); pool = WORDS[z]; }
            return pool[rand(pool.length)];
        });
    }
    function nextTurn(room) {
        clear(room);
        room.ops = []; room.points = 0;
        if (online(room).length < 2) return gameOver(room, 'Oyunda tek kişi kaldı.');
        let d = null;
        while (!d) {
            while (room.queue.length && !d) { const c = room.queue.shift(); if (room.players.includes(c) && !c.disconnectedAt) d = c; }
            if (d) break;
            if (room.round >= room.rounds) return gameOver(room);
            room.round++; room.queue = [...room.players];
        }
        room.drawer = d; room.word = ''; room.hints = new Set();
        room.players.forEach(p => { p.guessed = false; p.gain = 0; });
        room.choices = pickWords(room); room.status = 'choose';
        room.deadline = Date.now() + CHOOSE_MS;
        after(room, () => startDraw(room, room.choices[rand(3)]), CHOOSE_MS);
        room.players.forEach(p => sendCanvas(room, p));
        broadcast(room);
    }
    function startDraw(room, word) {
        clear(room);
        room.word = word; room.used.add(word); room.status = 'draw';
        const ms = room.seconds * 1000 * DRAW_SCALE;
        room.drawMs = ms; room.deadline = Date.now() + ms;
        after(room, () => endDraw(room, 'Süre doldu!'), ms);
        // ipucu: uzunluğa göre 1-3 harf, sürenin ikinci yarısında
        const idx = [...word].map((c, i) => i).filter(i => /[\p{L}\p{N}]/u.test([...word][i]));
        const n = idx.length <= 3 ? 1 : idx.length <= 7 ? 2 : 3;
        for (let k = 0; k < n; k++) {
            room.hintTimers.push(setTimeout(() => {
                const left = idx.filter(i => !room.hints.has(i));
                if (room.status !== 'draw' || left.length <= 1) return;
                room.hints.add(left[rand(left.length)]); broadcast(room);
            }, ms * (0.5 + 0.4 * k / n)));
        }
        broadcast(room);
    }
    function endDraw(room, reason) {
        if (room.status !== 'draw') return;
        clear(room);
        const guessers = room.players.filter(p => p !== room.drawer);
        const right = guessers.filter(p => p.guessed);
        if (room.players.includes(room.drawer) && guessers.length) {   // çizen: bilenlerin puan ortalaması, bilen oranıyla
            room.drawer.gain = Math.round(right.reduce((s, p) => s + p.gain, 0) / guessers.length);
        }
        room.players.forEach(p => { p.score += p.gain; });
        room.status = 'reveal'; room.reason = reason; room.deadline = Date.now() + REVEAL_MS;
        after(room, () => nextTurn(room), REVEAL_MS);
        broadcast(room);
    }
    function maybeEnd(room) {
        if (room.status !== 'draw') return;
        const waiting = online(room).filter(p => p !== room.drawer);
        if (waiting.length && waiting.every(p => p.guessed)) endDraw(room, 'Herkes bildi!');
    }
    function gameOver(room, note = '') {
        clear(room); room.status = 'over'; room.drawer = null; room.word = '';
        if (note) say(room, { kind: 'info', text: note });
        broadcast(room);
    }
    function newGame(room) {
        room.round = 1; room.queue = [...room.players];
        room.players.forEach(p => { p.score = 0; p.gain = 0; p.guessed = false; });
        nextTurn(room);
    }
    function remove(room, p) {
        const i = room.players.indexOf(p); if (i < 0) return;
        room.players.splice(i, 1);
        if (!room.players.length) { clear(room); delete rooms[room.code]; return; }
        say(room, { kind: 'info', text: `${p.name} odadan çıktı.` });
        if (inGame(room) && room.players.length < 2) return gameOver(room, 'Oyunda tek kişi kaldı.');
        if (p === room.drawer) {
            if (room.status === 'draw') return endDraw(room, `${p.name} odadan çıktı.`);
            if (room.status === 'choose') return nextTurn(room);
        }
        maybeEnd(room); broadcast(room);
    }

    // ---- çizim komutları: gelen veri doğrulanır ----
    const int = (v, max) => (Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : null);
    const color = c => (/^#[0-9a-f]{6}$/i.test(c) ? c : null);
    function cleanPoints(p) {
        if (!Array.isArray(p) || p.length < 2 || p.length > 400 || p.length % 2) return null;
        const out = p.map((v, i) => int(v, i % 2 ? H : W));
        return out.includes(null) ? null : out;
    }
    function applyOp(room, op) {
        if (!op || typeof op !== 'object') return null;
        const last = room.ops[room.ops.length - 1];
        if (op.t === 'b') {                                  // yeni çizgi
            const c = color(op.c), w = int(op.w, 60), p = cleanPoints(op.p);
            if (!c || !w || !p || room.ops.length >= MAX_OPS || room.points > MAX_POINTS) return null;
            room.ops.push({ t: 'l', c, w, p: [...p] }); room.points += p.length / 2; return { t: 'b', c, w, p };
        }
        if (op.t === 'p') {                                  // çizgiye ekle
            const p = cleanPoints(op.p);
            if (!p || !last || last.t !== 'l' || room.points > MAX_POINTS) return null;
            last.p.push(...p); room.points += p.length / 2; return { t: 'p', p };
        }
        if (op.t === 'f') {                                  // boya dök
            const c = color(op.c), x = int(op.x, W - 1), y = int(op.y, H - 1);
            if (!c || x === null || y === null || room.ops.length >= MAX_OPS) return null;
            const o = { t: 'f', c, x, y }; room.ops.push(o); return o;
        }
        if (op.t === 'u') { const o = room.ops.pop(); if (!o) return null; if (o.t === 'l') room.points -= o.p.length / 2; return { t: 'u' }; }
        if (op.t === 'x') { room.ops = []; room.points = 0; return { t: 'x' }; }
        return null;
    }

    io.on('connection', socket => {
        let seat = null;                                     // { room, p }
        const here = () => (seat && rooms[seat.room.code] === seat.room && seat.p.socketId === socket.id ? seat : null);
        const on = (ev, fn) => socket.on(ev, arg => fn(arg && typeof arg === 'object' ? arg : {}));
        const error = m => socket.emit('ciz:error', m);
        const cleanName = n => String(n || '').trim().slice(0, 12) || 'Oyuncu';
        const mkPlayer = (name, clientId) => ({ id: Math.random().toString(36).slice(2, 10), socketId: socket.id, clientId: String(clientId || ''), name, score: 0, gain: 0, guessed: false, disconnectedAt: null, hits: [] });
        function sit(room, p) { seat = { room, p }; p.socketId = socket.id; p.disconnectedAt = null; }
        function leaveCurrent() { const s = here(); seat = null; if (s) remove(s.room, s.p); }

        on('ciz:create', ({ name, clientId }) => {
            leaveCurrent();
            const code = newCode(), p = mkPlayer(cleanName(name), clientId);
            const room = rooms[code] = { code, status: 'lobby', players: [p], rounds: 3, seconds: 80, round: 0, queue: [], drawer: null, word: '', choices: [], hints: new Set(), used: new Set(), ops: [], points: 0, deadline: 0, timer: null, hintTimers: [], reason: '' };
            sit(room, p); broadcast(room);
        });
        on('ciz:join', ({ code, name, clientId }) => {
            const room = rooms[String(code || '').trim()];
            if (!room) return error('Oda bulunamadı.');
            const back = clientId && room.players.find(p => p.clientId === clientId);
            if (back) { sit(room, back); sendCanvas(room, back); return broadcast(room); }
            if (room.players.length >= MAX_PLAYERS) return error('Oda dolu (en fazla 10 kişi).');
            leaveCurrent();
            let nm = cleanName(name);
            for (let k = 2; room.players.some(p => fold(p.name) === fold(nm)); k++) nm = cleanName(name).slice(0, 9) + ' ' + k;
            const p = mkPlayer(nm, clientId);
            room.players.push(p); if (inGame(room)) room.queue.push(p);
            sit(room, p); sendCanvas(room, p);
            say(room, { kind: 'info', text: `${nm} odaya katıldı.` }, x => x !== p);
            broadcast(room);
        });
        on('ciz:rejoin', ({ code, clientId }) => {
            const room = rooms[String(code || '')], p = room && clientId && room.players.find(x => x.clientId === clientId);
            if (!p) return socket.emit('ciz:closed');
            sit(room, p); sendCanvas(room, p); broadcast(room);
        });
        on('ciz:settings', ({ rounds, seconds }) => {
            const s = here(); if (!s || s.room.players[0] !== s.p || inGame(s.room)) return;
            if (ROUNDS.includes(rounds)) s.room.rounds = rounds;
            if (SECONDS.includes(seconds)) s.room.seconds = seconds;
            broadcast(s.room);
        });
        on('ciz:start', () => {
            const s = here(); if (!s || s.room.players[0] !== s.p || inGame(s.room)) return;
            if (online(s.room).length < 2) return error('Başlamak için en az 2 oyuncu gerekli.');
            newGame(s.room);
        });
        on('ciz:choose', ({ i }) => {
            const s = here(); if (!s || s.room.status !== 'choose' || s.room.drawer !== s.p || ![0, 1, 2].includes(i)) return;
            startDraw(s.room, s.room.choices[i]);
        });
        on('ciz:op', op => {
            const s = here(); if (!s || s.room.status !== 'draw' || s.room.drawer !== s.p) return;
            const o = applyOp(s.room, op); if (!o) return;
            for (const p of s.room.players) if (p !== s.p && p.socketId) io.to(p.socketId).emit('ciz:op', o);
        });
        on('ciz:guess', ({ text }) => {
            const s = here(); if (!s) return;
            const { room, p } = s, t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
            if (!t) return;
            const now = Date.now(); p.hits = p.hits.filter(x => now - x < 4000);
            if (p.hits.length >= 8) return error('Biraz yavaş :)');
            p.hits.push(now);
            if (room.status === 'draw') {
                const g = fold(t), w = fold(room.word);
                if (knows(room, p)) return say(room, { kind: 'gizli', name: p.name, text: t }, x => knows(room, x));   // bilenler kendi arasında konuşur
                if (g === w) {
                    p.guessed = true;
                    const first = !room.players.some(x => x !== p && x.guessed);
                    p.gain = 100 + Math.round(200 * Math.max(0, room.deadline - now) / room.drawMs) + (first ? 50 : 0);
                    say(room, { kind: 'dogru', text: `${p.name} bildi!` });
                    broadcast(room); return maybeEnd(room);
                }
                if (w.length >= 4 && g.includes(w)) { socket.emit('ciz:chat', { kind: 'yakin', text: 'Sadece kelimeyi yaz!' }); return; }   // cevap sohbette görünmesin
                if (isClose(g, w)) { socket.emit('ciz:chat', { kind: 'yakin', text: `"${t}" çok yakın!` }); return; }
            }
            say(room, { kind: 'mesaj', name: p.name, text: t });
        });
        on('ciz:leave', leaveCurrent);
        socket.on('disconnect', () => {
            const s = here(); if (!s) return;
            const { room, p } = s;
            p.disconnectedAt = Date.now(); p.socketId = null; seat = null;
            maybeEnd(room); broadcast(room);
            setTimeout(() => { if (rooms[room.code] === room && p.disconnectedAt && Date.now() - p.disconnectedAt >= GRACE_MS) remove(room, p); }, GRACE_MS + 100);
        });
    });
    return { rooms, WORDS };
};
module.exports.fold = fold;
module.exports.isClose = isClose;
module.exports.loadWords = loadWords;
