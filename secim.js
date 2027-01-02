// =====================================================================
//  SEÇİM — "Dünya Kupası" usulü seçim turnuvaları
//   - secim-listesi.csv: turnuvalar (slug, başlık, emoji, dosya)
//   - her turnuvanın dosyası: id, ad, emoji, gorsel, gorsel_kaynak
//   - oyun tarayıcıda oynanır; bitince sonuç (tüm eşleşmeler) sunucuya
//     gönderilir, sunucu ağacın geçerli olduğunu kontrol edip
//     istatistiğe ekler:
//       şampiyonluk oranı = şampiyon olduğu oyun / toplam oyun
//       kazanma oranı     = kazandığı eşleşme / girdiği eşleşme
//   - istatistik GitHub'da "istatistik" dalında secim.json'da tutulur
// =====================================================================
const fs = require('fs');
const path = require('path');
const express = require('express');
const createStore = require('./github-store');

const SIZES = [4, 8, 16, 32, 64, 128];
const FLUSH_MS = 2 * 60 * 1000;

function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
        else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    const head = rows.shift() || [];
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

function loadTournaments(dir) {
    const read = f => { try { return parseCSV(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return []; } };
    const out = new Map();
    for (const t of read('secim-listesi.csv')) {
        if (!t.slug || !/^[a-z0-9-]+$/.test(t.slug)) continue;
        // fotoğrafı olmayan seçenek oyuna girmez
        const hasImg = r => /^(https:\/\/|\/bayraklar\/[a-z]+\.svg$|\/secim-resim\/[a-z0-9\/-]+\.webp$)/.test(r.gorsel || '');
        const items = read(t.dosya).filter(r => r.id && r.ad && hasImg(r)).map(r => ({
            id: r.id, name: r.ad, sub: r.alt || '', image: r.gorsel, credit: r.gorsel_kaynak || '',
            fit: /^logo(-beyaz)?$/.test(r.odak || '') ? r.odak : /openfoodfacts/.test(r.gorsel) || r.odak === 'sigdir' ? 'contain' : 'cover',   // ürün fotoğrafı: kesmeden, beyaz zeminde
            image2: /^https:\/\//.test(r.gorsel2 || '') ? r.gorsel2 : '',   // ikili kart: ikinci fotoğraf (yan yana)
            fit2: /openfoodfacts/.test(r.gorsel2 || '') ? 'contain' : 'cover',
            focus2: r.gorsel2 && /\|/.test(r.odak || '') ? r.odak.split('|').map(o => (/^\s*(\d{1,3}) (\d{1,3}) ([1-4](?:\.\d+)?)\s*$/.exec(o) || []).slice(1).map(Number)) : null,   // "x y kat|x y kat": yan yana iki fotoğrafın ayrı kadrajı
            cover: t.stil === 'kapak',   // oyun kapağı: kart 7:4
            full: t.stil === 'tam',   // meme: telefonda da resmin tamamı görünür (altındaki yazı kesilmesin)
            text: t.stil === 'yazi',   // yazı kartı: seçenek resmin içinde yazar, altta tekrar yazılmaz
            wide: t.stil === 'genis',   // yatay fotoğraflar (araba, ilçe): kart 8:5, kenarlar kesilmesin
            zoom: (/^(\d{1,3}) (\d{1,3}) ([1-4](?:\.\d+)?)$/.exec(r.odak || '') || []).slice(1).map(Number),   // "x y kat": uzaktan çekilmiş kişiye yakınlaştır
            pos: /^\d{1,3}$/.test(r.odak || '') ? Math.min(100, +r.odak) : null,   // kişi fotoğrafı: kart kırpınca yüz görünsün (dikey %)
        }));
        if (items.length < 4) continue;
        out.set(t.slug, { slug: t.slug, title: t.baslik || t.slug, emoji: t.emoji || '🏆', desc: t.aciklama || '', items,
            sizes: SIZES.filter(s => s <= items.length) });
    }
    return out;
}

// Gönderilen ağacın gerçekten oynanmış bir turnuva olup olmadığı
// matches: [[kazanan, kaybeden], ...] oynanma sırasıyla; size: 8/16/32...
function validate(t, size, matches) {
    if (!t.sizes.includes(size) || !Array.isArray(matches) || matches.length !== size - 1) return 'Geçersiz tur sayısı';
    const ids = new Set(t.items.map(i => i.id));
    for (const m of matches) if (!Array.isArray(m) || m.length !== 2 || !ids.has(m[0]) || !ids.has(m[1]) || m[0] === m[1]) return 'Geçersiz eşleşme';
    // turlar: size/2, size/4, ... 1 eşleşme
    let alive = null, k = 0;
    for (let n = size / 2; n >= 1; n /= 2) {
        const round = matches.slice(k, k + n); k += n;
        const players = round.flat();
        if (new Set(players).size !== players.length) return 'Aynı seçenek bir turda iki kez';
        if (alive) { if (players.length !== alive.size || players.some(p => !alive.has(p))) return 'Tur kazananları uyuşmuyor'; }
        alive = new Set(round.map(m => m[0]));
    }
    return null;
}

module.exports = function attachSecim(app, dir = __dirname) {
    const T = loadTournaments(dir);
    const store = createStore({ branch: 'istatistik', file: 'secim.json' });
    let stats = {};   // slug → { plays, items: { id: { c: şampiyonluk, w: galibiyet, m: maç } } }
    let dirty = false, loaded = false;
    store.load().then(s => { if (s && typeof s === 'object') stats = mergeStats(s, stats); loaded = true; console.log(`🏆 Seçim: ${T.size} turnuva, istatistik ${store.enabled ? 'GitHub' : 'bellekte'}`); });
    // açılışta okuma bitmeden gelen sonuçlar kaybolmasın
    function mergeStats(base, extra) {
        for (const [slug, s] of Object.entries(extra)) {
            const b = base[slug] || (base[slug] = { plays: 0, items: {} });
            b.plays += s.plays;
            for (const [id, v] of Object.entries(s.items)) { const x = b.items[id] || (b.items[id] = { c: 0, w: 0, m: 0 }); x.c += v.c; x.w += v.w; x.m += v.m; }
        }
        return base;
    }
    setInterval(() => {
        if (!dirty || !loaded || !store.enabled) return;
        dirty = false;
        store.save(stats, 'Seçim istatistikleri').then(r => { if (!r.persisted) dirty = true; });
    }, FLUSH_MS).unref();

    function ranking(slug) {
        const t = T.get(slug), s = stats[slug] || { plays: 0, items: {} };
        const rows = t.items.map(i => {
            const v = s.items[i.id] || { c: 0, w: 0, m: 0 };
            return { id: i.id, champ: s.plays ? v.c / s.plays : 0, win: v.m ? v.w / v.m : 0, champs: v.c, matches: v.m };
        });
        rows.sort((a, b) => b.champ - a.champ || b.win - a.win || b.matches - a.matches);
        return { plays: s.plays, rows };
    }

    // kötüye kullanım sınırı: IP başına 10 dakikada 20 sonuç
    const hits = new Map();
    setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

    app.get('/api/secim', (req, res) => {
        res.json([...T.values()].map(t => ({ slug: t.slug, title: t.title, emoji: t.emoji, desc: t.desc, count: t.items.length,
            plays: (stats[t.slug] || {}).plays || 0, cover: t.items.filter(i => i.image).slice(0, 2).map(i => i.image) })));
    });
    app.get('/api/secim/:slug', (req, res) => {
        const t = T.get(req.params.slug);
        if (!t) return res.status(404).json({ error: 'Turnuva bulunamadı' });
        res.json({ slug: t.slug, title: t.title, emoji: t.emoji, desc: t.desc, sizes: t.sizes, items: t.items });
    });
    app.get('/api/secim/:slug/siralama', (req, res) => {
        if (!T.has(req.params.slug)) return res.status(404).json({ error: 'Turnuva bulunamadı' });
        res.json(ranking(req.params.slug));
    });
    app.post('/api/secim/:slug/sonuc', express.json({ limit: '20kb' }), (req, res) => {
        const t = T.get(req.params.slug);
        if (!t) return res.status(404).json({ error: 'Turnuva bulunamadı' });
        const ip = req.ip || 'x', n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
        const size = +(req.body && req.body.size), matches = req.body && req.body.matches;
        const err = validate(t, size, matches);
        if (err) return res.status(400).json({ error: err });
        if (n <= 20) {
            const s = stats[t.slug] || (stats[t.slug] = { plays: 0, items: {} });
            s.plays++;
            const get = id => s.items[id] || (s.items[id] = { c: 0, w: 0, m: 0 });
            for (const [w, l] of matches) { get(w).w++; get(w).m++; get(l).m++; }
            get(matches[matches.length - 1][0]).c++;
            dirty = true;
        }
        res.json(ranking(t.slug));
    });
    return { T, stats: () => stats };
};
module.exports.validate = validate;
module.exports.loadTournaments = loadTournaments;
