# Kesişim

Konu konu bilgi oyunları. Giriş ekranındaki ana menüden konu seçilir:

- **⚽ FUTBOL** — 321 (iki takımın ortak futbolcusu) ve XOX (3×3 tablo)
- **🎬 FİLM** — IMDb ilk 250 filmden 4 şıklı sorular

Tüm dosyalar repo kök dizininde durur.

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

## XOX (3×3 tablo)
Giriş ekranında **XOX** kutusu `xox.html` sayfasını açar. İki kişiliktir ve iki şekilde oynanır:
- **🌐 Online:** iki ayrı cihaz, 4 haneli oda kodu ile.
- **📱 Aynı Telefonda:** tek cihazda sırayla; girişte yeşil (1.) ve kırmızı (2.) oyuncunun isimleri yazılır. Kurallar online ile aynıdır; "Oyunu Bitir" ekranda onaylanınca oyun berabere biter.
- Mod: **Takım × Takım** ya da **Takım × Ülke** (satırlar takım, sütunlar uyruk).
- Sırası gelen bir kare seçer ve iki tarafa da uyan bir futbolcu yazar. Doğruysa kare onun olur
  (1. oyuncu yeşil/X, 2. oyuncu kırmızı/O). Yanlış cevapta sıra geçmez; oyuncu 30 sn'lik süresi bitene
  kadar istediği kadar deneyebilir. Sıra yalnızca süre dolunca ya da pas geçilince rakibe geçer.
- Bir futbolcu aynı oyunda yalnızca bir kez kullanılabilir.
- Yatay, dikey ya da çapraz 3 kare alan kazanır. Tablo dolarsa berabere. Pas sınırı yoktur; oyuncular istediğinde "Oyunu Bitir" ile teklif eder, rakip kabul ederse oyun berabere biter.
- Tablolar elit/büyük takımlardan, her karede en az 2 doğru cevap olacak şekilde üretilir (`xox.js`).

Dosyalar: `xox.js` (sunucu), `xox.html`, `xox-app.js`, `xox.css` (tarayıcı).

## FİLM (IMDb ilk 250)

Ana menüdeki **FİLM** kutusu `film.html` sayfasını açar: 10 soru, her soru 20 saniye, doğru cevap 100 puan + hız bonusu (en çok 100). En iyi skor tarayıcıda saklanır.

| Dosya | Görevi |
|---|---|
| `films-list.csv` | IMDb ilk 250 listesi (film adı + yıl). Liste değişince burayı düzenle. |
| `build-films.js` | listedeki her filmi Wikidata'da doğrular; IMDb kodu, Türkçe adı, yönetmen(ler), oyuncular → `films.csv` |
| `films.csv` | soruların üretildiği doğrulanmış veri |
| `film.js` | soru üretici (`GET /api/film/quiz`) |
| `film.html`, `film-app.js`, `film.css` | film ekranı |
| `.github/workflows/film-verisi.yml` | `build-films.js`'i GitHub'da çalıştırıp pull request açar (Actions → "Film verisini oluştur" → Run workflow) |

Soru tipleri: filmin yönetmeni, yönetmenin filmi, vizyon yılı, oyuncunun oynadığı film, hangisi daha eski. Yanlış şıklar da veriden seçilir ve doğru olmadıkları kontrol edilir (örneğin oyuncu sorusunda yanlış şık olan filmlerin oyuncu listesinde o oyuncu yoktur).

Yeni bir konu eklemek için: `index.html`'deki `category-picker` kutusuna bir kart, `app.js`'e tıklama olayı ve konunun kendi sayfası/modülü eklenir.
