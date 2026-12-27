// =====================================================================
//  GitHub'da ayrı bir dalda tek bir JSON dosyası tutan küçük depo.
//  Render'ın diski kalıcı değil; veri bu yüzden GitHub'a yazılır.
//  Render yalnızca main dalını izlediğinden yazma siteyi yeniden başlatmaz.
//  GITHUB_TOKEN yoksa veri yalnızca bellekte tutulur (yeniden başlayınca sıfırlanır).
// =====================================================================
const REPO = process.env.GITHUB_REPO || 'cevdetcozer15/futbol-oyunu';

module.exports = function createStore({ branch, file }) {
    const TOKEN = process.env.GITHUB_TOKEN || '';
    const API_URL = `https://api.github.com/repos/${REPO}/contents/${file}`;
    const RAW_URL = `https://raw.githubusercontent.com/${REPO}/${branch}/${file}`;
    let sha = null, queue = Promise.resolve();
    const gh = (url, opts = {}) => fetch(url, { ...opts, headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'kesisim-oyunu', ...(opts.headers || {}) } });

    async function load() {
        try {
            if (TOKEN) {   // API en güncel hali verir (raw birkaç dakika önbellekte kalabilir)
                const r = await gh(`${API_URL}?ref=${branch}`);
                if (r.ok) { const j = await r.json(); sha = j.sha; return JSON.parse(Buffer.from(j.content, 'base64').toString('utf8')); }
                if (r.status === 404) return null;
            }
            const r = await fetch(RAW_URL + '?t=' + Date.now(), { headers: { 'Cache-Control': 'no-cache' } });
            if (r.ok) return await r.json();
        } catch (e) { console.warn(`${file} okunamadı:`, e.message); }
        return null;
    }
    async function ensureBranch() {
        const b = await gh(`https://api.github.com/repos/${REPO}/branches/${branch}`);
        if (b.ok) return;
        const main = await (await gh(`https://api.github.com/repos/${REPO}/git/ref/heads/main`)).json();
        await gh(`https://api.github.com/repos/${REPO}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: main.object.sha }) });
    }
    async function write(obj, message) {
        if (!TOKEN) return { persisted: false };
        const content = Buffer.from(JSON.stringify(obj, null, 1) + '\n').toString('base64');
        for (let attempt = 0; attempt < 3; attempt++) {
            if (!sha) {
                const r = await gh(`${API_URL}?ref=${branch}`);
                if (r.ok) sha = (await r.json()).sha;
                else if (r.status === 404) await ensureBranch();
                else return { persisted: false, status: r.status };
            }
            const body = { message, branch, content };
            if (sha) body.sha = sha;
            const r = await gh(API_URL, { method: 'PUT', body: JSON.stringify(body) });
            if (r.ok) { sha = (await r.json()).content.sha; return { persisted: true }; }
            if (r.status === 409 || r.status === 422) { sha = null; continue; }
            return { persisted: false, status: r.status };
        }
        return { persisted: false };
    }
    // yazmalar sırayla
    const save = (obj, message) => (queue = queue.then(() => write(obj, message)).catch(e => ({ persisted: false, error: e.message })));
    return { load, save, enabled: !!TOKEN };
};
