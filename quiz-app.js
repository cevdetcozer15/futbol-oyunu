// FİLM / DİZİ bilgi yarışması: tek kişi (sorular /api/quiz'den) ve online oda (socket.io)
const $ = id => document.getElementById(id);
const CAT = ['dizi', 'meme'].includes(new URLSearchParams(location.search).get('cat')) ? new URLSearchParams(location.search).get('cat') : 'film';
const META = {
    film: { logo: '🎬', title: 'FİLM', sub: 'IMDb ilk 250 filmden 10 soru. Bilemediğin soruyu geçebilirsin; ne kadar hızlı bilirsen o kadar çok puan.' },
    dizi: { logo: '📺', title: 'DİZİ', sub: 'En sevilen Türk ve yabancı dizilerden 10 soru. Bilemediğin soruyu geçebilirsin; ne kadar hızlı bilirsen o kadar çok puan.' },
    meme: { logo: '😂', title: 'MEME', sub: 'Efsane Türk film sahneleri, dizi replikleri ve viral videolar! Sahne oynarken nereden olduğunu bil, replik yarıda kesilince devamını tahmin et! Ne kadar hızlı bilirsen o kadar çok puan. Sesi açmayı unutma 🔊' },
}[CAT];
const QUESTION_TIME = 20;
document.body.classList.add('cat-' + CAT);
document.title = META.title + ': Kapışalım';
$('qz-logo').textContent = META.logo;
$('qz-title').textContent = META.title;
$('qz-sub').textContent = META.sub;

// ---------- ortak ----------
function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    $(id).classList.add('active');
    window.scrollTo(0, 0);
}
let toastTimer = null;
function toast(msg) {
    const t = $('qz-toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bestKey = 'quizBest_' + CAT;
const bestScore = () => { try { return parseInt(localStorage.getItem(bestKey) || (CAT === 'film' ? localStorage.getItem('filmBest') : '') || '0', 10); } catch (e) { return 0; } };
function renderBest() { const b = bestScore(); $('qz-best').textContent = b ? `🏅 En iyi skorun: ${b} puan` : ''; }
renderBest();
try { const n = sessionStorage.getItem('kesisimName'); if (n) $('qz-name').value = n; } catch (e) {}

// =====================================================================
//  MEME videosu: YouTube oynatıcı (iframe API). Belirli aralığı oynatıp durdurur.
// =====================================================================
const Video = (() => {
    let player = null, readyP = null, stopAt = null, poll = null, tapTimer = null, current = null;
    function loadApi() {
        if (window.YT && window.YT.Player) return Promise.resolve();
        return new Promise(res => {
            const prev = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = () => { if (prev) prev(); res(); };
            if (!document.getElementById('yt-api')) {
                const sc = document.createElement('script'); sc.id = 'yt-api'; sc.src = 'https://www.youtube.com/iframe_api';
                document.head.appendChild(sc);
            }
        });
    }
    // Altyazıyı kapat. YouTube sessiz oynayan videoda (ya da izleyicinin kendi ayarıyla) altyazıyı
    // kendiliğinden açabiliyor ve her yeni videoda yeniden yüklüyor; o yüzden her oynatmada çağrılır.
    function noCaptions() {
        for (const m of ['captions', 'cc']) {
            try { player.setOption(m, 'track', {}); } catch (e) {}
            try { player.unloadModule(m); } catch (e) {}
        }
    }
    function ensure() {
        if (readyP) return readyP;
        readyP = loadApi().then(() => new Promise(res => {
            player = new YT.Player('qz-player', {
                width: '100%', height: '100%',
                playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, fs: 0, iv_load_policy: 3 },
                events: {
                    onReady: () => res(),
                    onStateChange: e => { if (e.data === 1) $('qz-tap').style.display = 'none'; if (e.data === 1 || e.data === 3) noCaptions(); },
                    onApiChange: noCaptions,   // altyazı modülü yüklendiği an
                    onError: () => toast('Bu video açılamadı, soruyu geçebilirsin.'),
                },
            });
        }));
        return readyP;
    }
    async function play(id, from, to, muted = false) {
        current = { id, from, to, muted };
        await ensure();
        stopAt = to;
        try { muted ? player.mute() : player.unMute(); } catch (e) {}
        player.loadVideoById({ videoId: id, startSeconds: from });
        clearInterval(poll);
        poll = setInterval(() => {
            if (stopAt === null || stopAt === undefined || !player.getCurrentTime) return;
            if (player.getCurrentTime() >= stopAt) { player.pauseVideo(); stopAt = null; clearInterval(poll); }
        }, 80);
        // Telefon tarayıcısı otomatik oynatmayı engellerse dokunarak başlat
        $('qz-tap').style.display = 'none';
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => { if (player.getPlayerState() !== 1 && player.getPlayerState() !== 2) $('qz-tap').style.display = 'block'; }, 2200);
    }
    function stop() { stopAt = null; clearInterval(poll); clearTimeout(tapTimer); $('qz-tap').style.display = 'none'; try { player && player.pauseVideo(); } catch (e) {} }
    function resume() { stopAt = null; try { player.playVideo(); } catch (e) {} $('qz-tap').style.display = 'none'; }
    // Telefon otomatik oynatmayı engellediyse: dokununca oynat (kesme noktası korunur)
    function kick() { try { player.playVideo(); } catch (e) {} $('qz-tap').style.display = 'none'; }
    return { ensure, play, stop, resume, kick, current: () => current };
})();
$('qz-tap').addEventListener('click', () => Video.kick());
// Sorunun görsel kartı: resim linki varsa resim, yoksa (ya da resim açılmazsa) büyük emoji.
// Dikey fotoğraflar (oyuncular) kesilmesin diye bulanık zemin üstünde tam gösterilir.
function showVisual(v) {
    const el = $('qz-visual');
    el.textContent = '';
    if (!v || (!v.emoji && !v.image)) { el.style.display = 'none'; return; }
    el.style.display = 'flex';
    const emoji = () => { el.textContent = ''; el.classList.remove('has-img'); const s = document.createElement('span'); s.textContent = v.emoji || '🎬'; el.appendChild(s); };
    if (v.image) {
        const img = document.createElement('img');
        img.alt = ''; img.referrerPolicy = 'no-referrer';
        img.onerror = () => { if (img.isConnected) emoji(); };
        img.onload = () => {
            if (!img.isConnected || img.naturalWidth > img.naturalHeight * 1.2) return;
            const bg = img.cloneNode(); bg.className = 'qz-visual-bg'; bg.onload = bg.onerror = null;
            img.classList.add('fit'); el.insertBefore(bg, img);
        };
        img.src = v.image;
        el.classList.add('has-img'); el.appendChild(img);
    } else emoji();
}
// Cevap fotoğrafını önceden indir (tek kişilikte), cevaptan sonra beklemeden çıksın
function preload(v) { if (v && v.image) { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = v.image; } }
let mediaNow = null;   // şu anki sorunun videosu
let canReplay = false;
function showMedia(media, phase) {
    // phase: 'clip' (soru: ilk 3 sn) | 'reveal' (cevaptan sonra devamı) | null (video yok)
    mediaNow = media || null;
    $('qz-media').style.display = media ? 'flex' : 'none';
    if (!media) { Video.stop(); return; }
    // "Nereden?" sorusu: video durmadan oynar. "Devamı ne?" sorusu: replikte (stopAt) durur.
    // Cevaptan sonra video baştan yüklenmeden kaldığı yerden devam eder.
    const from = media.start || 0, stopAt = media.stopAt || null;
    const cur = Video.current();
    canReplay = phase === 'clip' && !!stopAt;
    $('qz-replay').style.display = canReplay ? 'inline-block' : 'none';
    // "Meşhur söz" sorusu: soru sırasında sessiz, cevaptan sonra baştan ve sesli
    $('qz-media').classList.toggle('muted', phase === 'clip' && !!media.muted);
    if (phase === 'clip') Video.play(media.youtube, from, stopAt, !!media.muted);
    else if (phase === 'reveal') {
        if (media.muted) Video.play(media.youtube, from, null, false);
        else if (!cur || cur.id !== media.youtube) Video.play(media.youtube, stopAt || from, null);
        else if (stopAt) Video.resume();
    }
}
$('qz-replay').addEventListener('click', () => { if (mediaNow && canReplay) Video.play(mediaNow.youtube, mediaNow.start || 0, mediaNow.stopAt, !!mediaNow.muted); });
// Meme'de oynatıcıyı kullanıcının ilk dokunuşunda hazırla (telefonlarda sesli oynatma için)
if (CAT === 'meme') ['qz-solo', 'qz-create', 'qz-join', 'qz-startgame'].forEach(id => $(id).addEventListener('click', () => { $('qz-media').style.display = 'flex'; Video.ensure(); }, true));

let mode = null;           // 'solo' | 'online'
let timer = null;
let endsAt = 0;

// Skor tablosu: [{name, score, correct, wrong, skipped, you, gain, status}]
function renderBoard(el, rows, opts = {}) {
    const head = `<tr><th>${opts.rank ? '#' : ''}</th><th class="qz-pname">Oyuncu</th><th>Puan</th><th title="Doğru">✔</th><th title="Yanlış">✘</th><th title="Geçilen">⏭</th></tr>`;
    el.innerHTML = head + rows.map((r, i) => `<tr class="${r.you ? 'you' : ''} ${r.offline ? 'off' : ''}">
        <td>${opts.rank ? (i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1) : (r.status || '')}</td>
        <td class="qz-pname">${esc(r.name)}${r.offline ? ' <small>(bağlantı yok)</small>' : ''}</td>
        <td class="qz-pts">${r.score}${r.gain ? ` <small class="gain">+${r.gain}</small>` : ''}</td>
        <td>${r.correct}</td><td>${r.wrong}</td><td>${r.skipped}</td></tr>`).join('');
}

function renderOptions(options, onPick) {
    const box = $('qz-options'); box.innerHTML = '';
    options.forEach((opt, i) => {
        const b = document.createElement('button');
        b.className = 'qz-option';
        b.innerHTML = `<span class="qz-letter">${'ABCD'[i]}</span><span class="qz-opt-text"></span>`;
        b.querySelector('.qz-opt-text').textContent = opt;
        b.addEventListener('click', () => onPick(i));
        box.appendChild(b);
    });
}
function markOptions(answer, chosen) {
    document.querySelectorAll('.qz-option').forEach((b, j) => {
        b.disabled = true;
        if (j === answer) b.classList.add('right');
        else if (j === chosen) b.classList.add('wrong');
        if (j === chosen) b.classList.add('chosen');
    });
}
function runTimer(onEnd) {
    clearInterval(timer);
    const tick = () => {
        const left = Math.max(0, endsAt - Date.now());
        const sec = Math.ceil(left / 1000);
        $('qz-timer').textContent = sec;
        $('qz-timer').classList.toggle('low', sec <= 5);
        $('qz-bar-fill').style.width = (left / (QUESTION_TIME * 1000) * 100) + '%';
        if (left <= 0) { clearInterval(timer); onEnd && onEnd(); }
    };
    tick(); timer = setInterval(tick, 200);
}
function stopTimer() { clearInterval(timer); }

// =====================================================================
//  TEK KİŞİ
// =====================================================================
const solo = { questions: [], idx: 0, score: 0, correct: 0, wrong: 0, skipped: 0, answered: false, gain: 0 };

async function startSolo() {
    mode = 'solo';
    $('qz-msg').textContent = 'Sorular hazırlanıyor...';
    $('qz-solo').disabled = true; $('qz-again').disabled = true;
    try {
        const res = await fetch(`/api/quiz/${CAT}?n=10`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.questions || !data.questions.length) throw new Error(data.error || 'Sorular alınamadı.');
        Object.assign(solo, { questions: data.questions, idx: 0, score: 0, correct: 0, wrong: 0, skipped: 0 });
        $('qz-qtotal').textContent = solo.questions.length;
        $('qz-msg').textContent = '';
        show('qz-game');
        soloAsk();
    } catch (e) {
        $('qz-msg').textContent = '⚠️ ' + (e.message || 'Bağlantı hatası, tekrar dene.');
        show('qz-start');
    } finally { $('qz-solo').disabled = false; $('qz-again').disabled = false; }
}
function soloBoard() {
    renderBoard($('qz-board'), [{ name: 'Sen', score: solo.score, correct: solo.correct, wrong: solo.wrong, skipped: solo.skipped, you: true, gain: solo.answered ? solo.gain : 0 }]);
}
function soloAsk() {
    const q = solo.questions[solo.idx];
    solo.answered = false; solo.gain = 0;
    $('qz-qno').textContent = solo.idx + 1;
    $('qz-score').textContent = solo.score;
    $('qz-question').textContent = q.q;
    $('qz-info').textContent = '';
    $('qz-next').style.display = 'none';
    $('qz-skip').style.display = 'inline-block';
    renderOptions(q.options, soloChoose);
    soloBoard();
    showMedia(q.media, 'clip');
    showVisual(q.visual);
    preload(q.answerVisual);
    endsAt = Date.now() + QUESTION_TIME * 1000;
    runTimer(() => { if (!solo.answered) soloChoose(-1, true); });
}
// i = -1: geçti (ya da süre doldu)
function soloChoose(i, timeout = false) {
    if (solo.answered) return;
    solo.answered = true;
    stopTimer();
    const q = solo.questions[solo.idx];
    const left = Math.max(0, (endsAt - Date.now()) / 1000);
    markOptions(q.answer, i);
    let head;
    if (i === -1) { solo.skipped++; head = `<b class="skip">${timeout ? '⏰ Süre doldu!' : '⏭️ Geçtin.'}</b> Doğru cevap: <b>${esc(q.options[q.answer])}</b>`; }
    else if (i === q.answer) { solo.correct++; solo.gain = 100 + Math.round(left * 5); solo.score += solo.gain; head = `<b class="ok">✔ Doğru! +${solo.gain}</b>`; }
    else { solo.wrong++; head = `<b class="no">✘ Yanlış!</b> Doğru cevap: <b>${esc(q.options[q.answer])}</b>`; }
    $('qz-info').innerHTML = head + '<br>';
    $('qz-info').insertAdjacentText('beforeend', q.info || '');
    $('qz-score').textContent = solo.score;
    if (q.media) showMedia(q.media, 'reveal');   // cevaptan sonra video devam eder
    if (q.answerVisual) showVisual(q.answerVisual);
    $('qz-skip').style.display = 'none';
    $('qz-next').textContent = solo.idx + 1 < solo.questions.length ? 'Sonraki ➡️' : 'Sonucu Gör 🏁';
    $('qz-next').style.display = 'inline-block';
    soloBoard();
}
function soloNext() {
    Video.stop();
    solo.idx++;
    if (solo.idx < solo.questions.length) return soloAsk();
    const best = bestScore();
    const isBest = solo.score > best;
    if (isBest) { try { localStorage.setItem(bestKey, String(solo.score)); } catch (e) {} }
    renderBoard($('qz-final'), [{ name: 'Sen', score: solo.score, correct: solo.correct, wrong: solo.wrong, skipped: solo.skipped, you: true }]);
    $('qz-newbest').style.display = isBest && solo.score > 0 ? 'block' : 'none';
    const ratio = solo.correct / solo.questions.length;
    $('qz-result-title').textContent = ratio === 1 ? 'Kusursuz! 🍿' : ratio >= 0.7 ? 'Harika!' : ratio >= 0.4 ? 'Fena değil!' : 'Bir dahaki sefere!';
    $('qz-again').style.display = 'inline-block';
    $('qz-again-wait').textContent = '';
    show('qz-result');
    renderBest();
    if (ratio >= 0.7 && typeof confetti === 'function') confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
}

// =====================================================================
//  ONLINE
// =====================================================================
const socket = typeof io === 'function' ? io() : null;
let clientId = null;
try { clientId = sessionStorage.getItem('quizClientId'); if (!clientId) { clientId = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('quizClientId', clientId); } } catch (e) { clientId = Math.random().toString(36).slice(2); }
let roomCode = null;
try { roomCode = sessionStorage.getItem('quizRoom_' + CAT); } catch (e) {}
let state = null, clockOffset = 0, lastKey = '';

function saveRoom(code) { roomCode = code; try { code ? sessionStorage.setItem('quizRoom_' + CAT, code) : sessionStorage.removeItem('quizRoom_' + CAT); } catch (e) {} }
function myName() {
    const n = $('qz-name').value.trim();
    if (!n) { $('qz-msg').textContent = 'Önce adını yaz.'; $('qz-name').focus(); return null; }
    try { sessionStorage.setItem('kesisimName', n); } catch (e) {}
    return n;
}
function leaveRoom() {
    if (socket && roomCode) socket.emit('quiz:leave', { code: roomCode });
    saveRoom(null); state = null; mode = null; stopTimer();
}

if (socket) {
    socket.on('connect', () => { if (roomCode) socket.emit('quiz:rejoin', { code: roomCode, clientId }); });
    socket.on('quiz:error', msg => { $('qz-msg').textContent = '⚠️ ' + msg; toast(msg); });
    socket.on('quiz:closed', msg => { saveRoom(null); state = null; if (mode === 'online') { mode = null; show('qz-start'); $('qz-msg').textContent = msg || 'Oda kapandı.'; } });
    socket.on('quiz:state', s => {
        if (s.cat !== CAT) return;
        mode = 'online'; state = s; saveRoom(s.code);
        clockOffset = s.serverNow - Date.now();
        renderOnline();
    });
}

function onlineRows(s) {
    return s.players.map((p, i) => ({
        name: p.name, score: p.score, correct: p.correct, wrong: p.wrong, skipped: p.skipped, you: i === s.you, offline: !p.connected,
        gain: p.lastGain,
        status: s.status === 'question' ? (p.answered ? '✅' : '⏳') : s.status === 'reveal' ? (p.choice === s.answer ? '✔' : p.choice === -1 ? '⏭' : '✘') : '',
    }));
}

function renderOnline() {
    const s = state;
    if (s.status === 'lobby') {
        stopTimer(); showMedia(null); showVisual(null);
        $('qz-lobby-code').textContent = s.code;
        $('qz-lobby-players').innerHTML = s.players.map((p, i) => `<div class="qz-lp ${i === s.you ? 'you' : ''}">${i === s.host ? '👑' : '🙂'} ${esc(p.name)}${i === s.you ? ' (sen)' : ''}${p.connected ? '' : ' <small>(bağlantı yok)</small>'}</div>`).join('');
        const host = s.you === s.host;
        $('qz-startgame').style.display = host ? 'inline-block' : 'none';
        $('qz-startgame').disabled = s.players.length < 2;
        $('qz-lobby-wait').textContent = host ? (s.players.length < 2 ? 'Başlamak için en az 1 arkadaşının katılması gerekiyor.' : `${s.players.length} oyuncu hazır.`) : 'Oda sahibinin oyunu başlatması bekleniyor...';
        return show('qz-lobby');
    }
    if (s.status === 'over') {
        stopTimer(); showMedia(null); showVisual(null);
        const rows = onlineRows(s).map(r => ({ ...r, gain: 0 })).sort((a, b) => b.score - a.score);
        renderBoard($('qz-final'), rows, { rank: true });
        const me = s.players[s.you];
        const top = Math.max(...s.players.map(p => p.score));
        const winners = s.players.filter(p => p.score === top);
        $('qz-result-title').textContent = winners.length > 1 ? 'Berabere!' : (winners[0] === me ? 'Kazandın! 🎉' : `${winners[0].name} kazandı!`);
        $('qz-newbest').style.display = 'none';
        const host = s.you === s.host;
        $('qz-again').style.display = host ? 'inline-block' : 'none';
        $('qz-again-wait').textContent = host ? '' : 'Oda sahibi yeni oyun başlatabilir.';
        show('qz-result');
        if (winners.length === 1 && winners[0] === me && typeof confetti === 'function' && lastKey !== 'over' + s.code) confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
        lastKey = 'over' + s.code;
        return;
    }
    // soru / cevap gösterimi
    show('qz-game');
    const me = s.players[s.you];
    const key = s.qIndex + ':' + s.status;
    $('qz-qno').textContent = s.qIndex + 1;
    $('qz-qtotal').textContent = s.total;
    $('qz-score').textContent = me.score;
    $('qz-next').style.display = 'none';
    if (key !== lastKey) {
        if (s.status === 'question') {
            $('qz-question').textContent = s.question.q;
            renderOptions(s.question.options, i => onlineAnswer(i));
            $('qz-info').textContent = '';
            showMedia(s.question.media, 'clip');
            showVisual(s.question.visual);
            endsAt = s.deadline - clockOffset;
            runTimer(null);
        } else if (s.status === 'reveal') {
            if (!document.querySelector('.qz-option')) renderOptions(s.question.options, () => {});
            $('qz-question').textContent = s.question.q;
            stopTimer();
            $('qz-timer').textContent = '✓'; $('qz-bar-fill').style.width = '0%';
            markOptions(s.answer, me.choice);
            if (s.question.media) showMedia(s.question.media, 'reveal');
            showVisual(s.answerVisual || s.question.visual);
            const head = me.choice === s.answer ? `<b class="ok">✔ Doğru! +${me.lastGain}</b>` : me.choice === -1 ? `<b class="skip">⏭️ Geçildi.</b> Doğru cevap: <b>${esc(s.question.options[s.answer])}</b>` : `<b class="no">✘ Yanlış!</b> Doğru cevap: <b>${esc(s.question.options[s.answer])}</b>`;
            $('qz-info').innerHTML = head + '<br>';
            $('qz-info').insertAdjacentText('beforeend', (s.info || '') + (s.qIndex + 1 < s.total ? '  —  Sıradaki soru geliyor...' : '  —  Sonuçlar geliyor...'));
        }
        lastKey = key;
    }
    if (s.status === 'question') {
        const waiting = me.answered;
        $('qz-skip').style.display = waiting ? 'none' : 'inline-block';
        if (waiting) {
            document.querySelectorAll('.qz-option').forEach(b => { b.disabled = true; });
            $('qz-info').textContent = 'Cevabın alındı. Diğer oyuncular bekleniyor...';
        }
    } else $('qz-skip').style.display = 'none';
    renderBoard($('qz-board'), onlineRows(s));
}
function onlineAnswer(i) {
    if (!state || state.status !== 'question' || state.players[state.you].answered) return;
    document.querySelectorAll('.qz-option').forEach((b, j) => { b.disabled = true; if (j === i) b.classList.add('chosen'); });
    $('qz-skip').style.display = 'none';
    socket.emit('quiz:answer', { code: roomCode, choice: i });
}

// ---------- düğmeler ----------
$('qz-solo').addEventListener('click', startSolo);
$('qz-create').addEventListener('click', () => {
    const name = myName(); if (!name || !socket) return;
    $('qz-msg').textContent = '';
    socket.emit('quiz:create', { cat: CAT, name, clientId });
});
$('qz-join').addEventListener('click', () => {
    const name = myName(); if (!name || !socket) return;
    const code = $('qz-code').value.trim();
    if (!/^\d{4}$/.test(code)) { $('qz-msg').textContent = '4 haneli oda kodunu yaz.'; return; }
    $('qz-msg').textContent = '';
    socket.emit('quiz:join', { code, name, clientId, cat: CAT });
});
$('qz-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('qz-join').click(); });
$('qz-startgame').addEventListener('click', () => socket.emit('quiz:start', { code: roomCode }));
$('qz-lobby-leave').addEventListener('click', () => { leaveRoom(); show('qz-start'); });
$('qz-skip').addEventListener('click', () => { if (mode === 'solo') soloChoose(-1); else onlineAnswer(-1); });
$('qz-next').addEventListener('click', () => { if (mode === 'solo') soloNext(); });
$('qz-again').addEventListener('click', () => { if (mode === 'online') socket.emit('quiz:start', { code: roomCode }); else startSolo(); });
const goHome = () => { leaveRoom(); window.location.href = '/'; };
$('qz-home').addEventListener('click', goHome);
$('qz-home2').addEventListener('click', goHome);
$('qz-quit').addEventListener('click', () => { if (mode === 'online') leaveRoom(); stopTimer(); showMedia(null); showVisual(null); mode = null; show('qz-start'); renderBest(); });
document.addEventListener('keydown', e => {
    if (!$('qz-game').classList.contains('active') || e.target.tagName === 'INPUT') return;
    const k = e.key.toUpperCase();
    const i = 'ABCD'.indexOf(k) >= 0 && k.length === 1 ? 'ABCD'.indexOf(k) : '1234'.indexOf(k);
    if (i >= 0 && k.length === 1) { const b = document.querySelectorAll('.qz-option')[i]; if (b && !b.disabled) b.click(); }
    else if (e.key === 'Enter' && mode === 'solo' && solo.answered) soloNext();
});
