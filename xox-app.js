// XOX istemcisi
const socket = io();
const $ = id => document.getElementById(id);

let clientId = null;
try { clientId = sessionStorage.getItem('kesisimClientId'); } catch (e) {}
if (!clientId) {
    clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { sessionStorage.setItem('kesisimClientId', clientId); } catch (e) {}
}
try { const n = sessionStorage.getItem('kesisimName'); if (n) $('xox-name').value = n; } catch (e) {}
try { [0, 1].forEach(i => { const n = localStorage.getItem('xoxLocalName' + i); if (n) $('xox-local-name' + i).value = n; }); } catch (e) {}

let roomCode = '';
let state = null;
let selected = null; // [row, col]
let timerInterval = null;
let clockOffset = 0;

const screens = ['xox-lobby', 'xox-waiting', 'xox-game'];
function show(id) { screens.forEach(s => $(s).classList.toggle('active', s === id)); }
function toast(msg) {
    const t = $('xox-toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2200);
}
const playerName = () => {
    const n = $('xox-name').value.trim();
    try { if (n) sessionStorage.setItem('kesisimName', n); } catch (e) {}
    return n;
};

// ---------- lobi ----------
function setTab(local) {
    $('xox-tab-online').classList.toggle('active', !local);
    $('xox-tab-local').classList.toggle('active', local);
    $('xox-online-panel').classList.toggle('active', !local);
    $('xox-local-panel').classList.toggle('active', local);
    $('xox-lobby-msg').textContent = '';
}
$('xox-tab-online').addEventListener('click', () => setTab(false));
$('xox-tab-local').addEventListener('click', () => setTab(true));

// Aynı telefonda iki kişi
function createLocal(mode) {
    const names = [0, 1].map(i => {
        const n = $('xox-local-name' + i).value.trim();
        try { if (n) localStorage.setItem('xoxLocalName' + i, n); } catch (e) {}
        return n || (i === 0 ? 'Yeşil' : 'Kırmızı');
    });
    if (names[0].toLocaleLowerCase('tr') === names[1].toLocaleLowerCase('tr')) {
        $('xox-lobby-msg').textContent = 'İki oyuncuya farklı isim yazın.'; return;
    }
    socket.emit('xox:createLocal', { names, mode, clientId });
}
$('xox-local-teams').addEventListener('click', () => createLocal('teams'));
$('xox-local-country').addEventListener('click', () => createLocal('country'));
[0, 1].forEach(i => $('xox-local-name' + i).addEventListener('keydown', e => {
    if (e.key === 'Enter') (i === 0 ? $('xox-local-name1') : $('xox-local-teams')).focus();
}));

function create(mode) { socket.emit('xox:create', { name: playerName() || 'Oyuncu 1', mode, clientId }); }
$('xox-create-teams').addEventListener('click', () => create('teams'));
$('xox-create-country').addEventListener('click', () => create('country'));
$('xox-join').addEventListener('click', () => {
    const code = $('xox-code').value.trim();
    if (!code) return;
    roomCode = code;
    socket.emit('xox:join', { code, name: playerName() || 'Oyuncu 2', clientId });
});
$('xox-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('xox-join').click(); });

socket.on('xox:created', ({ code, mode }) => {
    roomCode = code;
    $('xox-wait-code').textContent = code;
    $('xox-wait-mode').textContent = mode === 'country' ? 'Mod: Takım × Ülke' : 'Mod: Takım × Takım';
    show('xox-waiting');
});
socket.on('xox:error', msg => { $('xox-lobby-msg').textContent = msg; roomCode = ''; });
socket.on('xox:closed', msg => {
    if (!roomCode) return;
    clearInterval(timerInterval);
    $('xox-message').textContent = msg;
    $('xox-input').classList.add('hidden');
    $('xox-turn').textContent = '';
    $('xox-new').style.display = 'none';
    roomCode = '';
    toast(msg);
});
socket.on('xox:toast', toast);
socket.on('xox:wrong', () => {
    const a = $('xox-answer'); a.style.backgroundColor = '#e74c3c';
    setTimeout(() => { a.style.backgroundColor = ''; }, 400);
});

// bağlantı kopup gelirse odaya geri dön
socket.on('connect', () => { if (roomCode) socket.emit('xox:rejoin', { code: roomCode, clientId }); });
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && roomCode) {
        if (!socket.connected) socket.connect(); else socket.emit('xox:rejoin', { code: roomCode, clientId });
    }
});

function leave() {
    if (roomCode) socket.emit('xox:leave', { code: roomCode });
    setTimeout(() => { window.location.href = '/'; }, 150);
}
$('xox-wait-exit').addEventListener('click', leave);
$('xox-exit').addEventListener('click', leave);
$('xox-new').addEventListener('click', () => socket.emit('xox:newGame', { code: roomCode }));
let localConfirm = false; // aynı telefonda "bitirelim mi?" onayı ekranda
$('xox-end').addEventListener('click', () => {
    if (!state) return;
    if (state.local) { localConfirm = !localConfirm; renderOffer(); return; }
    if (state.endOffer === state.you) socket.emit('xox:cancelEnd', { code: roomCode });
    else socket.emit('xox:offerEnd', { code: roomCode });
});
$('xox-offer-yes').addEventListener('click', () => {
    if (state && state.local) { localConfirm = false; socket.emit('xox:offerEnd', { code: roomCode }); return; }
    socket.emit('xox:respondEnd', { code: roomCode, accept: true });
});
$('xox-offer-no').addEventListener('click', () => {
    if (state && state.local) { localConfirm = false; renderOffer(); return; }
    socket.emit('xox:respondEnd', { code: roomCode, accept: false });
});

function renderOffer() {
    const s = state; if (!s) return;
    const playing = s.status === 'playing';
    const endBtn = $('xox-end');
    endBtn.style.display = playing ? 'inline-block' : 'none';
    if (s.local) {
        if (!playing) localConfirm = false;
        endBtn.textContent = localConfirm ? '↩️ Vazgeç' : '🏳️ Oyunu Bitir';
        $('xox-offer').style.display = playing && localConfirm ? 'flex' : 'none';
        $('xox-offer-text').textContent = 'Oyunu berabere bitirmek istiyor musunuz?';
        $('xox-offer-yes').textContent = '✔ Bitir';
        return;
    }
    endBtn.textContent = s.endOffer === s.you ? '↩️ Teklifi Geri Çek' : '🏳️ Oyunu Bitir';
    const incoming = playing && s.endOffer !== null && s.endOffer !== s.you;
    $('xox-offer').style.display = incoming ? 'flex' : 'none';
    $('xox-offer-yes').textContent = '✔ Kabul Et';
    if (incoming) $('xox-offer-text').textContent = `${s.players[s.endOffer].name} oyunu berabere bitirmek istiyor.`;
}

// ---------- oyun ----------
function headCell(item, isCountry) {
    const div = document.createElement('div');
    div.className = 'xox-head';
    const src = item.logo || (item.flag ? `https://flagcdn.com/w80/${item.flag}.png` : '');
    if (src) {
        const img = document.createElement('img');
        img.src = src; img.alt = ''; if (isCountry) img.className = 'flag';
        img.onerror = () => { img.remove(); div.classList.add('no-img'); };
        div.appendChild(img);
    } else div.classList.add('no-img');
    const span = document.createElement('span');
    span.textContent = item.name;
    div.appendChild(span);
    return div;
}

function renderGrid() {
    const grid = $('xox-grid');
    grid.textContent = '';
    const corner = document.createElement('div');
    corner.className = 'xox-head xox-corner';
    corner.textContent = 'XOX';
    grid.appendChild(corner);
    state.cols.forEach(c => grid.appendChild(headCell(c, state.mode === 'country')));

    const myTurn = state.status === 'playing' && state.turn === state.you;
    const winSet = new Set((state.winLine || []).map(([r, c]) => r + ',' + c));

    state.rows.forEach((rowTeam, r) => {
        grid.appendChild(headCell(rowTeam, false));
        state.cols.forEach((_, c) => {
            const cell = state.cells[r][c];
            const div = document.createElement('div');
            div.className = 'xox-cell';
            if (cell.owner !== null) {
                div.classList.add('own' + cell.owner);
                const mark = document.createElement('div'); mark.className = 'mark'; mark.textContent = cell.owner === 0 ? 'X' : 'O';
                const nm = document.createElement('div'); nm.textContent = cell.player;
                div.append(mark, nm);
                if (winSet.has(r + ',' + c)) div.classList.add('win');
            } else {
                if (cell.reveal) {
                    const rv = document.createElement('div'); rv.className = 'reveal'; rv.textContent = cell.reveal.join(', ');
                    div.appendChild(rv);
                } else {
                    const cnt = document.createElement('span'); cnt.className = 'cnt'; cnt.textContent = cell.count + ' cevap';
                    div.appendChild(cnt);
                }
                if (myTurn) {
                    div.classList.add('open');
                    if (selected && selected[0] === r && selected[1] === c) div.classList.add('selected');
                    div.addEventListener('click', () => selectCell(r, c));
                } else div.classList.add('locked');
            }
            grid.appendChild(div);
        });
    });
}

function selectCell(r, c) {
    selected = [r, c];
    $('xox-selected').textContent = `${state.rows[r].name} × ${state.cols[c].name}`;
    $('xox-answer').disabled = false; $('xox-send').disabled = false;
    $('xox-answer').focus();
    renderGrid();
}

function sendGuess() {
    if (!selected || !state || state.turn !== state.you) return;
    const answer = $('xox-answer').value.trim();
    if (!answer) return;
    socket.emit('xox:guess', { code: roomCode, row: selected[0], col: selected[1], answer });
    $('xox-answer').value = '';
}
$('xox-send').addEventListener('click', sendGuess);
$('xox-answer').addEventListener('keydown', e => { if (e.key === 'Enter') sendGuess(); });
$('xox-pass').addEventListener('click', () => socket.emit('xox:pass', { code: roomCode }));

function runTimer() {
    clearInterval(timerInterval);
    const el = $('xox-timer');
    if (!state.turnEndsAt || state.status !== 'playing') { el.textContent = '–'; el.classList.remove('warn'); return; }
    const tick = () => {
        const left = Math.max(0, Math.ceil((state.turnEndsAt - (Date.now() + clockOffset)) / 1000));
        el.textContent = left;
        el.classList.toggle('warn', left <= 10);
    };
    tick();
    timerInterval = setInterval(tick, 250);
}

socket.on('xox:state', (s) => {
    const prevTurn = state ? state.turn : null;
    const prevStatus = state ? state.status : null;
    state = s;
    roomCode = s.code;
    clockOffset = s.serverNow - Date.now();
    show('xox-game');
    $('xox-code-small').parentElement.innerHTML = s.local ? '📱 Aynı telefon' : 'Oda <span id="xox-code-small"></span>';
    if (!s.local) $('xox-code-small').textContent = s.code;

    [0, 1].forEach(i => {
        const el = $('xox-p' + i), p = s.players[i];
        el.querySelector('.nm').textContent = p ? p.name + (!s.local && i === s.you ? ' (sen)' : '') : '-';
        el.querySelector('.sc').textContent = s.wins[i];
        el.classList.toggle('active', s.status === 'playing' && s.turn === i);
        el.classList.toggle('offline', !!(p && !p.connected));
    });

    const myTurn = s.status === 'playing' && s.turn === s.you;
    if (s.status === 'playing') {
        const color = s.turn === 0 ? '#2ecc71' : '#e74c3c';
        $('xox-turn').textContent = s.local ? `Sıra: ${s.players[s.turn].name} — bir kare seç.`
            : (myTurn ? 'Sıra sende! Bir kare seç.' : `Sıra ${s.players[s.turn].name} oyuncusunda...`);
        $('xox-turn').style.color = color;
    } else if (s.status === 'over') {
        $('xox-turn').textContent = s.winner === null ? 'Berabere'
            : (s.local ? `${s.players[s.winner].name} kazandı! 🎉` : (s.winner === s.you ? 'Kazandın! 🎉' : 'Kaybettin'));
        $('xox-turn').style.color = s.winner === null ? '#f1c40f' : (s.winner === 0 ? '#2ecc71' : '#e74c3c');
    }

    // sıra değiştiyse ya da seçili kare alındıysa seçimi temizle
    if (prevTurn !== s.turn || prevStatus !== s.status || (selected && s.cells[selected[0]][selected[1]].owner !== null)) selected = null;
    $('xox-input').classList.toggle('hidden', s.status !== 'playing');
    $('xox-pass').disabled = !myTurn;
    $('xox-answer').disabled = !myTurn || !selected;
    $('xox-send').disabled = !myTurn || !selected;
    $('xox-selected').textContent = myTurn ? (selected ? `${s.rows[selected[0]].name} × ${s.cols[selected[1]].name}` : 'Bir kare seç') : '';

    $('xox-message').textContent = s.message || '';
    $('xox-new').style.display = s.status === 'over' ? 'inline-block' : 'none';
    // oyunu bitirme teklifi
    renderOffer();
    renderGrid();
    runTimer();

    if (s.status === 'over' && prevStatus === 'playing' && s.winner !== null && (s.local || s.winner === s.you) && typeof confetti === 'function') {
        const end = Date.now() + 2500;
        (function frame() {
            confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 } });
            confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 } });
            if (Date.now() < end) requestAnimationFrame(frame);
        }());
    }
});
