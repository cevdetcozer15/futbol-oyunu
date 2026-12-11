# Kesişim: Futbol Online

İki takımın ortak futbolcusunu bulma oyunu. Tüm dosyalar repo kök dizininde durur.

| Dosya | Görevi |
|---|---|
| `server.js` | odalar, socket olayları, zamanlayıcılar |
| `game-data.js` | veri yükleme, tur üretimi, cevap kontrolü |
| `teams.csv`, `players.csv`, `memberships.csv`, `countries.csv` | tüm veri |
| `index.html`, `app.js`, `style.css`, `stadyum-gece_2.webp` | tarayıcı tarafı |
| `check-data.js` | veri kontrolü (`node check-data.js`) |
| `update-data.js` | Wikidata'dan otomatik güncelleme |
| `.github/workflows/veri-guncelle.yml` | güncellemeyi her pazartesi GitHub'da çalıştırır |

## Otomatik güncelleme
Her pazartesi (ya da Actions → "Veriyi Wikidata'dan güncelle" → **Run workflow**) GitHub:
1. Wikidata'dan her kulübün oyuncularını çeker,
2. eksik takımları ekler, yeni oyuncuları ekler (hiçbir şey silmez),
3. sonucu doğrular ve bir **pull request** açar.

Pull request'teki raporu okuyun, uygunsa **Merge pull request** deyin. Render yeni veriyle otomatik yayına alır.

Ayarlar `update-data.js` başındaki `CFG` bölümünde (ör. yeni oyuncu için gereken tanınırlık eşiği).

## Elle düzeltme
- Transfer: `memberships.csv` sonuna `oyuncu-id,takim-id,manuel`
- Yanlış eşleşen takım: `teams.csv` içinde o satırın `wikidata` sütununa doğru Q kodunu yazın
  (Q kodu wikidata.org'da kulüp sayfasının başlığında yazar).
- Yeni takım: `teams.csv`'ye satır ekleyin, `wikidata` boş kalırsa betik kendisi bulur.
