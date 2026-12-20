// =====================================================================
//  MEME kesme ekranı (kesme.html) — "Devamı ne?" soruları
//  Kesme noktaları GitHub'da ayrı bir dalda (kesimler) replikler.json'a
//  yazılır; Render yalnızca main dalını izlediği için kayıtta site
//  yeniden başlamaz. Oyun açılışta ve 10 dakikada bir bu dosyayı okur.
//
//  Render ortam değişkenleri:
//    EDITOR_PASSWORD  kesme ekranının şifresi (yoksa ekran kapalıdır)
//    GITHUB_TOKEN     repo'ya yazma izni olan anahtar (yoksa kayıt kalıcı olmaz)
//    GITHUB_REPO      (isteğe bağlı) varsayılan cevdetcozer15/futbol-oyunu
// =====================================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const REPO = process.env.GITHUB_REPO || 'cevdetcozer15/futbol-oyunu';
const BRANCH = 'kesimler';
const FILE = 'replikler.json';
const RAW_URL = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${FILE}`;
const API_URL = `https://api.github.com/repos/${REPO}/contents/${FILE}`;

module.exports = function attachEditor(app, DATA, dir = __dirname) {
    const PASSWORD = process.env.EDITOR_PASSWORD || '';
    const TOKEN = process.env.GITHUB_TOKEN || '';
    app.set('trust proxy', 1);   // Render arkasında gerçek IP (şifre deneme sınırı için)
    DATA.cuts = DATA.cuts || new Map();

    let suggestions = {};
    try { suggestions = JSON.parse(fs.readFileSync(path.join(dir, 'replik-onerileri.json'), 'utf8')); } catch (e) {}

    const fromJSON = obj => {
        const m = new Map();
        for (const it of (obj && obj.items) || []) {
            if (it && it.id && typeof it.cut === 'number' && it.answer && Array.isArray(it.wrongs) && it.wrongs.length >= 3) m.set(it.id, it);
        }
        return m;
    };
    const toJSON = () => JSON.stringify({ updated: new Date().toISOString(), items: [...DATA.cuts.values()] }, null, 2) + '\n';

    // ---------- yükleme ----------
    let dirty = false;
    async function load() {
        if (dirty) return;
        try {
            const res = await fetch(RAW_URL + '?t=' + Date.now(), { headers: { 'Cache-Control': 'no-cache' } });
            if (res.ok) { DATA.cuts = fromJSON(await res.json()); console.log(`✂️  Kesilmiş sahne: ${DATA.cuts.size} (GitHub)`); return; }
        } catch (e) {}
        try {
            DATA.cuts = fromJSON(JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')));
            console.log(`✂️  Kesilmiş sahne: ${DATA.cuts.size} (yerel dosya)`);
        } catch (e) {}
    }
    load();
    setInterval(load, 10 * 60 * 1000).unref();

    // ---------- GitHub'a yazma (sırayla, çakışmasın) ----------
    let sha = null, queue = Promise.resolve();
    const gh = (url, opts = {}) => fetch(url, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'kesisim-oyunu', ...(opts.headers || {}) } });
    async function ensureBranch() {
        const b = await gh(`https://api.github.com/repos/${REPO}/branches/${BRANCH}`);
        if (b.ok) return;
        const main = await (await gh(`https://api.github.com/repos/${REPO}/git/ref/heads/main`)).json();
        await gh(`https://api.github.com/repos/${REPO}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: main.object.sha }) });
    }
    async function pushToGitHub(message) {
        if (!TOKEN) return { persisted: false, reason: 'Kalıcı kayıt için Render\'a GITHUB_TOKEN eklenmeli.' };
        for (let attempt = 0; attempt < 3; attempt++) {
            if (!sha) {
                const r = await gh(`${API_URL}?ref=${BRANCH}`);
                if (r.ok) sha = (await r.json()).sha;
                else if (r.status === 404) await ensureBranch();
                else return { persisted: false, reason: `GitHub okunamadı (${r.status}). Anahtarın izinlerini kontrol et.` };
            }
            const body = { message, branch: BRANCH, content: Buffer.from(toJSON()).toString('base64') };
            if (sha) body.sha = sha;
            const r = await gh(API_URL, { method: 'PUT', body: JSON.stringify(body) });
            if (r.ok) { sha = (await r.json()).content.sha; dirty = false; return { persisted: true }; }
            if (r.status === 409 || r.status === 422) { sha = null; continue; }   // başka kayıt araya girdi: tekrar dene
            return { persisted: false, reason: `GitHub'a yazılamadı (${r.status}). Anahtarın "Contents: Read and write" izni olmalı.` };
        }
        return { persisted: false, reason: 'GitHub çakışması, tekrar kaydet.' };
    }

    // ---------- şifre ----------
    const attempts = new Map();
    function auth(req, res, next) {
        if (!PASSWORD) return res.status(503).json({ error: 'Kesme ekranı kapalı: Render\'da EDITOR_PASSWORD tanımlı değil.' });
        const ip = req.ip || 'x';
        const a = attempts.get(ip) || { n: 0, t: 0 };
        if (a.n >= 8 && Date.now() - a.t < 10 * 60 * 1000) return res.status(429).json({ error: 'Çok fazla yanlış deneme. 10 dakika sonra tekrar dene.' });
        const given = Buffer.from(String(req.get('x-editor-key') || ''));
        const want = Buffer.from(PASSWORD);
        if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
            attempts.set(ip, { n: a.n + 1, t: Date.now() });
            return res.status(401).json({ error: 'Şifre yanlış.' });
        }
        attempts.delete(ip);
        next();
    }

    app.get('/api/editor/items', auth, (req, res) => {
        res.set('Cache-Control', 'no-store').json({
            persistent: !!TOKEN,
            items: DATA.items.meme.map(m => ({
                id: m.id, name: m.name, scene: m.nameTr, youtube: m.youtube, start: m.start, ytTitle: m.ytTitle,
                suggestion: suggestions[m.id] || null,
                cut: DATA.cuts.get(m.id) || null,
            })),
        });
    });

    app.post('/api/editor/save', express.json({ limit: '20kb' }), auth, (req, res) => {
        const { id, cut, answer, wrongs, remove } = req.body || {};
        const item = DATA.items.meme.find(m => m.id === id);
        if (!item) return res.status(400).json({ error: 'Sahne bulunamadı.' });
        if (remove) DATA.cuts.delete(id);
        else {
            const clean = s => String(s || '').trim().slice(0, 120);
            const w = (Array.isArray(wrongs) ? wrongs : []).map(clean).filter(Boolean);
            const a = clean(answer);
            const t = Number(cut);
            if (!Number.isFinite(t) || t <= item.start + 0.3) return res.status(400).json({ error: 'Önce videoda kesme noktasını işaretle.' });
            if (!a || w.length < 3) return res.status(400).json({ error: 'Doğru devamı ve 3 yanlış şıkkı doldur.' });
            const all = [a, ...w.slice(0, 3)].map(x => x.toLocaleLowerCase('tr'));
            if (new Set(all).size < 4) return res.status(400).json({ error: 'Şıklar birbirinden farklı olmalı.' });
            DATA.cuts.set(id, { id, cut: Math.round(t * 10) / 10, answer: a, wrongs: w.slice(0, 3), updatedAt: new Date().toISOString() });
        }
        dirty = true;
        queue = queue.then(() => pushToGitHub(`Kesme: ${item.name} — ${item.nameTr || item.id}${remove ? ' (silindi)' : ''}`)).catch(e => ({ persisted: false, reason: e.message }));
        queue.then(r => res.json({ ok: true, count: DATA.cuts.size, ...r }));
    });
};
