// ÇİZİM: tarayıcı tarafı (oda, çizim alanı, tahmin)
const $ = id => document.getElementById(id);
const socket = io();
const W = 800, H = 600, FLUSH_MS = 40;
const store = { get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch (e) {} } };
let clientId = store.get('cizimClientId');
if (!clientId) { clientId = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('cizimClientId', clientId); }
let code = store.get('cizimRoom'), S = null, offset = 0, turnKey = '';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }
function toast(m, good) { const t = $('cz-toast'); t.textContent = m; t.className = 'cz-toast show' + (good ? ' good' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
const myTurn = () => S && S.drawer === S.you;

// ---------- giriş ----------
$('cz-name').value = store.get('kesisimName') || '';
const invited = new URLSearchParams(location.search).get('oda');
if (/^\d{4}$/.test(invited || '')) { $('cz-code').value = invited; if (code && code !== invited) { code = null; store.set('cizimRoom', null); } }
function myName() { const n = $('cz-name').value.trim(); if (!n) { toast('Önce adını yaz.'); $('cz-name').focus(); return null; } store.set('kesisimName', n); return n; }
function join() {
    const c = $('cz-code').value.trim(); if (!/^\d{4}$/.test(c)) { toast('4 haneli oda kodunu yaz.'); return $('cz-code').focus(); }
    const name = myName(); if (name) socket.emit('ciz:join', { code: c, name, clientId });
}
$('cz-create').onclick = () => { const name = myName(); if (name) socket.emit('ciz:create', { name, clientId }); };
$('cz-join').onclick = join;
$('cz-code').onkeydown = e => { if (e.key === 'Enter') join(); };
$('cz-name').onkeydown = e => { if (e.key === 'Enter') ($('cz-code').value ? join() : $('cz-create').click()); };
$('cz-home').onclick = () => { location.href = 'index.html'; };
function leave() {
    socket.emit('ciz:leave'); reset();
}
function reset() { code = null; S = null; turnKey = ''; store.set('cizimRoom', null); $('cz-log').textContent = ''; history.replaceState(null, '', 'cizim.html'); show('cz-start'); }
$('cz-lobby-leave').onclick = $('cz-end-leave').onclick = leave;
$('cz-quit').onclick = () => { if (confirm('Oyundan çıkılsın mı?')) leave(); };
$('cz-invite').onclick = async () => {
    const url = `${location.origin}/cizim.html?oda=${code}`;
    try { await navigator.clipboard.writeText(url); toast('Link kopyalandı, arkadaşlarına gönder.', true); } catch (e) { prompt('Davet linki:', url); }
};

// ---------- sunucu ----------
socket.on('connect', () => { if (code) socket.emit('ciz:rejoin', { code, clientId }); });
socket.on('ciz:closed', () => { reset(); toast('Oda kapanmış.'); });
socket.on('ciz:error', m => toast(m));
socket.on('disconnect', () => { if (S) toast('Bağlantı koptu, yeniden bağlanılıyor...'); });
socket.on('ciz:state', s => {
    S = s; offset = s.serverNow - Date.now();
    if (code !== s.code) { code = s.code; store.set('cizimRoom', code); }
    render();
});
socket.on('ciz:chat', m => {
    const log = $('cz-log'), low = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const d = el('div', m.kind);
    if (m.name) d.append(el('b', '', m.name + ': '));
    d.append(m.text); log.append(d);
    while (log.children.length > 150) log.firstChild.remove();
    if (low || m.kind === 'yakin') log.scrollTop = log.scrollHeight;
});

function segment(box, values, cur, can, key) {
    box.textContent = '';
    for (const v of values) { const b = el('button', v === cur ? 'on' : '', v); b.disabled = !can; b.onclick = () => socket.emit('ciz:settings', { [key]: v }); box.append(b); }
}
const sorted = () => [...S.players].sort((a, b) => b.score - a.score);
function render() {
    const host = S.host === S.you, n = S.players.filter(p => p.connected).length;
    if (S.status === 'lobby') {
        $('cz-lobby-code').textContent = S.code; $('cz-count').textContent = S.players.length;
        const box = $('cz-lobby-players'); box.textContent = '';
        for (const p of S.players) { const d = el('div', 'cz-lp' + (p.id === S.you ? ' you' : '') + (p.connected ? '' : ' off'), p.name); if (p.id === S.host) d.append(' ', el('small', '', 'kurucu')); box.append(d); }
        segment($('cz-rounds'), [1, 2, 3, 4, 5], S.rounds, host, 'rounds'); segment($('cz-seconds'), [45, 60, 80, 100, 120], S.seconds, host, 'seconds');
        $('cz-begin').style.display = host ? '' : 'none'; $('cz-begin').disabled = n < 2;
        $('cz-lobby-wait').textContent = host ? (n < 2 ? 'Başlamak için en az 2 oyuncu gerekli.' : '') : 'Odayı kuranın başlatması bekleniyor...';
        return show('cz-lobby');
    }
    if (S.status === 'over') {
        const L = sorted(), box = $('cz-final'); box.textContent = '';
        const tie = L.length > 1 && L[0].score === L[1].score;
        $('cz-end-title').textContent = !L[0].score ? 'Oyun Bitti!' : tie ? 'Berabere!' : L[0].id === S.you ? 'Kazandın!' : `${L[0].name} kazandı!`;
        L.forEach(p => { const pos = L.findIndex(x => x.score === p.score) + 1, d = el('div', 'cz-f' + (pos === 1 && p.score ? ' first' : '') + (p.id === S.you ? ' you' : '')); d.append(pos + '.', el('span', '', p.name), el('b', '', p.score)); box.append(d); });
        $('cz-again').style.display = host ? '' : 'none'; $('cz-again').disabled = n < 2;
        $('cz-again-wait').textContent = host ? (n < 2 ? 'Tekrar oynamak için en az 2 oyuncu gerekli.' : '') : 'Kurucunun yeni oyun başlatması bekleniyor...';
        return show('cz-end');
    }
    renderGame(); show('cz-game');
}
$('cz-begin').onclick = $('cz-again').onclick = () => socket.emit('ciz:start');

function renderGame() {
    const mine = myTurn(), me = S.players.find(p => p.id === S.you), ov = $('cz-over');
    const key = S.round + '|' + S.drawer + '|' + S.status;
    $('cz-round').textContent = `Tur ${S.round}/${S.rounds}`;
    const w = $('cz-word'); w.className = '';
    if (S.status === 'choose') { $('cz-word-label').textContent = ''; w.textContent = mine ? 'Sıra sende!' : `Sıra ${S.drawerName} adlı oyuncuda`; }
    else if (S.word) { $('cz-word-label').textContent = S.status === 'reveal' ? 'Kelime' : mine ? 'Bunu çiz' : 'Bildin!'; w.textContent = S.word; }
    else { $('cz-word-label').textContent = `${S.drawerName} çiziyor · ${S.mask.split(' ').map(x => [...x].length).join(' + ')} harf`; w.className = 'mask'; w.textContent = S.mask; }

    const box = $('cz-players'); box.textContent = '';
    sorted().forEach(p => {
        const d = el('div', 'cz-p' + (p.id === S.you ? ' you' : '') + (p.guessed ? ' ok' : '') + (p.id === S.drawer ? ' draws' : '') + (p.connected ? '' : ' off'));
        d.append(el('b', '', p.name), el('span', '', p.score), el('small', '', !p.connected ? 'bağlantısı koptu' : p.id === S.drawer ? 'çiziyor' : p.guessed ? 'bildi' : '')); box.append(d);
    });

    if (S.status === 'choose' || S.status === 'reveal') {
        if (turnKey !== key) {
            ov.textContent = '';
            if (S.status === 'choose') {
                ov.append(el('h2', '', mine ? 'Çizeceğin kelimeyi seç' : `${S.drawerName} kelime seçiyor...`));
                if (mine) { const c = el('div', 'cz-choices'); S.choices.forEach((x, i) => { const b = el('button', '', x); b.onclick = () => socket.emit('ciz:choose', { i }); c.append(b); }); ov.append(c); }
            } else {
                const h = el('h2', '', 'Kelime: '); h.append(el('b', '', S.word)); ov.append(h, el('div', '', S.reason));
                const g = el('div', 'cz-gains');
                [...S.players].sort((a, b) => b.gain - a.gain).forEach(p => { const d = el('div', p.gain ? '' : 'z'); d.append(el('span', '', p.name), el('b', '', '+' + p.gain)); g.append(d); }); ov.append(g);
            }
        }
        ov.classList.add('on');
    } else ov.classList.remove('on');

    const drawing = mine && S.status === 'draw';
    $('cz-tools').classList.toggle('on', drawing); $('cz-canvas').classList.toggle('draw', drawing);
    if (!drawing) endStroke();
    const g = $('cz-guess');
    g.placeholder = S.status !== 'draw' ? 'Mesaj yaz...' : mine ? 'Bilenlere yaz...' : me && me.guessed ? 'Bildin! Bilenlere yaz...' : 'Tahminini yaz...';
    if (turnKey !== key && S.status === 'draw' && !mine && matchMedia('(min-width: 901px)').matches) g.focus();
    turnKey = key;
}
setInterval(() => {
    if (!S || !['choose', 'draw', 'reveal'].includes(S.status)) return;
    const left = Math.max(0, Math.ceil((S.deadline - Date.now() - offset) / 1000));
    $('cz-timer').textContent = left; $('cz-timer').classList.toggle('low', S.status === 'draw' && left <= 10);
}, 200);
$('cz-form').onsubmit = e => { e.preventDefault(); const g = $('cz-guess'), t = g.value.trim(); if (t) socket.emit('ciz:guess', { text: t }); g.value = ''; g.focus(); };

// ---------- çizim alanı ----------
// Resim komut listesidir; herkes aynı komutları aynı 800×600 alanda çizer.
const cv = $('cz-canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
let ops = [];
function blank() { cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, W, H); }
function line(c, w, p, from = 0) {                 // p: [x,y,x,y...]; from: kaçıncı noktadan sonrası
    cx.strokeStyle = cx.fillStyle = c; cx.lineWidth = w; cx.lineCap = cx.lineJoin = 'round';
    if (!from) { cx.beginPath(); cx.arc(p[0], p[1], w / 2, 0, 7); cx.fill(); }
    for (let i = Math.max(2, from); i < p.length; i += 2) { cx.beginPath(); cx.moveTo(p[i - 2], p[i - 1]); cx.lineTo(p[i], p[i + 1]); cx.stroke(); }
}
function fill(c, x, y) {
    const im = cx.getImageData(0, 0, W, H), d = new Uint32Array(im.data.buffer), b = im.data;
    const n = parseInt(c.slice(1), 16), col = (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0;
    const s = (y * W + x) * 4, r0 = b[s], g0 = b[s + 1], b0 = b[s + 2]; if (d[y * W + x] === col) return;
    const seen = new Uint8Array(W * H);
    const ok = i => !seen[i] && Math.abs(b[i * 4] - r0) + Math.abs(b[i * 4 + 1] - g0) + Math.abs(b[i * 4 + 2] - b0) < 110;   // pay: çizgi kenarındaki yumuşatma
    const st = [y * W + x];
    while (st.length) {
        let i = st.pop(); if (!ok(i)) continue;
        const row = Math.floor(i / W) * W; let l = i, r = i;
        while (l > row && ok(l - 1)) l--; while (r < row + W - 1 && ok(r + 1)) r++;
        for (let k = l; k <= r; k++) seen[k] = 1;
        for (const q of [-W, W]) { let run = false; for (let k = l + q; k <= r + q; k++) { if (k < 0 || k >= W * H) break; const o = ok(k); if (o && !run) st.push(k); run = o; } }
    }
    // kenarda ince beyaz çizgi kalmasın: boyanan alan 1 piksel genişler
    for (let i = 0; i < W * H; i++) if (seen[i] === 1) { d[i] = col; const X = i % W; for (const j of [X ? i - 1 : i, X < W - 1 ? i + 1 : i, i - W, i + W]) if (j >= 0 && j < W * H && !seen[j]) { seen[j] = 2; d[j] = col; } }
    cx.putImageData(im, 0, 0);
}
function redraw() { blank(); for (const o of ops) o.t === 'l' ? line(o.c, o.w, o.p) : fill(o.c, o.x, o.y); }
function apply(o) {
    const last = ops[ops.length - 1];
    if (o.t === 'b') { ops.push({ t: 'l', c: o.c, w: o.w, p: [...o.p] }); line(o.c, o.w, o.p); }
    else if (o.t === 'p' && last && last.t === 'l') { const n = last.p.length; last.p.push(...o.p); line(last.c, last.w, last.p, n); }
    else if (o.t === 'f') { ops.push(o); fill(o.c, o.x, o.y); }
    else if (o.t === 'u') { ops.pop(); redraw(); }
    else if (o.t === 'x') { ops = []; blank(); }
}
socket.on('ciz:op', apply);
socket.on('ciz:canvas', ({ ops: o }) => { stroke = null; pend = []; ops = o; redraw(); });
function send(o) { apply(o); socket.emit('ciz:op', o); }
blank();

const COLORS = ['#000000', '#5f6670', '#8a4b1f', '#d3262e', '#f2711c', '#f7c600', '#2f9e44', '#1f9fd6', '#1d3fbb', '#7b2fbf', '#e0529c',
    '#ffffff', '#b9c0ca', '#c98b5a', '#ff8f8f', '#ffb680', '#fff08a', '#96df8f', '#9fe3ff', '#8fa8ff', '#cfa3f5', '#ffc9dd'];
const NAMES = ['Siyah', 'Koyu gri', 'Kahverengi', 'Kırmızı', 'Turuncu', 'Sarı', 'Yeşil', 'Açık mavi', 'Lacivert', 'Mor', 'Pembe', 'Beyaz', 'Gri', 'Açık kahve', 'Açık kırmızı', 'Açık turuncu', 'Açık sarı', 'Açık yeşil', 'Buz mavisi', 'Mavi', 'Açık mor', 'Açık pembe'];
let col = COLORS[0], size = 8, tool = 'pen', stroke = null, pend = [];
function paintTools() {
    [...$('cz-colors').children].forEach((b, i) => b.classList.toggle('on', COLORS[i] === col && tool !== 'erase'));
    [...$('cz-sizes').children].forEach(b => b.classList.toggle('on', +b.dataset.s === size));
    for (const t of ['pen', 'fill', 'erase']) $('cz-' + t).classList.toggle('on', t === tool);
}
COLORS.forEach((c, i) => { const b = el('button'); b.style.backgroundColor = c; b.style.setProperty('--c', c); b.title = NAMES[i]; b.setAttribute('aria-label', NAMES[i]); b.onclick = () => { col = c; if (tool === 'erase') tool = 'pen'; paintTools(); }; $('cz-colors').append(b); });
[4, 8, 18, 36].forEach((s, k) => { const b = el('button'); b.dataset.s = s; b.setAttribute('aria-label', `Kalınlık ${k + 1}`); const i = el('i'); i.style.width = i.style.height = [5, 9, 15, 23][k] + 'px'; b.append(i); b.onclick = () => { size = s; paintTools(); }; $('cz-sizes').append(b); });
for (const t of ['pen', 'fill', 'erase']) $('cz-' + t).onclick = () => { tool = t; paintTools(); };
$('cz-undo').onclick = () => { if (ops.length) send({ t: 'u' }); };
$('cz-clear').onclick = () => { if (ops.length) send({ t: 'x' }); };
paintTools();

const canDraw = () => myTurn() && S.status === 'draw';
function at(e) { const r = cv.getBoundingClientRect(); const c = (v, m) => Math.max(0, Math.min(m, Math.round(v))); return [c((e.clientX - r.left) / r.width * W, W), c((e.clientY - r.top) / r.height * H, H)]; }
function flush() { if (pend.length) { socket.emit('ciz:op', { t: 'p', p: pend }); pend = []; } }
function endStroke() { if (stroke !== null) { flush(); stroke = null; } }
setInterval(flush, FLUSH_MS);
cv.addEventListener('pointerdown', e => {
    if (!canDraw() || stroke !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); const [x, y] = at(e);
    if (tool === 'fill') return send({ t: 'f', c: col, x: Math.min(x, W - 1), y: Math.min(y, H - 1) });
    stroke = e.pointerId; try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    send({ t: 'b', c: tool === 'erase' ? '#ffffff' : col, w: size, p: [x, y] });
});
cv.addEventListener('pointermove', e => {
    if (e.pointerId !== stroke || !canDraw()) return;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : []; const last = ops[ops.length - 1];
    for (const q of list.length ? list : [e]) {
        const [x, y] = at(q), n = last.p.length;
        if (Math.abs(x - last.p[n - 2]) + Math.abs(y - last.p[n - 1]) < 2) continue;
        apply({ t: 'p', p: [x, y] }); pend.push(x, y); if (pend.length >= 300) flush();
    }
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cv.addEventListener(ev, e => { if (e.pointerId === stroke) endStroke(); });
document.addEventListener('keydown', e => { if (canDraw() && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.target.tagName !== 'INPUT') { e.preventDefault(); $('cz-undo').click(); } });
