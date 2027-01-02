// =====================================================================
//  SEÇİM — dünya kupası usulü seçim turnuvası (tarayıcı tarafı)
//  Oyun tamamen tarayıcıda oynanır; bitince tüm eşleşmeler sunucuya
//  gönderilir ve genel sıralama (şampiyonluk / kazanma oranı) güncellenir.
// =====================================================================
const $ = id => document.getElementById(id);
const screens = ['sc-list', 'sc-setup', 'sc-play', 'sc-win', 'sc-rank'];
function show(id) { screens.forEach(s => $(s).classList.toggle('active', s === id)); window.scrollTo(0, 0); }
function toast(msg) { const t = $('sc-toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500); }
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pct = x => (x * 100).toFixed(1).replace('.0', '') + '%';
const roundName = n => (n === 2 ? 'Final' : n === 4 ? 'Yarı Final' : n === 8 ? 'Çeyrek Final' : `Son ${n}`);
async function api(url, opts) { const r = await fetch(url, opts); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Bağlantı hatası'); return j; }

let T = null;        // seçili turnuva
let byId = new Map();
let size = 16;
let G = null;        // oyun durumu: { alive, next, i, matches, history }
let rankFrom = 'sc-setup';

// ---------- yedek kart (fotoğraf açılmazsa) ----------
const PALETTES = [['#7b1e3a', '#1b0b14'], ['#0f4c75', '#08121f'], ['#5b2a86', '#140a22'], ['#8a5a00', '#1d1203'], ['#1f6f50', '#061a12'],
    ['#9b2226', '#1a0506'], ['#2b4162', '#0b1320'], ['#6a4c93', '#160f22'], ['#b5651d', '#1f1006'], ['#22577a', '#06151f'], ['#7f2a5e', '#1a0713'], ['#3d5a40', '#0c140d']];
function hashStr(s) { let h = 0; for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h; }
function posterInto(el, item) {
    const [a, b] = PALETTES[hashStr(item.name) % PALETTES.length];
    el.style.background = `radial-gradient(circle at 30% 20%, rgba(255,255,255,.22), transparent 55%), linear-gradient(160deg, ${a}, ${b})`;
    const t = document.createElement('div'); t.className = 'sc-ptitle'; t.textContent = item.name;
    t.style.fontSize = item.name.length > 26 ? '1.15rem' : item.name.length > 16 ? '1.45rem' : '1.9rem';
    const tag = document.createElement('div'); tag.className = 'sc-ptag'; tag.textContent = item.sub || '';
    el.append(tag, t);
}
// ---------- kart çizimi (fotoğraf ya da afiş kartı + ad) ----------
function zoomInto(img, [x, y, k]) { img.style.objectPosition = img.style.transformOrigin = `${x}% ${y}%`; img.style.transform = `scale(${k})`; }
function fillCard(el, item, big = false) {
    el.textContent = ''; el.classList.remove('has-poster');
    const media = document.createElement('div'); media.className = 'sc-media';
    // fotoğraf yoksa ya da açılmazsa: afiş tarzı kart (renk addan türetilir)
    const poster = () => { media.textContent = ''; media.className = 'sc-media sc-poster'; posterInto(media, item); el.classList.add('has-poster'); };
    if (item.fit === 'contain') media.classList.add('contain');
    if (/^logo/.test(item.fit)) media.classList.add('contain', 'logo', item.fit);   // yalnızca logosu olan oyun: koyu zemin
    if (item.wide) media.classList.add('genis');
    if (item.cover) media.classList.add('kapak');
    if (item.full) media.classList.add('tam');
    if (item.text) media.classList.add('yazili');
    if (item.image && item.image2) {   // ikili: iki fotoğraf yan yana, ortada +
        media.classList.remove('contain'); media.classList.add('ikili');
        for (const [src, fit, zoom] of [[item.image, item.fit, item.focus2 && item.focus2[0]], [item.image2, item.fit2, item.focus2 && item.focus2[1]]]) {
            const half = document.createElement('div'); half.className = 'sc-half' + (fit === 'contain' ? ' contain' : '');
            const img = document.createElement('img'); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onerror = poster; img.src = src;
            if (zoom && zoom.length) zoomInto(img, zoom);
            half.appendChild(img); media.appendChild(half);
        }
        if (!item.focus2) { const plus = document.createElement('span'); plus.className = 'sc-plus'; plus.textContent = '+'; media.appendChild(plus); }
    } else if (item.image) {
        const img = document.createElement('img'); img.alt = item.name; img.referrerPolicy = 'no-referrer'; img.loading = 'eager';
        img.onerror = poster; img.src = item.image; media.appendChild(img);
        if (item.zoom && item.zoom.length) { zoomInto(img, item.zoom); media.classList.add('kisi'); }
        if (item.pos !== null) { img.style.objectPosition = `50% ${item.pos}%`; media.classList.add('kisi'); }
    } else poster();
    const name = document.createElement('div'); name.className = 'sc-name'; name.textContent = item.name;
    if (item.sub) { const sm = document.createElement('small'); sm.className = 'sc-sub'; sm.textContent = item.sub; name.appendChild(sm); }
    el.append(media, name);
    el.classList.toggle('flag', /^\/bayraklar\//.test(item.image));
    el.classList.toggle('yazi', !!item.text);
    if (big) el.classList.add('big');
}

// ---------- 1) liste ----------
async function loadList() {
    const box = $('sc-tournaments'); box.textContent = 'Yükleniyor...';
    try {
        const list = await api('/api/secim');
        box.textContent = '';
        for (const t of list) {
            const b = document.createElement('button'); b.className = 'sc-tcard';
            const cover = document.createElement('div'); cover.className = 'sc-tcover';
            if (t.cover.length) t.cover.forEach(src => { const i = document.createElement('img'); i.src = src; i.alt = ''; i.referrerPolicy = 'no-referrer'; i.onerror = () => i.remove(); cover.appendChild(i); });
            const e = document.createElement('span'); e.className = 'sc-temoji'; e.textContent = t.emoji; cover.appendChild(e);
            const info = document.createElement('div'); info.className = 'sc-tinfo';
            const h = document.createElement('div'); h.className = 'sc-ttitle'; h.textContent = t.title;
            const d = document.createElement('div'); d.className = 'sc-tmeta'; d.textContent = `${t.count} seçenek · ${t.plays.toLocaleString('tr-TR')} oynanma`;
            info.append(h, d); b.append(cover, info);
            b.addEventListener('click', () => openTournament(t.slug));
            box.appendChild(b);
        }
        if (!list.length) box.textContent = 'Henüz turnuva yok.';
    } catch (e) { box.textContent = 'Turnuvalar yüklenemedi: ' + e.message; }
}

// ---------- 2) tur seçimi ----------
async function openTournament(slug, push = true) {
    try { T = await api('/api/secim/' + encodeURIComponent(slug)); } catch (e) { toast(e.message); show('sc-list'); return; }
    byId = new Map(T.items.map(i => [i.id, i]));
    if (push) history.replaceState(null, '', '?t=' + slug);
    $('sc-setup-emoji').textContent = T.emoji;
    $('sc-setup-title').textContent = T.title;
    $('sc-setup-desc').textContent = T.desc;
    const box = $('sc-sizes'); box.textContent = '';
    size = T.sizes.includes(16) ? 16 : T.sizes[T.sizes.length - 1];
    for (const s of T.sizes) {
        const b = document.createElement('button'); b.className = 'sc-size' + (s === size ? ' on' : '');
        b.innerHTML = `<b>${s}</b><small>${s - 1} seçim</small>`;
        b.addEventListener('click', () => { size = s; box.querySelectorAll('.sc-size').forEach(x => x.classList.toggle('on', x === b)); });
        box.appendChild(b);
    }
    show('sc-setup');
}

// ---------- 3) oyun ----------
function startGame() {
    G = { alive: shuffle(T.items.map(i => i.id)).slice(0, size), next: [], i: 0, matches: [], history: [] };
    show('sc-play'); renderMatch();
}
function renderMatch() {
    const n = G.alive.length, done = size - n + G.i / 2;   // oynanan eşleşme sayısı
    $('sc-round').textContent = roundName(n);
    $('sc-count').textContent = n === 2 ? '' : `${G.i / 2 + 1} / ${n / 2}`;
    $('sc-bar-fill').style.width = (done / (size - 1) * 100) + '%';
    $('sc-undo').disabled = !G.history.length;
    const a = byId.get(G.alive[G.i]), b = byId.get(G.alive[G.i + 1]);
    for (const [el, it] of [[$('sc-a'), a], [$('sc-b'), b]]) { el.className = 'sc-card'; el.disabled = false; fillCard(el, it); }
    $('sc-match').classList.remove('anim'); void $('sc-match').offsetWidth; $('sc-match').classList.add('anim');
    // bir sonraki eşleşmenin görsellerini önceden yükle
    [G.alive[G.i + 2], G.alive[G.i + 3]].forEach(id => { const it = byId.get(id); if (it) [it.image, it.image2].forEach(src => { if (src) { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.src = src; } }); });
}
function choose(side) {
    if (!G || $('sc-a').disabled) return;
    const w = G.alive[G.i + side], l = G.alive[G.i + 1 - side];
    $('sc-a').disabled = $('sc-b').disabled = true;
    (side === 0 ? $('sc-a') : $('sc-b')).classList.add('picked');
    (side === 0 ? $('sc-b') : $('sc-a')).classList.add('lost');
    G.history.push({ alive: G.alive, next: [...G.next], i: G.i, mlen: G.matches.length });
    G.matches.push([w, l]); G.next.push(w); G.i += 2;
    setTimeout(() => {
        if (G.i >= G.alive.length) { G.alive = G.next; G.next = []; G.i = 0; }
        if (G.alive.length === 1) finish(); else renderMatch();
    }, 420);
}
function undo() {
    const h = G && G.history.pop(); if (!h) return;
    G.alive = h.alive; G.next = h.next; G.i = h.i; G.matches.length = h.mlen;
    renderMatch();
}
$('sc-a').addEventListener('click', () => choose(0));
$('sc-b').addEventListener('click', () => choose(1));
document.addEventListener('keydown', e => {
    if (!$('sc-play').classList.contains('active')) return;
    if (e.key === 'ArrowLeft' || e.key === '1') choose(0);
    else if (e.key === 'ArrowRight' || e.key === '2') choose(1);
    else if (e.key === 'Backspace') undo();
});

// ---------- 4) şampiyon ----------
async function finish() {
    const champ = byId.get(G.alive[0]);
    const champEl = $('sc-champ'); champEl.className = 'sc-card sc-champ'; fillCard(champEl, champ, true);
    // şampiyonun yolu: elediği rakipler (finalden geriye)
    const beaten = G.matches.filter(m => m[0] === champ.id).map(m => byId.get(m[1]).name).reverse();
    $('sc-path').textContent = beaten.length ? 'Elediği rakipler: ' + beaten.join(' · ') : '';
    $('sc-champ-stats').textContent = 'Sonuç kaydediliyor...';
    show('sc-win'); confetti();
    try {
        const r = await api(`/api/secim/${T.slug}/sonuc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ size, matches: G.matches }) });
        const row = r.rows.find(x => x.id === champ.id); const place = r.rows.indexOf(row) + 1;
        $('sc-champ-stats').innerHTML = '';
        const s = document.createElement('div');
        s.innerHTML = `Genel sıralamada <b>${place}.</b> · Şampiyonluk <b>${pct(row.champ)}</b> · Kazanma <b>${pct(row.win)}</b>`;
        $('sc-champ-stats').appendChild(s);
    } catch (e) { $('sc-champ-stats').textContent = 'Sonuç kaydedilemedi: ' + e.message; }
}
function confetti() {
    const box = document.createElement('div'); box.className = 'sc-confetti';
    for (let i = 0; i < 60; i++) { const p = document.createElement('i'); p.style.left = Math.random() * 100 + '%'; p.style.animationDelay = Math.random() * 0.6 + 's';
        p.style.background = ['#f1c40f', '#2ecc71', '#e74c3c', '#3498db', '#fff'][i % 5]; box.appendChild(p); }
    document.body.appendChild(box); setTimeout(() => box.remove(), 3200);
}

// ---------- 5) sıralama ----------
async function showRanking(from) {
    rankFrom = from;
    $('sc-rank-title').textContent = `${T.emoji} ${T.title} — Genel Sıralama`;
    $('sc-rank-sub').textContent = 'Yükleniyor...';
    const tb = $('sc-rank-table'); tb.textContent = '';
    show('sc-rank');
    try {
        const r = await api(`/api/secim/${T.slug}/siralama`);
        $('sc-rank-sub').textContent = r.plays ? `${r.plays.toLocaleString('tr-TR')} oyun · Şampiyonluk: kaç oyunda birinci oldu · Kazanma: girdiği eşleşmelerin kaçını kazandı` : 'Henüz kimse oynamadı. İlk sen oyna!';
        tb.innerHTML = '<tr><th>#</th><th></th><th>Seçenek</th><th>Şampiyonluk</th><th>Kazanma</th></tr>';
        const max = Math.max(...r.rows.map(x => x.champ), 0.0001);
        r.rows.forEach((x, i) => {
            const it = byId.get(x.id); const tr = document.createElement('tr');
            const th = document.createElement('td'); th.className = 'sc-rank-no'; th.textContent = i < 3 && r.plays ? ['🥇', '🥈', '🥉'][i] : i + 1;
            const im = document.createElement('td'); im.className = 'sc-rank-img';
            const zoomed = it.zoom && it.zoom.length;   // küçük resimde de yakınlaştır
            if (it.image2) { const d = document.createElement('div'); d.className = 'sc-rank-pair';
                for (const src of [it.image, it.image2]) { const g = document.createElement('img'); g.src = src; g.alt = ''; g.referrerPolicy = 'no-referrer'; g.loading = 'lazy'; g.onerror = () => g.remove(); d.appendChild(g); }
                im.appendChild(d); }
            else if (it.image) { const img = document.createElement('img'); img.src = it.image; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.loading = 'lazy'; if (it.fit !== 'cover') img.className = 'contain' + (/^logo/.test(it.fit) ? ' logo ' + it.fit : ''); if (it.pos !== null) img.style.objectPosition = `50% ${it.pos}%`; img.onerror = () => img.remove(); if (zoomed) { zoomInto(img, it.zoom); const w = document.createElement('div'); w.className = 'sc-rank-zoom'; w.appendChild(img); im.appendChild(w); } else im.appendChild(img); }
            else { const d = document.createElement('div'); d.className = 'sc-rank-poster'; const [a, b] = PALETTES[hashStr(it.name) % PALETTES.length]; d.style.background = `linear-gradient(160deg, ${a}, ${b})`; d.textContent = it.name.slice(0, 2); im.appendChild(d); }
            const nm = document.createElement('td'); nm.className = 'sc-rank-name'; nm.textContent = it.name;
            const ch = document.createElement('td'); ch.className = 'sc-rank-champ';
            ch.innerHTML = `<div class="sc-rbar"><span style="width:${x.champ / max * 100}%"></span></div><b>${pct(x.champ)}</b>`;
            const wn = document.createElement('td'); wn.className = 'sc-rank-win'; wn.textContent = x.matches ? pct(x.win) : '–';
            tr.append(th, im, nm, ch, wn); tb.appendChild(tr);
        });
    } catch (e) { $('sc-rank-sub').textContent = 'Sıralama yüklenemedi: ' + e.message; }
}

// ---------- düğmeler ----------
$('sc-home').addEventListener('click', () => { location.href = 'index.html'; });
$('sc-back-list').addEventListener('click', () => { history.replaceState(null, '', 'secim.html'); show('sc-list'); loadList(); });
$('sc-to-list').addEventListener('click', () => { history.replaceState(null, '', 'secim.html'); show('sc-list'); loadList(); });
$('sc-start').addEventListener('click', startGame);
$('sc-again').addEventListener('click', () => openTournament(T.slug, false));
$('sc-undo').addEventListener('click', undo);
$('sc-quit').addEventListener('click', () => { if (confirm('Turnuvadan çıkılsın mı?')) openTournament(T.slug, false); });
$('sc-show-rank').addEventListener('click', () => showRanking('sc-setup'));
$('sc-rank-btn').addEventListener('click', () => showRanking('sc-win'));
$('sc-rank-back').addEventListener('click', () => show(rankFrom));
$('sc-rank-play').addEventListener('click', () => openTournament(T.slug, false));
$('sc-share').addEventListener('click', async () => {
    const champ = G && byId.get(G.alive[0]);
    const text = `${T.title}: benim şampiyonum ${champ ? champ.name : ''}! Sen de seç 👉`;
    const url = location.origin + '/secim.html?t=' + T.slug;
    try { if (navigator.share) { await navigator.share({ title: T.title, text, url }); return; } } catch (e) { return; }
    try { await navigator.clipboard.writeText(text + ' ' + url); toast('Bağlantı kopyalandı!'); } catch (e) { toast(url); }
});

// ?t=icecek ile doğrudan turnuva açılır
const startSlug = new URLSearchParams(location.search).get('t');
if (startSlug) openTournament(startSlug, false); else loadList();
