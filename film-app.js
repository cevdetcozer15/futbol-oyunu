// FİLM bilgi yarışması (tek oyunculu): sorular sunucudan, cevap kontrolü burada
const $ = id => document.getElementById(id);
const QUESTION_TIME = 20;
let questions = [], idx = 0, score = 0, correct = 0, timer = null, endsAt = 0, answered = false;

function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    $(id).classList.add('active');
    window.scrollTo(0, 0);
}
const bestScore = () => { try { return parseInt(localStorage.getItem('filmBest') || '0', 10); } catch (e) { return 0; } };
function renderBest() { const b = bestScore(); $('film-best').textContent = b ? `🏅 En iyi skorun: ${b} puan` : ''; }
renderBest();

async function start() {
    $('film-start-msg').textContent = 'Sorular hazırlanıyor...';
    $('film-play').disabled = true; $('film-again').disabled = true;
    try {
        const res = await fetch('/api/film/quiz?n=10', { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.questions || !data.questions.length) throw new Error(data.error || 'Sorular alınamadı.');
        questions = data.questions; idx = 0; score = 0; correct = 0;
        $('film-qtotal').textContent = questions.length;
        $('film-score').textContent = '0';
        $('film-start-msg').textContent = '';
        show('film-game');
        ask();
    } catch (e) {
        $('film-start-msg').textContent = '⚠️ ' + (e.message || 'Bağlantı hatası, tekrar dene.');
        show('film-start');
    } finally { $('film-play').disabled = false; $('film-again').disabled = false; }
}

function ask() {
    const q = questions[idx];
    answered = false;
    $('film-qno').textContent = idx + 1;
    $('film-question').textContent = q.q;
    $('film-info').textContent = '';
    $('film-next').style.display = 'none';
    const box = $('film-options'); box.innerHTML = '';
    q.options.forEach((opt, i) => {
        const b = document.createElement('button');
        b.className = 'film-option';
        b.innerHTML = `<span class="film-letter">${'ABCD'[i]}</span><span class="film-opt-text"></span>`;
        b.querySelector('.film-opt-text').textContent = opt;
        b.addEventListener('click', () => choose(i));
        box.appendChild(b);
    });
    endsAt = Date.now() + QUESTION_TIME * 1000;
    clearInterval(timer);
    tick(); timer = setInterval(tick, 200);
}

function tick() {
    const left = Math.max(0, endsAt - Date.now());
    const sec = Math.ceil(left / 1000);
    $('film-timer').textContent = sec;
    $('film-timer').classList.toggle('low', sec <= 5);
    $('film-bar-fill').style.width = (left / (QUESTION_TIME * 1000) * 100) + '%';
    if (left <= 0 && !answered) choose(-1);
}

function choose(i) {
    if (answered) return;
    answered = true;
    clearInterval(timer);
    const q = questions[idx];
    const left = Math.max(0, (endsAt - Date.now()) / 1000);
    const buttons = [...document.querySelectorAll('.film-option')];
    buttons.forEach((b, j) => {
        b.disabled = true;
        if (j === q.answer) b.classList.add('right');
        else if (j === i) b.classList.add('wrong');
    });
    if (i === q.answer) {
        correct++;
        const gained = 100 + Math.round(left * 5); // hızlı cevap bonusu (en çok +100)
        score += gained;
        $('film-score').textContent = score;
        $('film-info').innerHTML = `<b class="ok">✔ Doğru! +${gained}</b><br>`;
    } else {
        $('film-info').innerHTML = `<b class="no">${i === -1 ? '⏰ Süre doldu!' : '✘ Yanlış!'}</b> Doğru cevap: <b>${escapeHtml(q.options[q.answer])}</b><br>`;
    }
    $('film-info').insertAdjacentText('beforeend', q.info || '');
    $('film-next').textContent = idx + 1 < questions.length ? 'Sonraki ➡️' : 'Sonucu Gör 🏁';
    $('film-next').style.display = 'inline-block';
}

function next() {
    idx++;
    if (idx < questions.length) return ask();
    // sonuç
    const best = bestScore();
    const isBest = score > best;
    if (isBest) { try { localStorage.setItem('filmBest', String(score)); } catch (e) {} }
    $('film-correct').textContent = correct;
    $('film-total').textContent = questions.length;
    $('film-points').textContent = score;
    $('film-newbest').style.display = isBest && score > 0 ? 'block' : 'none';
    const ratio = correct / questions.length;
    $('film-result-title').textContent = ratio === 1 ? 'Kusursuz! 🍿' : ratio >= 0.7 ? 'Harika!' : ratio >= 0.4 ? 'Fena değil!' : 'Bir dahaki sefere!';
    show('film-result');
    renderBest();
    if (ratio >= 0.7 && typeof confetti === 'function') confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const home = () => { clearInterval(timer); window.location.href = '/'; };

$('film-play').addEventListener('click', start);
$('film-again').addEventListener('click', start);
$('film-next').addEventListener('click', next);
$('film-home').addEventListener('click', home);
$('film-home2').addEventListener('click', home);
$('film-quit').addEventListener('click', () => { clearInterval(timer); show('film-start'); });
document.addEventListener('keydown', e => {
    if (!$('film-game').classList.contains('active')) return;
    const k = e.key.toUpperCase();
    if (!answered && 'ABCD1234'.includes(k) && k) { const i = 'ABCD'.includes(k) ? 'ABCD'.indexOf(k) : parseInt(k, 10) - 1; if (questions[idx].options[i] !== undefined) choose(i); }
    else if (answered && e.key === 'Enter') next();
});
