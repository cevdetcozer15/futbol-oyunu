// MEME kesme ekranı: sahnede repliğin kesileceği saniyeyi işaretle, şıkları yaz, kaydet
const $ = id => document.getElementById(id);
let key = '';
try { key = sessionStorage.getItem('editorKey') || ''; } catch (e) {}
let items = [], current = null, cut = null, player = null, playerReady = false, stopAt = null;

function toast(msg, ok = true) {
    const t = $('ke-toast'); t.textContent = msg; t.className = 'ke-toast show ' + (ok ? 'ok' : 'err');
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = 'ke-toast'; }, 3500);
}
async function api(url, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', 'x-editor-key': key, ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Hata: ' + res.status);
    return data;
}

// ---------- giriş ----------
async function login() {
    key = $('ke-pass').value || key;
    $('ke-login-msg').textContent = '';
    try {
        const data = await api('/api/editor/items');
        try { sessionStorage.setItem('editorKey', key); } catch (e) {}
        items = data.items;
        $('ke-login').style.display = 'none';
        $('ke-main').style.display = 'block';
        if (!data.persistent) {
            $('ke-warn').style.display = 'block';
            $('ke-warn').textContent = '⚠️ Kayıtlar şu an kalıcı değil: Render\'a GITHUB_TOKEN eklenmeden, site yeniden başladığında kesmeler kaybolur.';
        }
        renderList();
    } catch (e) {
        $('ke-login-msg').textContent = e.message;
        try { sessionStorage.removeItem('editorKey'); } catch (er) {}
    }
}
$('ke-login-btn').addEventListener('click', login);
$('ke-pass').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
if (key) login();

// ---------- liste ----------
function renderList(selectId) {
    const done = items.filter(i => i.cut).length;
    $('ke-progress').textContent = `${done}/${items.length} kesildi`;
    const f = $('ke-filter').value;
    const list = items.filter(i => f === 'all' || (f === 'done' ? i.cut : !i.cut));
    // öneri olanlar önce
    list.sort((a, b) => (!!b.suggestion - !!a.suggestion));
    $('ke-select').innerHTML = list.map(i => `<option value="${i.id}">${i.cut ? '✅' : i.suggestion ? '💡' : '⬜'} ${i.name}${i.scene ? ' — ' + i.scene : ''}</option>`).join('');
    if (!list.length) { $('ke-select').innerHTML = '<option>(bu listede sahne yok)</option>'; return; }
    const id = selectId && list.some(i => i.id === selectId) ? selectId : list[0].id;
    $('ke-select').value = id;
    open(id);
}
$('ke-filter').addEventListener('change', () => renderList());
$('ke-select').addEventListener('change', () => open($('ke-select').value));

function open(id) {
    current = items.find(i => i.id === id);
    if (!current) return;
    const c = current.cut, s = current.suggestion;
    $('ke-name').textContent = current.name;
    $('ke-scene').textContent = current.scene ? '— ' + current.scene : '';
    $('ke-hint').innerHTML = s && s.ipucu ? `💡 Aranan replik: <b></b>` : (current.ytTitle ? `YouTube: <i></i>` : '');
    if (s && s.ipucu) $('ke-hint').querySelector('b').textContent = s.ipucu;
    else if (current.ytTitle) $('ke-hint').querySelector('i').textContent = current.ytTitle;
    cut = c ? c.cut : null;
    $('ke-cut').textContent = cut === null ? '—' : cut.toFixed(1) + ' sn';
    $('ke-answer').value = c ? c.answer : (s ? s.cevap : '');
    const wr = c ? c.wrongs : (s ? s.yanlislar : []);
    document.querySelectorAll('.ke-wrong').forEach((el, i) => { el.value = wr[i] || ''; });
    $('ke-remove').style.display = c ? 'block' : 'none';
    if (playerReady) { stopAt = null; player.cueVideoById({ videoId: current.youtube, startSeconds: current.start || 0 }); }
}

// ---------- oynatıcı ----------
window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player('ke-player', {
        width: '100%', height: '100%',
        playerVars: { controls: 1, rel: 0, playsinline: 1, modestbranding: 1 },
        events: {
            onReady: () => { playerReady = true; if (current) open(current.id); },
            onStateChange: e => { $('ke-play').textContent = e.data === 1 ? '⏸' : '▶️'; },
            onError: () => toast('Bu video açılamıyor.', false),
        },
    });
};
setInterval(() => {
    if (!playerReady || !player.getCurrentTime) return;
    const t = player.getCurrentTime();
    $('ke-now').textContent = t.toFixed(1);
    if (stopAt !== null && t >= stopAt) { player.pauseVideo(); stopAt = null; }
}, 80);
$('ke-play').addEventListener('click', () => { if (!playerReady) return; stopAt = null; player.getPlayerState() === 1 ? player.pauseVideo() : player.playVideo(); });
document.querySelectorAll('[data-seek]').forEach(b => b.addEventListener('click', () => {
    if (!playerReady) return;
    player.seekTo(Math.max(0, player.getCurrentTime() + parseFloat(b.dataset.seek)), true);
}));
$('ke-mark').addEventListener('click', () => {
    if (!playerReady) return;
    cut = Math.round(player.getCurrentTime() * 10) / 10;
    player.pauseVideo();
    $('ke-cut').textContent = cut.toFixed(1) + ' sn';
    toast(`✂️ ${cut.toFixed(1)}. saniyede kesildi. Önizle ile kontrol et.`);
});
$('ke-preview').addEventListener('click', () => {
    if (!playerReady || !current) return;
    if (cut === null) return toast('Önce kesme noktasını işaretle.', false);
    // Oyundaki gibi: sahne başından oynar, kesme noktasında durur
    stopAt = cut;
    player.seekTo(current.start || 0, true);
    player.playVideo();
});

// ---------- kaydet ----------
async function save(remove = false) {
    if (!current) return;
    const body = remove ? { id: current.id, remove: true } : {
        id: current.id, cut,
        answer: $('ke-answer').value,
        wrongs: [...document.querySelectorAll('.ke-wrong')].map(el => el.value),
    };
    $('ke-save').disabled = true;
    try {
        const r = await api('/api/editor/save', { method: 'POST', body: JSON.stringify(body) });
        current.cut = remove ? null : { cut, answer: body.answer.trim(), wrongs: body.wrongs.map(w => w.trim()) };
        if (r.persisted) toast(remove ? '🗑️ Silindi ve kaydedildi.' : '💾 Kaydedildi! Oyunda hemen görünür.');
        else toast('Kaydedildi ama kalıcı değil: ' + (r.reason || ''), false);
        renderList(current.id);
    } catch (e) { toast(e.message, false); }
    finally { $('ke-save').disabled = false; }
}
$('ke-save').addEventListener('click', () => save(false));
$('ke-remove').addEventListener('click', () => { if (confirm('Bu sahnenin kesmesi silinsin mi?')) save(true); });
$('ke-next').addEventListener('click', () => {
    const opts = [...$('ke-select').options];
    const i = opts.findIndex(o => o.value === (current && current.id));
    const next = opts[(i + 1) % opts.length];
    if (next) { $('ke-select').value = next.value; open(next.value); }
});
