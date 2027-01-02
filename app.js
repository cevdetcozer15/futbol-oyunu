const socket = io();

// Her tarayıcı sekmesine kalıcı bir kimlik: bağlantı kopup gelince sunucu bizi tanısın
let clientId = null;
try { clientId = sessionStorage.getItem('kesisimClientId'); } catch (e) {}
if (!clientId) {
    clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { sessionStorage.setItem('kesisimClientId', clientId); } catch (e) {}
}

let myRoomCode = '';
socket.on('connect', () => { if (myRoomCode) socket.emit('rejoinRoom', { roomCode: myRoomCode, clientId }); });

// --- GEÇİŞ EKRANI ---
const transitionOverlay = document.createElement('div');
transitionOverlay.id = 'transition-overlay';
Object.assign(transitionOverlay.style, {
    position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh',
    backgroundColor: 'rgba(10, 14, 23, 0.95)', color: '#f1c40f', display: 'flex', flexDirection: 'column',
    justifyContent: 'center', alignItems: 'center', fontSize: '28px', fontWeight: 'bold', zIndex: '9999',
    opacity: '0', pointerEvents: 'none', transition: 'opacity 0.4s ease-in-out',
});
transitionOverlay.innerHTML = '<div style="text-align: center; text-shadow: 0 0 10px rgba(241, 196, 15, 0.5);">🚀<br>YENİ OYUN<br>BAŞLIYOR...</div>';
document.body.appendChild(transitionOverlay);
function showTransition() { transitionOverlay.style.opacity = '1'; transitionOverlay.style.pointerEvents = 'all'; }
function hideTransition() { transitionOverlay.style.opacity = '0'; transitionOverlay.style.pointerEvents = 'none'; }

// --- SES TANIMA ---
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const recognition = SpeechRecognition ? new SpeechRecognition() : null;
if (recognition) { recognition.lang = 'tr-TR'; recognition.continuous = false; recognition.interimResults = false; }

function listenForTeam(inputId, micBtnId) {
    if (!recognition) { alert('Tarayıcın sesli komutu desteklemiyor.'); return; }
    const inputField = document.getElementById(inputId);
    const micBtn = document.getElementById(micBtnId);
    if (micBtn.classList.contains('listening')) {
        recognition.stop(); micBtn.classList.remove('listening'); inputField.placeholder = 'İptal edildi.'; return;
    }
    inputField.placeholder = 'Dinleniyor...';
    micBtn.classList.add('listening');
    recognition.onresult = (event) => {
        inputField.value = event.results[0][0].transcript.toLocaleLowerCase('tr-TR').replace(/\./g, '');
        micBtn.classList.remove('listening');
    };
    recognition.onerror = () => { inputField.placeholder = 'Anlaşılamadı.'; micBtn.classList.remove('listening'); };
    recognition.onspeechend = () => { micBtn.classList.remove('listening'); };
    recognition.start();
}
document.getElementById('mic-a').addEventListener('click', () => listenForTeam('custom-team-a', 'mic-a'));
document.getElementById('mic-b').addEventListener('click', () => listenForTeam('custom-team-b', 'mic-b'));

// --- ARAYÜZ ---
const $ = id => document.getElementById(id);
const screens = { lobby: $('lobby'), waiting: $('waiting'), game: $('game') };
const statusMsg = $('status-message');
const teamABox = $('teamA-box');
const teamBBox = $('teamB-box');
const actionArea = $('action-area');
const answerInput = $('answer-input');
const passButton = $('passButton');
const timerDisplay = $('timer-display');
const leaderboardContainer = $('leaderboard-container');
const leaderboardList = $('leaderboard-list');
const teamSelectionArea = $('team-selection-area');
const matchTeamsContainer = $('match-teams-container');
const customTeamError = $('custom-team-error');
const playStyleSelection = $('play-style-selection');
const modeSelection = $('mode-selection');
const difficultySelection = $('difficulty-selection');
const answerCountEl = $('answer-count');

let isRoundActive = false; let countdownInterval;
let isSinglePlayerMode = false; let isFirstRoundSP = true; let spTimerLeft = 120; let spGlobalInterval;
let pendingTarget = ''; let myPlayerIndex = 0;
let selectedPlayStyle = ''; let selectedDifficulty = 'hard';
let roundStartInterval;

function showScreen(name) {
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[name].classList.add('active');
    if (name !== 'lobby') document.body.classList.remove('ana-body');
}

// Sunucudan gelen takım/ülke bilgisini kutuya güvenli şekilde yaz
function renderTeam(box, team) {
    box.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'team-inner';
    const imgSrc = team.logo || (team.flag ? (/^https?:/.test(team.flag) ? team.flag : `https://flagcdn.com/w80/${team.flag}.png`) : '');
    const span = document.createElement('span');
    span.textContent = team.name.toLocaleUpperCase('tr-TR');
    if (imgSrc) {
        const img = document.createElement('img');
        img.src = imgSrc; img.alt = '';
        img.className = team.flag ? 'team-flag' : 'team-logo';
        img.onerror = () => { img.remove(); span.className = ''; }; // logo yoksa büyük yazı
        wrap.appendChild(img);
        span.className = 'team-name-small';
    }
    wrap.appendChild(span);
    box.appendChild(wrap);
}

// İlk satır büyük, diğerleri (cevap listeleri) küçük yazılır
function setStatus(lines, color) {
    statusMsg.textContent = '';
    lines.filter(Boolean).forEach((line, i) => {
        const el = document.createElement('div');
        el.textContent = line;
        if (i > 0) el.className = 'status-sub';
        statusMsg.appendChild(el);
    });
    statusMsg.style.color = color;
}
const answersLine = list => (list && list.length ? 'Cevaplar: ' + list.join(', ') : '');

// --- MOBİL ARKA PLAN / UYKU MODU ---
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!socket.connected) socket.connect();
    else if (myRoomCode) socket.emit('rejoinRoom', { roomCode: myRoomCode, clientId });
    if (passButton.disabled && isRoundActive) { passButton.disabled = false; passButton.innerText = 'Pas Geç ⏭️'; }
    hideTransition();
});

// --- LOBİ AKIŞI ---
function showPlayStyleSelection(target) {
    pendingTarget = target;
    document.querySelector('.lobby-actions').style.display = 'none';
    modeSelection.style.display = 'none'; difficultySelection.style.display = 'none';
    playStyleSelection.style.display = 'flex';
}
function hidePlayStyleSelection() {
    pendingTarget = '';
    playStyleSelection.style.display = 'none'; modeSelection.style.display = 'none'; difficultySelection.style.display = 'none';
    document.querySelector('.lobby-actions').style.display = 'flex';
}
function showModeSelection() { playStyleSelection.style.display = 'none'; modeSelection.style.display = 'flex'; }

// --- ANA MENÜ (konular) ---
// Karşılama ekranının kendi zemini var (body.ana-body); futbolda saha fotoğrafı görünür
function setLobbyTitle(text) {
    const home = !text;
    document.body.classList.toggle('ana-body', home);
    $('lobbyTitle').classList.toggle('marka', home);
    $('lobbySlogan').style.display = home ? '' : 'none';
    if (home) $('lobbyTitle').innerHTML = 'Kapış<span>alım</span>';
    else $('lobbyTitle').textContent = text;
}
function showFutbolMenu() {
    $('category-picker').style.display = 'none';
    $('futbol-menu').style.display = 'flex';
    setLobbyTitle('Ortak Futbolcuyu Bul!');
}
$('catFutbol').addEventListener('click', showFutbolMenu);
function openQuiz(cat) {
    try { const n = $('playerName').value.trim(); if (n) sessionStorage.setItem('kesisimName', n); } catch (e) {}
    window.location.href = 'quiz.html?cat=' + cat;
}
$('catFilm').addEventListener('click', () => openQuiz('film'));
$('catDizi').addEventListener('click', () => openQuiz('dizi'));
$('catMeme').addEventListener('click', () => openQuiz('meme'));
$('catCizim').addEventListener('click', () => {
    try { const n = $('playerName').value.trim(); if (n) sessionStorage.setItem('kesisimName', n); } catch (e) {}
    window.location.href = 'cizim.html';
});
$('catSecim').addEventListener('click', () => { window.location.href = 'secim.html'; });
$('backToCategories').addEventListener('click', () => {
    $('futbol-menu').style.display = 'none';
    $('category-picker').style.display = '';
    setLobbyTitle('');
});
// XOX'tan dönüşte doğrudan futbol menüsü açılsın
if (location.hash === '#futbol') showFutbolMenu();

// --- OYUN SEÇİMİ (321 / XOX) ---
$('pick321').addEventListener('click', () => {
    $('futbol-menu').style.display = 'none';
    document.querySelector('.lobby-actions').style.display = 'flex';
});
$('pickXox').addEventListener('click', () => {
    try { sessionStorage.setItem('kesisimName', $('playerName').value.trim()); } catch (e) {}
    window.location.href = 'xox.html';
});
$('backToPicker').addEventListener('click', () => {
    document.querySelector('.lobby-actions').style.display = 'none';
    $('futbol-menu').style.display = 'flex';
});

$('singlePlayerBtn').addEventListener('click', () => showPlayStyleSelection('single'));
$('createRoomBtn').addEventListener('click', () => showPlayStyleSelection('multi'));
$('cancelStyleBtn').addEventListener('click', hidePlayStyleSelection);
$('backModeBtn').addEventListener('click', () => { modeSelection.style.display = 'none'; difficultySelection.style.display = 'none'; playStyleSelection.style.display = 'flex'; });
$('styleRandomBtn').addEventListener('click', () => { selectedPlayStyle = 'random'; showModeSelection(); });
$('styleCustomBtn').addEventListener('click', () => { selectedPlayStyle = 'custom'; showModeSelection(); });

$('modeTeamsBtn').addEventListener('click', () => {
    if (selectedPlayStyle === 'random') { modeSelection.style.display = 'none'; difficultySelection.style.display = 'flex'; }
    else { selectedDifficulty = 'hard'; startWithMode('teams'); }
});
$('modeSuperLigBtn').addEventListener('click', () => startWithMode('superlig'));
$('modeCountryBtn').addEventListener('click', () => startWithMode('country'));
$('diffEasyBtn').addEventListener('click', () => { selectedDifficulty = 'easy'; startWithMode('teams'); });
$('diffMediumBtn').addEventListener('click', () => { selectedDifficulty = 'medium'; startWithMode('teams'); });
$('diffHardBtn').addEventListener('click', () => { selectedDifficulty = 'hard'; startWithMode('teams'); });
$('diffVeryHardBtn').addEventListener('click', () => { selectedDifficulty = 'very_hard'; startWithMode('teams'); });
$('backDiffBtn').addEventListener('click', () => { difficultySelection.style.display = 'none'; modeSelection.style.display = 'flex'; });

function startWithMode(selectedMode) {
    const single = pendingTarget === 'single';
    const playerName = $('playerName').value.trim() || (single ? 'Oyuncu' : 'Oyuncu 1');
    const payload = { playerName, gameMode: selectedMode, playStyle: selectedPlayStyle, difficulty: selectedDifficulty, clientId };
    socket.emit(single ? 'createSinglePlayer' : 'createRoom', payload);
    hidePlayStyleSelection();
}

$('joinRoomBtn').addEventListener('click', () => {
    const playerName = $('playerName').value.trim() || 'Oyuncu 2';
    const code = $('roomCodeInput').value.trim();
    if (code) socket.emit('joinRoom', { roomCode: code, playerName, clientId });
});

socket.on('roomCreated', (code) => { myRoomCode = code; $('displayRoomCode').innerText = code; showScreen('waiting'); });
socket.on('joinedRoom', (code) => { myRoomCode = code; });
socket.on('errorMsg', (msg) => { $('lobby-message').innerText = msg; });

socket.on('gameReady', (players) => {
    isSinglePlayerMode = false;
    $('p1-name').innerText = players.p1; $('p2-name').innerText = players.p2;
    $('p2-score-container').style.display = 'block';
    leaderboardContainer.style.display = 'none';
    showScreen('game');
});

socket.on('gameReadySP', (data) => {
    isFirstRoundSP = true; isSinglePlayerMode = true; myRoomCode = data.roomCode;
    $('p1-name').innerText = data.p1;
    $('p2-score-container').style.display = 'none';
    leaderboardContainer.style.display = 'block';
    showScreen('game');
});

socket.on('updateLeaderboard', (topScores) => {
    leaderboardList.textContent = '';
    if (!topScores.length) { const li = document.createElement('li'); li.textContent = 'Henüz skor yok'; leaderboardList.appendChild(li); return; }
    topScores.forEach((item, i) => {
        const li = document.createElement('li');
        const a = document.createElement('span'); a.textContent = `${i + 1}. ${item.name}`;
        const b = document.createElement('span'); b.textContent = `${item.score} P`;
        li.append(a, b); leaderboardList.appendChild(li);
    });
});

function updateScores(s) {
    $('p1-score').innerText = s[0] ?? 0;
    if (!isSinglePlayerMode) $('p2-score').innerText = s[1] ?? 0;
}
socket.on('scoreSync', ({ scores }) => updateScores(scores));

// --- TAKIM SEÇİMİ ---
socket.on('requestTeamSelection', (data) => {
    hideTransition();
    myPlayerIndex = data.playerIndex; isSinglePlayerMode = data.isSinglePlayer;
    statusMsg.innerText = ''; matchTeamsContainer.style.display = 'none'; actionArea.style.display = 'none';
    timerDisplay.style.display = isSinglePlayerMode && !isFirstRoundSP ? 'flex' : 'none';
    teamSelectionArea.style.display = 'block'; customTeamError.innerText = '';

    const inputA = $('custom-team-a'), inputB = $('custom-team-b');
    const micA = $('mic-a'), micB = $('mic-b');
    const groupB = $('team-b-group'), btn = $('confirm-teams-btn');

    inputA.value = ''; inputB.value = ''; inputA.disabled = false; inputB.disabled = false;
    $('team-a-group').style.display = 'flex'; groupB.style.display = 'flex';
    micA.style.display = 'flex'; micB.style.display = 'flex';
    if (recognition) { try { recognition.stop(); } catch (e) {} micA.classList.remove('listening'); micB.classList.remove('listening'); }
    btn.innerText = 'Takımı Onayla & Hazır Ol'; btn.disabled = false;

    const teamBName = data.gameMode === 'country' ? 'Ülke' : 'Takım';
    if (isSinglePlayerMode) {
        inputA.placeholder = 'Takımını Seç (Örn: Galatasaray)';
        groupB.style.display = 'none';
    } else if (myPlayerIndex === 0) {
        inputA.placeholder = '1. Takım (Sen Seç)';
        inputB.placeholder = `2. ${teamBName} (Rakip Seçiyor 🔒)`;
        inputB.disabled = true; micB.style.display = 'none';
    } else {
        inputA.placeholder = '1. Takım (Rakip Seçiyor 🔒)';
        inputB.placeholder = `2. ${teamBName} (Sen Seç)`;
        inputA.disabled = true; micA.style.display = 'none';
    }
});

$('confirm-teams-btn').addEventListener('click', () => {
    const btn = $('confirm-teams-btn');
    btn.innerText = 'Bekleniyor ⏳'; btn.disabled = true;
    $('custom-team-a').disabled = true; $('custom-team-b').disabled = true;
    $('mic-a').style.display = 'none'; $('mic-b').style.display = 'none';
    if (recognition) { try { recognition.stop(); } catch (e) {} }
    socket.emit('submitCustomTeam', {
        roomCode: myRoomCode,
        teamA: $('custom-team-a').value,
        teamB: isSinglePlayerMode ? '' : $('custom-team-b').value,
    });
});

socket.on('teamLockedMsg', (lockedIndex) => {
    if (isSinglePlayerMode || lockedIndex === myPlayerIndex) return;
    $(lockedIndex === 0 ? 'custom-team-a' : 'custom-team-b').placeholder = 'Rakip Seçti ✔️';
});

socket.on('invalidCustomTeams', (msg) => {
    customTeamError.innerText = msg;
    const btn = $('confirm-teams-btn');
    btn.innerText = 'Tekrar Dene'; btn.disabled = false;
    const mine = isSinglePlayerMode || myPlayerIndex === 0 ? 'a' : 'b';
    $(`custom-team-${mine}`).disabled = false; $(`mic-${mine}`).style.display = 'flex';
});

// --- TUR ---
socket.on('newRound', (round) => {
    hideTransition();
    teamSelectionArea.style.display = 'none'; matchTeamsContainer.style.display = 'flex'; actionArea.style.display = 'none';
    if (!isSinglePlayerMode) { timerDisplay.style.display = 'none'; clearInterval(countdownInterval); }
    clearInterval(roundStartInterval);
    timerDisplay.classList.remove('timer-warning');
    isRoundActive = false;
    passButton.disabled = false; passButton.innerText = 'Pas Geç ⏭️';
    teamABox.textContent = '?'; teamBBox.textContent = '?';
    answerCountEl.textContent = '';

    let count = (isSinglePlayerMode && !isFirstRoundSP) ? 1 : 3;
    setStatus([String(count)], '#fff');

    roundStartInterval = setInterval(() => {
        count--;
        if (count > 0) { statusMsg.innerText = count; return; }
        clearInterval(roundStartInterval);
        setStatus(['YAZ!'], '#f1c40f');
        renderTeam(teamABox, round.teamA);
        renderTeam(teamBBox, round.teamB);
        answerCountEl.textContent = round.answerCount > 1 ? `${round.answerCount} doğru cevap var` : '1 doğru cevap var';

        actionArea.style.display = 'flex'; answerInput.value = ''; answerInput.focus();
        isRoundActive = true; timerDisplay.style.display = 'flex';

        if (isSinglePlayerMode) {
            if (isFirstRoundSP) {
                isFirstRoundSP = false; spTimerLeft = 120; timerDisplay.innerText = spTimerLeft;
                clearInterval(spGlobalInterval);
                spGlobalInterval = setInterval(() => {
                    spTimerLeft--; timerDisplay.innerText = spTimerLeft;
                    if (spTimerLeft <= 10) timerDisplay.classList.add('timer-warning');
                    if (spTimerLeft <= 0) { clearInterval(spGlobalInterval); socket.emit('spTimeUp', myRoomCode); }
                }, 1000);
            }
        } else {
            let timeLeft = 30; timerDisplay.innerText = timeLeft;
            clearInterval(countdownInterval);
            countdownInterval = setInterval(() => {
                timeLeft--; timerDisplay.innerText = Math.max(timeLeft, 0);
                if (timeLeft <= 10 && timeLeft > 0) timerDisplay.classList.add('timer-warning');
                if (timeLeft <= 0) clearInterval(countdownInterval);
            }, 1000);
        }
    }, 1000);
});

function sendAnswer() {
    if (!isRoundActive) return;
    const answer = answerInput.value;
    if (answer.trim() !== '') { socket.emit('submitAnswer', { roomCode: myRoomCode, answer }); answerInput.value = ''; }
}
$('submit-answer-btn').addEventListener('click', sendAnswer);
answerInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendAnswer(); });

passButton.addEventListener('click', () => {
    if (!isRoundActive) return;
    socket.emit('passVote', myRoomCode);
    passButton.disabled = true;
    passButton.innerText = isSinglePlayerMode ? 'Geçiliyor...' : 'Rakip Bekleniyor... ⏳';
});
socket.on('opponentWantsPass', () => { if (isRoundActive && !passButton.disabled) passButton.innerText = 'Rakip pas istiyor ⏭️'; });

function endRoundUI() {
    isRoundActive = false;
    if (!isSinglePlayerMode) { clearInterval(countdownInterval); timerDisplay.style.display = 'none'; }
    actionArea.style.display = 'none';
}

socket.on('roundPassed', (data) => { endRoundUI(); setStatus(['PAS GEÇİLDİ ⏭️', answersLine(data.answers)], '#f39c12'); });
socket.on('timeUp', (data) => { endRoundUI(); timerDisplay.style.display = 'none'; setStatus(['SÜRE BİTTİ! ⏰', answersLine(data.answers)], '#e74c3c'); });

socket.on('wrongAnswer', () => {
    answerInput.style.backgroundColor = '#e74c3c';
    setTimeout(() => { answerInput.style.backgroundColor = '#fff'; }, 400);
});

socket.on('roundWon', (data) => {
    endRoundUI();
    updateScores(data.scores);
    const others = data.otherAnswers && data.otherAnswers.length ? 'Diğer cevaplar: ' + data.otherAnswers.join(', ') : '';
    setStatus([data.winnerName, 'Cevap: ' + data.correctPlayer, others], '#2ecc71');
});

socket.on('gameOver', (data) => {
    isRoundActive = false;
    clearInterval(countdownInterval); clearInterval(spGlobalInterval); clearInterval(roundStartInterval);
    actionArea.style.display = 'none'; timerDisplay.style.display = 'none'; matchTeamsContainer.style.display = 'none';
    answerCountEl.textContent = '';
    updateScores(data.scores);
    if (isSinglePlayerMode) setStatus(['SÜRE BİTTİ! ⏰', `Toplam Skorun: ${data.scores[0]}`, answersLine(data.lastAnswers)], '#3498db');
    else setStatus([`🏆 KAZANAN: ${data.winnerName.toLocaleUpperCase('tr-TR')} 🏆`, `(Son Cevap: ${data.correctPlayer})`], '#3498db');

    if (typeof confetti === 'function') {
        const end = Date.now() + 3000;
        (function frame() {
            confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 }, colors: ['#FFD700', '#FFFFFF', '#1E90FF'] });
            confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 }, colors: ['#FFD700', '#FFFFFF', '#1E90FF'] });
            if (Date.now() < end) requestAnimationFrame(frame);
        }());
    }
});

socket.on('playAgainReady', () => {
    isFirstRoundSP = true;
    clearInterval(roundStartInterval); clearInterval(spGlobalInterval); clearInterval(countdownInterval);
    spTimerLeft = 120;
    $('p1-score').innerText = '0'; $('p2-score').innerText = '0';
});

socket.on('opponentLeft', () => {
    endRoundUI(); clearInterval(roundStartInterval);
    matchTeamsContainer.style.display = 'none'; teamSelectionArea.style.display = 'none';
    setStatus(['Rakibin oyundan ayrıldı.', 'Çıkış yapıp yeni oda kurabilirsin.'], '#e67e22');
});
socket.on('roomClosed', (msg) => { setStatus([msg], '#e67e22'); });

function leave() { if (myRoomCode) socket.emit('leaveRoom', myRoomCode); setTimeout(() => window.location.reload(), 150); }
$('exit-btn').addEventListener('click', leave);
$('waiting-exit-btn').addEventListener('click', leave);
$('new-game-btn').addEventListener('click', () => {
    if (!myRoomCode) return;
    showTransition();
    setTimeout(() => socket.emit('playAgain', myRoomCode), 800);
});
