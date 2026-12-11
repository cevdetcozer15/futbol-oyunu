# Kesişim: Futbol Online — v2

İki takımın ortak futbolcusunu bulma oyunu.

## Klasör yapısı

```
server.js            → odalar, socket olayları, zamanlayıcılar
lib/game-data.js     → veri yükleme, indeks, tur üretimi, cevap kontrolü
data/                → TÜM VERİ BURADA (Excel / Google Sheets ile açılabilir CSV'ler)
  teams.csv          → her takım bir kez
  players.csv        → her oyuncu bir kez
  memberships.csv    → "bu oyuncu bu takımda oynadı" satırları
  countries.csv      → ülke adı → bayrak kodu
public/              → tarayıcıya giden dosyalar (index.html, app.js, style.css, arka plan)
scripts/check-data.js→ veri kontrolü
```

Render ayarı değişmedi: Build `npm install`, Start `npm start`.
`string-similarity` paketi artık kullanılmıyor (benzerlik hesabı kodun içinde).

## Veri nasıl güncellenir

### Transfer oldu (ör. X oyuncusu Y takımına gitti)
`memberships.csv` dosyasının sonuna bir satır ekle:
```
oyuncu-id,takim-id
```
Oyuncunun id'sini `players.csv`'de, takımın id'sini `teams.csv`'de bulursun.

### Yeni oyuncu
1. `players.csv`'ye satır ekle: `id,name,aliases,nationality`
   - `id`: küçük harf, Türkçe karakter yok, boşluk yerine tire (`kenan-yildiz`)
   - `aliases`: cevap olarak kabul edilecek takma adlar, `|` ile ayrılır (`kvara|kvaratskhelia`)
   - `nationality`: `countries.csv`'deki adlardan biri (`türkiye`, `brezilya`…)
2. Oynadığı her takım için `memberships.csv`'ye bir satır ekle.

### Yeni takım
`teams.csv`'ye satır ekle: `id,name,aliases,country,tier,big_four,logo`
- `aliases`: oyuncuların yazabileceği diğer adlar (`barca|fc barcelona`). Sesli komut ve yazım hataları buradan çözülür.
- `tier`: 1 = elit, 2 = büyük, 3 = diğer. **Zorluk seviyeleri bu sütundan hesaplanır.**
- `big_four`: Süper Lig modunda "büyük takım" sayılsın mı (1/0)
- `logo`: logo adresi; boş bırakılırsa sadece isim yazılır.

### Her değişiklikten sonra
```
npm run check-data
```
Bilinmeyen takım/oyuncu, yanlış ülke adı, tekrar eden id veya iki takıma birden verilmiş alias varsa satır satır söyler.
Sunucu açılırken de aynı kontrolü yapar ve uyarıları loga yazar.

## Zorluk seviyeleri (Klasik mod)

| Seviye | Kural |
|---|---|
| Kolay | iki takım da tier 1 |
| Orta | bir tier 1 + bir tier 2 |
| Zor | bir tier 1 + bir tier 3, ya da iki tier 2 |
| Çok Zor | hiçbiri tier 1 değil, en az biri tier 3 |

Süper Lig modu: en az bir takım `big_four`, diğeri tier 1–2.
Takım–Ülke modu: tier 1–2 bir takım + o takımda oynamış (takımın kendi ülkesinden olmayan) bir uyruk.

## Cevap kontrolü
Sadece o turun doğru cevapları arasında arar. Tam ad, soyad, alias veya küçük yazım hataları (%75 benzerlik) kabul edilir.
Pas geçilince ya da süre bitince **tüm** doğru cevaplar gösterilir.
