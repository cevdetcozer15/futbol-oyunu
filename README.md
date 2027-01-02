# Kapışalım

Konu konu bilgi oyunları. Giriş ekranındaki ana menüden konu seçilir:

- **⚽ FUTBOL** — 321 (iki takımın ortak futbolcusu) ve XOX (3×3 tablo)
- **🎬 FİLM** — IMDb ilk 250 filmden 4 şıklı sorular
- **📺 DİZİ** — en sevilen 30 Türk ve 50 yabancı diziden 4 şıklı sorular
- **✏️ ÇİZİM** — online oda (2-10 kişi): sırayla biri çizer, diğerleri tahmin eder
- **😂 MEME** — Türk film/dizi sahnesi ya da viral Türk videosu 3 saniye oynar ve durur, nereden olduğu sorulur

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

## FİLM ve DİZİ

Ana menüdeki **FİLM** / **DİZİ** kutuları `quiz.html?cat=film` / `quiz.html?cat=dizi` sayfasını açar.

- **Tek kişi:** 10 soru, her soru 20 saniye. Doğru cevap 100 puan + hız bonusu (en çok 100). **Geç ⏭️** ile soru atlanır. Altta skor tablosu (puan, doğru, yanlış, geçilen). En iyi skor tarayıcıda saklanır.
- **Online:** "Oda Kur" 4 haneli kod verir, arkadaşlar aynı kategoriden kodla katılır (2-8 kişi). Oda sahibi başlatır; herkes aynı soruyu aynı anda görür. Herkes cevaplayınca ya da süre dolunca doğru cevap ve kimin ne kazandığı gösterilir, 4,5 sn sonra sıradaki soruya geçilir. Puanlar cevap açılınca işlenir (rakibin doğru bildiği soru sırasında görünmez). Sonunda sıralama tablosu; oda sahibi yeni oyun başlatabilir.

Soru tipleri (yıl sorulmaz): oyuncu hangi yapımda oynadı, iki oyuncu hangi yapımda birlikte oynadı, karakter hangi yapımın, Türkiye'deki adından İngilizce ad, ünlü yönetmenin filmi / filmin yönetmeni, Türk dizisinin kanalı. Yanlış şıklar da veriden seçilir ve gerçekten yanlış oldukları kontrol edilir: oyuncuların ve karakterlerin Wikidata'da geçtiği bütün yapımlar tersine aranır (`cast-works.csv`), böylece "Saul Goodman" sorusunda Breaking Bad yanlış şık olarak çıkmaz.

| Dosya | Görevi |
|---|---|
| `films-list.csv`, `series-list.csv` | film ve dizi listeleri (ad, yıl; dizide köken `tr` / `yabanci`). Liste değişince burayı düzenle. |
| `build-quiz-data.js` | listeleri Wikidata'da doğrular → `films.csv`, `series.csv`, `cast-works.csv` |
| `quiz.js` | soru üretici, `GET /api/quiz/film`, `/api/quiz/dizi`, online odalar (`quiz:*` olayları) |
| `quiz.html`, `quiz-app.js`, `quiz.css` | film / dizi ekranı |
| `.github/workflows/quiz-verisi.yml` | veriyi GitHub'da üretip pull request açar (Actions → "Film ve dizi verisini oluştur" → Run workflow) |

Yeni bir konu eklemek için: `index.html`'deki `category-picker` kutusuna bir kart, `app.js`'e tıklama olayı ve konunun kendi sayfası/modülü eklenir.

## ÇİZİM

`cizim.html`, `cizim-app.js`, `cizim.css` (tarayıcı) ve `cizim.js` (sunucu, socket olayları `ciz:` ile başlar). Her turda herkes bir kez çizer; çizen kolay/orta/zor üç kelimeden birini 15 saniyede seçer. Bilen, kalan süreye göre 100-300 puan alır (ilk bilen +50); çizen, bilenlerin puanının ortalamasını alır. Kelime yalnızca çizene ve bilenlere gönderilir. Davet linki: `cizim.html?oda=KOD`.

Kelimeler `cizim-kelimeler.csv` dosyasında (`kelime,zorluk`; zorluk: kolay, orta, zor). Satır eklemek yeterli.

Kapak fotoğrafı `kapak/cizim.webp`: Buntstifte (Dietmar Rabich, CC BY-SA 4.0, Wikimedia Commons).

## MEME

`quiz.html?cat=meme` — FİLM/DİZİ ile aynı oyun (tek kişi, online oda, Geç, skor tablosu). Soru "Bu sahne nereden?"; şıklar film/dizi/video adlarıdır, aynı kaynağın iki sahnesi aynı soruda şık olmaz. Her soruda YouTube videosu `start` saniyesinden itibaren durmadan oynar; cevaptan sonra da kesilmeden devam eder (online modda cevap ekranı meme için 8 saniye).

Videolar YouTube'un resmi gömme oynatıcısıyla oynatılır (indirilmez). Oynatıcının üst şeridi kapalıdır ki video başlığı cevabı ele vermesin.

| Dosya | Görevi |
|---|---|
| `memes-list.csv` | liste: `name` = şıkta görünen kaynak (film, dizi ya da viral video adı), `name_tr` = sahne açıklaması (`(yedek)` yazan satır yalnızca aynı adın ana videosu çalışmazsa kullanılır), YouTube kimliği, başlıkta aranacak kelimeler (boşsa kontrol yok), başlangıç saniyesi (`start`) |
| `build-memes.js` | her videoyu YouTube oEmbed ile kontrol eder (yayında mı, gömülebilir mi, başlık doğru mu) → `memes.csv` (en fazla 50) |
| `.github/workflows/meme-verisi.yml` | Actions → "Meme videolarını kontrol et" → Run workflow → pull request |

Bir meme videosu girişte boş/siyah başlıyorsa `memes-list.csv`'de o satırın `start` değerini (saniye) artırıp iş akışını çalıştırman yeterli.

### Film ve dizi soruları

Sorular `film-sorular.csv` ve `dizi-sorular.csv` dosyalarındadır (sütunlar: soru, dogru, yanlis1, yanlis2, yanlis3, bilgi, emoji, gorsel, gorsel_kaynak, gorsel_cevap, gorsel_cevap_kaynak).
Yeni soru eklemek için GitHub'da dosyayı açıp satır eklemeniz yeterli; `bilgi` sütunu cevaptan sonra gösterilen kısa nottur (boş kalabilir).
Bir oyunda 10 soru sorulur, son oyunlarda çıkan sorular bir süre tekrar gelmez.
Her sorunun üstünde `emoji` sütunundaki görsel kart çıkar. `gorsel` sütununa `https://` ile başlayan bir resim linki yazılırsa kartın yerine o resim gösterilir (açılmazsa emoji kartı geri gelir). Kullanım hakkı olan resimler koyun (ör. Wikimedia Commons'ta serbest lisanslı olanlar). `gorsel` cevabı ele vermemeli; cevabı gösteren fotoğraf (ör. oyuncu) `gorsel_cevap` sütununa yazılır ve ancak cevap açılınca görünür. Kaynaklar `_kaynak` sütunlarında durur, ekranda yazmaz.

### MEME: meşhur sözler

Video 7 saniye **sessiz** oynar, "Bu videonun meşhur sözü hangisi?" diye sorulur; cevaptan sonra video baştan sesli oynar.
Sözler `meme-sozler-listesi.csv` dosyasında (sütunlar: soz, arama, youtube, start). `youtube` boşsa video YouTube'da `arama` ile bulunur.
Listeyi değiştirdikten sonra Actions sekmesinden "Meme videolarını kontrol et" işini çalıştırın; oluşan pull request'teki raporda yanlış eşleşen videoları kontrol edin.

## SEÇİM (dünya kupası usulü)

`secim.html`: ikisinden birini seç, kazanan tur atlar, sonunda tek şampiyon kalır. 4/8/16/32... seçenekle oynanır, eşleşmeler her oyunda rastgeledir.
- Turnuvalar `secim-listesi.csv`'de (slug, baslik, emoji, dosya, aciklama); her turnuvanın seçenekleri kendi dosyasında (ör. `secim-icecek.csv`: id, ad, emoji, vikipedi, gorsel, gorsel_kaynak).
- `vikipedi` sütunu dolu ve `gorsel` boşsa "Soru görsellerini bul" iş akışı Wikimedia Commons'tan serbest lisanslı fotoğrafı bulur.
- Genel sıralama: **şampiyonluk oranı** (birinci olduğu oyun / toplam oyun) ve **kazanma oranı** (kazandığı eşleşme / girdiği eşleşme).
- İstatistik `istatistik` dalında `secim.json`'a 2 dakikada bir yazılır (Render'da `GITHUB_TOKEN` gerekir; yoksa yeniden başlayınca sıfırlanır).
- Sunucu gönderilen ağacın geçerli olduğunu kontrol eder; aynı IP'den 10 dakikada en fazla 20 sonuç sayılır.

`secim-listesi.csv`'de `stil` sütunu `genis` olan turnuvada (araba, ilçe, stadyum, yer, tatlı, atıştırmalık, ikili, pastane, spor-olay, yirtici) kartlar 8:5 olur, yatay fotoğraf kesilmez; `kapak` olanda (oyun) kart Steam kapağının oranında, 7:4 olur. Kişi turnuvalarında (`secim-unlu.csv`, `secim-unlu-tr.csv`, `secim-futbolcu.csv`, `secim-futbolcu-tr.csv`) `alt` sütunu adın altındaki satırdır, `odak` sütunu (0-100) fotoğraf kırpılırken dikeyde hangi bölümün görüneceğini belirler (0 = üst). Uzaktan çekilmiş kişide `odak` = `x y kat` (ör. `50 10 2`) o noktaya yakınlaştırır. Fotoğraf açılmazsa addan türetilen yedek kart çıkar.

`secim-meme.csv`, `secim-ama.csv` ve `secim-fenomen.csv` resimleri depodadır (`secim-resim/`, webp); kaynakları quizei.com turnuvaları (`en-iyi-turk-meemleri-6hj8nc`, `10-10-ama-mghulo`, `youtuberlar-ve-yayincilar-54lir1`). `stil` sütunu `tam` olanda (meme, fenomen) telefonda da resmin tamamı görünür; `yazi` olan turnuvada (10/10 Ama...) seçenek resmin içinde yazar, kartın altında tekrar yazılmaz; yeni seçenek için 4:3 yazılı resmi de eklenmelidir.

`secim-ikili.csv` ikili kartlar içindir (cips + kola): `gorsel2` doluysa kartta iki fotoğraf yan yana görünür (`secim-spor-olay.csv`'de de var; orada `odak` = `x y kat|x y kat` iki fotoğrafın kadrajını ayrı ayrı verir ve ortadaki + çıkmaz). `odak` = `sigdir` yazılırsa ilk fotoğraf kesilmeden, beyaz zeminde sığdırılır; `logo` yazılırsa koyu zeminde gösterilir, `logo-beyaz` siyah logoyu beyaza çevirir (`secim-oyun.csv`).

## Görünüm

- Karşılama ekranı `body.ana-body` sınıfıyla kendi zeminini kullanır; saha fotoğrafı (`stadyum-gece_2.webp`) yalnızca FUTBOL'da (321 ve XOX) görünür.
- Karşılama ekranındaki konu kartlarının fotoğrafları `kapak/` klasöründedir (900×600 webp). Film, dizi, meme ve seçim fotoğrafları Wikimedia Commons'tandır: Hoyts Carousel Movie Theatre (gobeirne), Depot Heusenstamm (KlausNahr), Yawning Calico (DFdB), Lahmacun ve Pizza (`secim-yemek.csv`).
- Karşılama ekranının başlık yazı tipi Rubik (`yazi/`, SIL Open Font License).
