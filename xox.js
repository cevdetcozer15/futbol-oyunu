// =====================================================================
//  XOX — 3x3 futbol tablosu (iki oyuncu: online ya da aynı telefonda)
//  Satırlarda 3 takım, sütunlarda 3 takım (ya da 3 ülke).
//  Kesişimdeki kareyi almak için iki tarafta da oynamış bir futbolcu yazılır.
//  Yatay, dikey ya da çapraz 3 kare alan kazanır.
// =====================================================================

const TURN_MS = 30000;           // hamle süresi
const RECONNECT_GRACE_MS = 60000;
const MIN_ANSWERS = 2;           // her karede en az kaç doğru cevap olsun
const LINES = [
    [[0, 0], [0, 1], [0, 2]], [[1, 0], [1, 1], [1, 2]], [[2, 0], [2, 1], [2, 2]],
    [[0, 0], [1, 0], [2, 0]], [[0, 1], [1, 1], [2, 1]], [[0, 2], [1, 2], [2, 2]],
    [[0, 0], [1, 1], [2, 2]], [[0, 2], [1, 1], [2, 0]],
];

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function sample(arr, n, exclude = new Set()) {
    const pool = arr.filter(x => !exclude.has(x));
    const out = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    return out;
}

// ---------- tablo üretimi ----------
function makeGridFactory(DATA) {
    const teams = [...DATA.teams.values()];
    const tier1 = teams.filter(t => t.tier === 1).map(t => t.id);
    const tier2 = teams.filter(t => t.tier === 2).map(t => t.id);

    // Ülke modu için: büyük takımlarda en çok oyuncusu olan uyruklar
    const natCount = new Map();
    for (const tid of [...tier1, ...tier2]) for (const pid of DATA.teamPlayers.get(tid)) {
        const n = DATA.players.get(pid).nationality;
        natCount.set(n, (natCount.get(n) || 0) + 1);
    }
    const topNats = [...natCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([n]) => n);

    // Takımların çoğu elit olsun, arada bir büyük takım karışsın
    const pickTeams = (n, exclude) => {
        const out = [];
        const ex = new Set(exclude);
        while (out.length < n) {
            const pool = (Math.random() < 0.7 ? tier1 : tier2).filter(id => !ex.has(id));
            if (!pool.length) break;
            const id = pick(pool); out.push(id); ex.add(id);
        }
        return out;
    };

    return function makeGrid(mode) {
        for (let minAns = MIN_ANSWERS; minAns >= 1; minAns--) {
            for (let attempt = 0; attempt < 4000; attempt++) {
                const rows = pickTeams(3, []);
                let cols, answersOf;
                if (mode === 'country') {
                    const rowCountries = new Set(rows.map(id => DATA.teams.get(id).country));
                    cols = sample(topNats, 3, rowCountries);
                    answersOf = (r, c) => DATA.teamCountryPlayers(r, c);
                } else {
                    cols = pickTeams(3, rows);
                    answersOf = (r, c) => DATA.commonPlayers(r, c);
                }
                if (cols.length < 3) continue;
                const cells = rows.map(r => cols.map(c => answersOf(r, c)));
                if (cells.every(row => row.every(a => a.length >= minAns))) {
                    return {
                        rows: rows.map(id => DATA.teamView(id)),
                        cols: cols.map(id => (mode === 'country' ? DATA.countryView(id) : DATA.teamView(id))),
                        cells: cells.map(row => row.map(answers => ({ answers, owner: null, player: null }))),
                    };
                }
            }
        }
        throw new Error('Uygun XOX tablosu üretilemedi');
    };
}

// ---------- oyun ----------
module.exports = function attachXox(io, DATA) {
    const makeGrid = makeGridFactory(DATA);
    const rooms = {};
    const ioRoom = code => 'xox-' + code;

    function newCode() {
        let c;
        do { c = Math.floor(1000 + Math.random() * 9000).toString(); } while (rooms[c]);
        return c;
    }

    function stateFor(room, idx) {
        const over = room.status === 'over';
        return {
            code: room.code, mode: room.mode, status: room.status, local: !!room.local,
            you: room.local ? room.turn : idx, // aynı telefonda: ekranı kullanan, sırası gelen oyuncudur
            players: room.players.map(p => ({ name: p.name, connected: !p.disconnectedAt })),
            wins: room.wins, draws: room.draws, turn: room.turn,
            turnEndsAt: room.turnEndsAt, serverNow: Date.now(),
            rows: room.grid ? room.grid.rows : [], cols: room.grid ? room.grid.cols : [],
            cells: room.grid ? room.grid.cells.map(row => row.map(c => ({
                owner: c.owner, player: c.player, count: c.answers.length,
                reveal: over && c.owner === null ? DATA.answerNames(c.answers, 3) : null,
            }))) : [],
            winner: room.winner, winLine: room.winLine, message: room.message,
            endOffer: room.endOffer === undefined ? null : room.endOffer,
        };
    }
    function broadcast(room) {
        if (room.local) { io.to(room.players[0].socketId).emit('xox:state', stateFor(room, room.turn)); return; }
        room.players.forEach((p, i) => io.to(p.socketId).emit('xox:state', stateFor(room, i)));
    }

    function clearTurnTimer(room) { if (room.turnTimer) clearTimeout(room.turnTimer); room.turnTimer = null; }
    function startTurn(room, idx, message) {
        clearTurnTimer(room);
        room.turn = idx;
        room.turnEndsAt = Date.now() + TURN_MS;
        room.message = message || '';
        room.turnTimer = setTimeout(() => {
            if (room.status !== 'playing') return;
            passTurn(room, `${room.players[room.turn].name} süreyi doldurdu, sıra geçti.`);
        }, TURN_MS);
        broadcast(room);
    }
    // Pas sınırı yok: oyun ancak biri kazanınca, tablo dolunca ya da iki oyuncu anlaşınca biter
    function passTurn(room, message) {
        startTurn(room, 1 - room.turn, message);
    }

    function startGame(room) {
        room.grid = makeGrid(room.mode);
        room.used = new Set();
        room.status = 'playing';
        room.winner = null; room.winLine = null; room.endOffer = null;
        room.starter = room.starter === undefined ? 0 : 1 - room.starter; // her yeni oyunda başlayan değişir
        startTurn(room, room.starter, `Oyun başladı! İlk hamle ${room.players[room.starter].name} (${room.starter === 0 ? 'yeşil' : 'kırmızı'}).`);
    }

    function finish(room, winner, line, message) {
        clearTurnTimer(room);
        room.status = 'over';
        room.endOffer = null;
        room.winner = winner; room.winLine = line;
        if (winner === 0 || winner === 1) room.wins[winner]++;
        else room.draws++;
        room.turnEndsAt = null;
        room.message = message;
        broadcast(room);
    }

    function checkWin(cells, owner) {
        return LINES.find(line => line.every(([r, c]) => cells[r][c].owner === owner)) || null;
    }

    function removeRoom(code) {
        const room = rooms[code];
        if (!room) return;
        clearTurnTimer(room);
        delete rooms[code];
    }

    io.on('connection', (socket) => {
        const findRoom = code => rooms[code];
        // Aynı telefon modunda iki koltuk da bu cihazdadır; hamleyi sırası gelen oyuncu yapar
        const myIndex = room => {
            if (room.local) return room.players[0].socketId === socket.id ? room.turn : -1;
            return room.players.findIndex(p => p.socketId === socket.id);
        };

        socket.on('xox:create', ({ name, mode, clientId } = {}) => {
            const code = newCode();
            rooms[code] = {
                code, mode: mode === 'country' ? 'country' : 'teams', status: 'waiting',
                players: [{ socketId: socket.id, clientId, name: String(name || 'Oyuncu 1').slice(0, 12) }],
                wins: [0, 0], draws: 0, grid: null, turn: 0, message: '',
            };
            socket.join(ioRoom(code));
            socket.emit('xox:created', { code, mode: rooms[code].mode });
        });

        // Tek telefonda iki kişi: oda kodu yok, oyun hemen başlar
        socket.on('xox:createLocal', ({ names, mode, clientId } = {}) => {
            const code = 'L' + newCode();
            const nm = (i) => String((names && names[i]) || `Oyuncu ${i + 1}`).trim().slice(0, 12) || `Oyuncu ${i + 1}`;
            rooms[code] = {
                code, local: true, mode: mode === 'country' ? 'country' : 'teams', status: 'waiting',
                players: [0, 1].map(i => ({ socketId: socket.id, clientId, name: nm(i) })),
                wins: [0, 0], draws: 0, grid: null, turn: 0, message: '',
            };
            socket.join(ioRoom(code));
            startGame(rooms[code]);
        });

        socket.on('xox:join', ({ code, name, clientId } = {}) => {
            const room = findRoom(String(code || '').trim());
            if (!room || room.local || room.players.length !== 1) { socket.emit('xox:error', 'Oda bulunamadı veya dolu.'); return; }
            room.players.push({ socketId: socket.id, clientId, name: String(name || 'Oyuncu 2').slice(0, 12) });
            socket.join(ioRoom(room.code));
            startGame(room);
        });

        socket.on('xox:rejoin', ({ code, clientId } = {}) => {
            const room = findRoom(code);
            if (!room) { socket.emit('xox:closed', 'Oda artık yok.'); return; }
            const idx = room.players.findIndex(p => p.clientId && p.clientId === clientId);
            if (idx < 0) return;
            const seats = room.local ? room.players : [room.players[idx]];
            seats.forEach(p => { p.socketId = socket.id; p.disconnectedAt = null; });
            socket.join(ioRoom(code));
            if (room.status === 'waiting') socket.emit('xox:created', { code, mode: room.mode });
            else broadcast(room);
        });

        socket.on('xox:guess', ({ code, row, col, answer } = {}) => {
            const room = findRoom(code);
            if (!room || room.status !== 'playing') return;
            const idx = myIndex(room);
            if (idx !== room.turn) { socket.emit('xox:toast', 'Sıra sende değil.'); return; }
            const cell = room.grid.cells[row] && room.grid.cells[row][col];
            if (!cell) return;
            if (cell.owner !== null) { socket.emit('xox:toast', 'Bu kare zaten alınmış.'); return; }
            const text = String(answer || '').trim();
            if (text.length < 3) { socket.emit('xox:toast', 'En az 3 harf yaz.'); return; }

            const name = room.players[idx].name;
            const where = `${room.grid.rows[row].name} × ${room.grid.cols[col].name}`;
            const free = cell.answers.filter(id => !room.used.has(id));
            const matched = DATA.matchAnswer(free, text);
            if (!matched) {
                const usedMatch = DATA.matchAnswer(cell.answers.filter(id => room.used.has(id)), text);
                const why = usedMatch ? `${usedMatch.name} bu oyunda zaten kullanıldı` : `"${text}" yanlış`;
                // Yanlış cevapta sıra geçmez, süre de sıfırlanmaz: oyuncu süre bitene kadar denemeye devam eder
                socket.emit('xox:wrong');
                socket.emit('xox:toast', `${why.charAt(0).toUpperCase() + why.slice(1)}, tekrar dene.`);
                room.message = `${name}: ${where} için ${why}.`;
                broadcast(room);
                return;
            }
            cell.owner = idx; cell.player = matched.name;
            room.used.add(matched.id);
            const line = checkWin(room.grid.cells, idx);
            if (line) return finish(room, idx, line, `🏆 ${name} kazandı! (${matched.name})`);
            if (room.grid.cells.every(r => r.every(c => c.owner !== null))) return finish(room, null, null, 'Tablo doldu, berabere!');
            startTurn(room, 1 - idx, `${name} ${where} karesini aldı: ${matched.name}`);
        });

        socket.on('xox:pass', ({ code } = {}) => {
            const room = findRoom(code);
            if (!room || room.status !== 'playing' || myIndex(room) !== room.turn) return;
            passTurn(room, `${room.players[room.turn].name} pas geçti.`);
        });

        // Oyunu bitirme: bir oyuncu teklif eder, diğeri kabul ederse berabere biter
        socket.on('xox:offerEnd', ({ code } = {}) => {
            const room = findRoom(code);
            const idx = room ? myIndex(room) : -1;
            if (!room || room.status !== 'playing' || idx < 0) return;
            // Aynı telefonda onay ekranda alındı, doğrudan bitir
            if (room.local) return finish(room, null, null, 'Oyun berabere bitirildi.');
            if (room.endOffer === 1 - idx) return finish(room, null, null, 'Oyuncular anlaştı, oyun berabere bitti.');
            room.endOffer = idx;
            room.message = `${room.players[idx].name} oyunu bitirmeyi teklif etti.`;
            broadcast(room);
        });
        socket.on('xox:respondEnd', ({ code, accept } = {}) => {
            const room = findRoom(code);
            const idx = room ? myIndex(room) : -1;
            if (!room || room.status !== 'playing' || idx < 0 || room.endOffer !== 1 - idx) return;
            if (accept) return finish(room, null, null, 'Oyuncular anlaştı, oyun berabere bitti.');
            room.endOffer = null;
            room.message = `${room.players[idx].name} devam etmek istiyor.`;
            broadcast(room);
        });
        socket.on('xox:cancelEnd', ({ code } = {}) => {
            const room = findRoom(code);
            const idx = room ? myIndex(room) : -1;
            if (!room || room.endOffer !== idx) return;
            room.endOffer = null; room.message = 'Bitirme teklifi geri çekildi.';
            broadcast(room);
        });

        socket.on('xox:newGame', ({ code } = {}) => {
            const room = findRoom(code);
            if (!room || room.players.length < 2 || myIndex(room) < 0 || room.status === 'playing') return;
            startGame(room);
        });

        socket.on('xox:leave', ({ code } = {}) => {
            const room = findRoom(code);
            if (!room || myIndex(room) < 0) return;
            socket.to(ioRoom(code)).emit('xox:closed', 'Rakibin oyundan ayrıldı.');
            removeRoom(code);
        });

        socket.on('disconnect', () => {
            for (const [code, room] of Object.entries(rooms)) {
                const mine = room.players.filter(pl => pl.socketId === socket.id);
                if (!mine.length) continue;
                const p = mine[0];
                mine.forEach(pl => { pl.disconnectedAt = Date.now(); });
                if (room.status !== 'waiting') broadcast(room);
                setTimeout(() => {
                    if (!rooms[code] || rooms[code] !== room || !p.disconnectedAt || Date.now() - p.disconnectedAt < RECONNECT_GRACE_MS) return;
                    io.to(ioRoom(code)).emit('xox:closed', 'Rakibin bağlantısı koptu, oda kapandı.');
                    removeRoom(code);
                }, RECONNECT_GRACE_MS + 500);
            }
        });
    });

    return { rooms, makeGrid };
};

module.exports.makeGridFactory = makeGridFactory;
module.exports.LINES = LINES;
