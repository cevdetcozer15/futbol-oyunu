const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');
// Hem klasörlü (lib/, public/) hem düz (her şey kökte) yapıda çalışır
const { loadData } = require(fs.existsSync(path.join(__dirname, 'lib', 'game-data.js')) ? './lib/game-data' : './game-data');
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public', 'index.html')) ? path.join(__dirname, 'public') : __dirname;

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(PUBLIC_DIR));

// ---------- veri ----------
const DATA = loadData();
console.log('Veri yüklendi:', DATA.stats());
if (DATA.errors.length) console.warn('Veri uyarıları:\n' + DATA.errors.join('\n'));

// XOX oyunu (3x3 tablo) kendi socket olaylarıyla aynı sunucuda çalışır
require('./xox')(io, DATA);
const QUIZ = require('./quiz')(app, io, __dirname);
require('./editor')(app, QUIZ.DATA, __dirname);
require('./secim')(app, __dirname);
require('./cizim')(io, __dirname);

// ---------- ayarlar ----------
const WIN_SCORE = 5;
const MULTI_ROUND_MS = 33000;     // 3 sn geri sayım + 30 sn süre
const NEXT_ROUND_MS = 4000;
const SP_NEXT_ROUND_MS = 1500;
const RECONNECT_GRACE_MS = 60000; // bağlantı koparsa odayı bu kadar bekle

// ---------- liderlik tablosu ----------
const LEADERBOARD_FILE = path.join(__dirname, 'leaderboard.json');
let topScores = [];
try { if (fs.existsSync(LEADERBOARD_FILE)) topScores = JSON.parse(fs.readFileSync(LEADERBOARD_FILE, 'utf8')); } catch (e) { topScores = []; }

function updateLeaderboard(name, score) {
    if (score <= 0) return;
    topScores.push({ name: String(name).slice(0, 12), score });
    topScores.sort((a, b) => b.score - a.score);
    topScores = topScores.slice(0, 5);
    try { fs.writeFileSync(LEADERBOARD_FILE, JSON.stringify(topScores)); } catch (e) { /* Render diski geçici olabilir */ }
    io.emit('updateLeaderboard', topScores);
}

// ---------- odalar ----------
const rooms = {};
function generateRoomCode() {
    let code;
    do { code = Math.floor(1000 + Math.random() * 9000).toString(); } while (rooms[code]);
    return code;
}
function newRoom({ isSinglePlayer, playStyle, gameMode, difficulty }) {
    return {
        isSinglePlayer, playStyle: playStyle === 'custom' ? 'custom' : 'random',
        gameMode: ['teams', 'superlig', 'country'].includes(gameMode) ? gameMode : 'teams',
        difficulty: ['easy', 'medium', 'hard', 'very_hard'].includes(difficulty) ? difficulty : 'hard',
        players: [], round: null, roundActive: false, passVotes: new Set(),
        recent: [], isGameOver: false, scoreSubmitted: false,
        customTeamA: '', customTeamB: '', teamAReady: false, teamBReady: false,
        timers: new Set(),
    };
}
function later(room, fn, ms) {
    const t = setTimeout(() => { room.timers.delete(t); fn(); }, ms);
    room.timers.add(t);
    return t;
}
function clearTimers(room) { for (const t of room.timers) clearTimeout(t); room.timers.clear(); }
const scores = room => room.players.map(p => p.score);
const playerIndexBySocket = (room, socketId) => room.players.findIndex(p => p.socketId === socketId);

function nextTurn(code) {
    const room = rooms[code];
    if (!room || room.isGameOver) return;
    if (room.playStyle === 'custom') triggerTeamSelection(code);
    else startRound(code, DATA.randomRound(room.gameMode, room.difficulty, new Set(room.recent)));
}

function triggerTeamSelection(code) {
    const room = rooms[code];
    room.customTeamA = ''; room.customTeamB = ''; room.teamAReady = false; room.teamBReady = false;
    room.players.forEach((p, index) => io.to(p.socketId).emit('requestTeamSelection', {
        isSinglePlayer: room.isSinglePlayer, playerIndex: index, gameMode: room.gameMode,
    }));
}

function startRound(code, round) {
    const room = rooms[code];
    if (!room || room.isGameOver) return;
    clearTimers(room);
    room.round = round;
    room.roundActive = true;
    room.passVotes = new Set();
    room.recent.push(round.key); if (room.recent.length > 40) room.recent.shift();

    io.to(code).emit('newRound', { teamA: round.teamA, teamB: round.teamB, mode: round.mode, answerCount: round.answers.length });

    if (!room.isSinglePlayer) {
        later(room, () => {
            if (!room.roundActive) return;
            room.roundActive = false;
            io.to(code).emit('timeUp', { answers: DATA.answerNames(round.answers) });
            later(room, () => nextTurn(code), NEXT_ROUND_MS);
        }, MULTI_ROUND_MS);
    }
}

function finishSinglePlayer(room) {
    if (room.scoreSubmitted) return;
    room.scoreSubmitted = true;
    updateLeaderboard(room.players[0].name, room.players[0].score);
}

function removeRoom(code) {
    const room = rooms[code];
    if (!room) return;
    clearTimers(room);
    delete rooms[code];
}

// ---------- socket ----------
io.on('connection', (socket) => {
    socket.emit('updateLeaderboard', topScores);

    // Telefon uykudan dönünce socket id değişir: oyuncuyu clientId ile tekrar eşleştir
    socket.on('rejoinRoom', ({ roomCode, clientId } = {}) => {
        const room = rooms[roomCode];
        if (!room) { socket.emit('roomClosed', 'Oda artık yok. Yeni oyun başlatın.'); return; }
        const p = room.players.find(pl => pl.clientId && pl.clientId === clientId);
        if (!p) return;
        p.socketId = socket.id;
        p.disconnectedAt = null;
        socket.join(roomCode);
        socket.emit('scoreSync', { scores: scores(room) });
    });

    socket.on('createSinglePlayer', ({ playerName, gameMode, playStyle, difficulty, clientId } = {}) => {
        const code = generateRoomCode();
        const room = rooms[code] = newRoom({ isSinglePlayer: true, playStyle, gameMode, difficulty });
        room.players.push({ socketId: socket.id, clientId, name: String(playerName || 'Oyuncu').slice(0, 12), score: 0 });
        socket.join(code);
        socket.emit('gameReadySP', { p1: room.players[0].name, roomCode: code });
        nextTurn(code);
    });

    socket.on('createRoom', ({ playerName, gameMode, playStyle, difficulty, clientId } = {}) => {
        const code = generateRoomCode();
        const room = rooms[code] = newRoom({ isSinglePlayer: false, playStyle, gameMode, difficulty });
        room.players.push({ socketId: socket.id, clientId, name: String(playerName || 'Oyuncu 1').slice(0, 12), score: 0 });
        socket.join(code);
        socket.emit('roomCreated', code);
    });

    socket.on('joinRoom', ({ roomCode, playerName, clientId } = {}) => {
        const room = rooms[roomCode];
        if (!room || room.isSinglePlayer || room.players.length !== 1) { socket.emit('errorMsg', 'Oda bulunamadı veya dolu.'); return; }
        room.players.push({ socketId: socket.id, clientId, name: String(playerName || 'Oyuncu 2').slice(0, 12), score: 0 });
        socket.join(roomCode);
        socket.emit('joinedRoom', roomCode);
        io.to(roomCode).emit('gameReady', { p1: room.players[0].name, p2: room.players[1].name });
        nextTurn(roomCode);
    });

    socket.on('submitCustomTeam', ({ roomCode, teamA, teamB } = {}) => {
        const room = rooms[roomCode];
        if (!room || room.isGameOver || room.playStyle !== 'custom') return;
        const idx = playerIndexBySocket(room, socket.id);
        if (idx < 0) return;
        if (room.isSinglePlayer) { room.customTeamA = String(teamA || ''); room.customTeamB = ''; room.teamAReady = room.teamBReady = true; }
        else if (idx === 0) { room.customTeamA = String(teamA || ''); room.teamAReady = true; }
        else { room.customTeamB = String(teamB || ''); room.teamBReady = true; }
        io.to(roomCode).emit('teamLockedMsg', idx);
        if (!(room.teamAReady && room.teamBReady)) return;

        const fail = (msg) => { room.teamAReady = room.teamBReady = false; io.to(roomCode).emit('invalidCustomTeams', msg); };
        if (!room.customTeamA.trim()) return fail('Takım alanı boş olamaz!');
        if (!room.isSinglePlayer && !room.customTeamB.trim()) return fail('Her iki oyuncu da kendi alanını doldurmalı!');

        const round = DATA.customRound(room.gameMode, room.customTeamA, room.isSinglePlayer ? '' : room.customTeamB);
        if (round.error) return fail(round.error);
        startRound(roomCode, round);
    });

    socket.on('submitAnswer', ({ roomCode, answer } = {}) => {
        const room = rooms[roomCode];
        if (!room || !room.roundActive || !room.round) return;
        const idx = playerIndexBySocket(room, socket.id);
        if (idx < 0) return;

        const matched = DATA.matchAnswer(room.round.answers, answer);
        if (!matched) { socket.emit('wrongAnswer'); return; }

        room.roundActive = false;
        clearTimers(room);
        room.players[idx].score++;
        const others = room.round.answers.filter(id => id !== matched.id);
        const payload = { winnerName: room.isSinglePlayer ? 'DOĞRU!' : room.players[idx].name, correctPlayer: matched.name, otherAnswers: DATA.answerNames(others, 4), scores: scores(room) };

        if (room.isSinglePlayer) {
            io.to(roomCode).emit('roundWon', payload);
            later(room, () => nextTurn(roomCode), SP_NEXT_ROUND_MS);
        } else if (room.players[idx].score >= WIN_SCORE) {
            room.isGameOver = true;
            io.to(roomCode).emit('gameOver', payload);
        } else {
            io.to(roomCode).emit('roundWon', payload);
            later(room, () => nextTurn(roomCode), NEXT_ROUND_MS);
        }
    });

    socket.on('passVote', (roomCode) => {
        const room = rooms[roomCode];
        if (!room || !room.roundActive) return;
        const idx = playerIndexBySocket(room, socket.id);
        if (idx < 0) return;
        room.passVotes.add(idx); // aynı oyuncu iki kez oy veremez
        if (room.isSinglePlayer || room.passVotes.size >= room.players.length) {
            room.roundActive = false;
            clearTimers(room);
            io.to(roomCode).emit('roundPassed', { answers: DATA.answerNames(room.round.answers) });
            later(room, () => nextTurn(roomCode), room.isSinglePlayer ? 2500 : NEXT_ROUND_MS);
        } else {
            socket.to(roomCode).emit('opponentWantsPass');
        }
    });

    socket.on('spTimeUp', (roomCode) => {
        const room = rooms[roomCode];
        if (!room || !room.isSinglePlayer || room.isGameOver) return;
        room.roundActive = false;
        room.isGameOver = true;
        clearTimers(room);
        finishSinglePlayer(room);
        io.to(roomCode).emit('gameOver', { winnerName: 'SÜRE BİTTİ!', correctPlayer: '', scores: scores(room), lastAnswers: room.round ? DATA.answerNames(room.round.answers) : [] });
    });

    socket.on('playAgain', (roomCode) => {
        const room = rooms[roomCode];
        if (!room || playerIndexBySocket(room, socket.id) < 0) return;
        if (room.isSinglePlayer) finishSinglePlayer(room); // süre bitmeden yeni oyuna basıldıysa
        clearTimers(room);
        room.isGameOver = false; room.scoreSubmitted = false; room.roundActive = false;
        room.players.forEach(p => { p.score = 0; });
        io.to(roomCode).emit('playAgainReady');
        nextTurn(roomCode);
    });

    socket.on('leaveRoom', (roomCode) => {
        const room = rooms[roomCode];
        if (!room) return;
        if (room.isSinglePlayer) { finishSinglePlayer(room); removeRoom(roomCode); return; }
        socket.to(roomCode).emit('opponentLeft');
        removeRoom(roomCode);
    });

    socket.on('disconnect', () => {
        for (const [code, room] of Object.entries(rooms)) {
            const p = room.players.find(pl => pl.socketId === socket.id);
            if (!p) continue;
            p.disconnectedAt = Date.now();
            // Kısa kopmalarda (telefon kilidi vb.) odayı silme, geri dönmesini bekle
            setTimeout(() => {
                if (!rooms[code] || !p.disconnectedAt || Date.now() - p.disconnectedAt < RECONNECT_GRACE_MS) return;
                if (room.isSinglePlayer) finishSinglePlayer(room);
                else io.to(code).emit('opponentLeft');
                removeRoom(code);
            }, RECONNECT_GRACE_MS + 500);
        }
    });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log('Hakem (Sunucu) sahaya çıktı! Port:', port));

// Render ücretsiz planda uyumasın diye kendine ping at
const SELF_URL = process.env.RENDER_EXTERNAL_URL || 'https://futbol-oyunu.onrender.com';
if (process.env.RENDER || process.env.KEEP_ALIVE) {
    const https = require('https');
    setInterval(() => { https.get(SELF_URL, () => {}).on('error', (err) => console.log('Ping hatası:', err.message)); }, 5 * 60 * 1000);
}

module.exports = { server, io, rooms, DATA };
