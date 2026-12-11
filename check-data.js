// Veri dosyalarını kontrol eder: npm run check-data
// Bilinmeyen takım/oyuncu/ülke, tekrar eden id ve çakışan aliasları listeler.
const { loadData } = require('../lib/game-data');
const d = loadData();
const s = d.stats();
console.log(`Oyuncu: ${s.players}  Takım: ${s.teams}  Oyuncu-takım bağı: ${s.memberships}`);
console.log('Soru havuzları (ortak oyuncusu olan çift sayısı):', s.pools);
const lonely = [...d.players.values()].filter(p => p.teams.size === 0).map(p => p.id);
if (lonely.length) console.log(`\nHiç takımı olmayan oyuncular (${lonely.length}):`, lonely.join(', '));
if (d.errors.length) {
    console.log(`\n${d.errors.length} HATA:`);
    d.errors.forEach(e => console.log(' - ' + e));
    process.exit(1);
}
console.log('\nVeri temiz ✔');
