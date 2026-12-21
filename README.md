# Powerbuilding Takip

Telefondan antrenman takibi ve bir sonraki haftanın ağırlıklarını otomatik hesaplayan statik web uygulaması.
Sunucu yok; veriler tarayıcıda (localStorage) saklanır. İnternetsiz çalışır (PWA, ana ekrana eklenebilir).

## Özellikler
- **Program** sekmesi: tüm haftalık program, 9 haftalık döngü tablosu ve "Nasıl kullanılır" rehberi
- Son antrenmanı geri alıp düzeltme (yanlış girilen set gelecek haftanın hesabını bozmasın diye)
- Antrenman sırasında ekran açık kalır (Wake Lock)
- Hareket değiştirme: makine doluysa alternatif adı yazılır, ilerlemesi ayrı tutulur
- Vücut ağırlığı: günlük tartı, 7 günlük ortalama, haftalık % değişim ve kalori açığı değerlendirmesi (`js/logic/bodyweight.js`)
- Sade antrenman ekranı: aynı anda tek hareket ve tek set açık; "kaç tekrar daha yapabilirdin?" cevabı seti kaydeder
- 4 günlük Ön/Arka programı, 9 haftalık döngü (takvime değil **sıraya** göre ilerler)
- Her sette ağırlık / tekrar / RPE (6–10, 0,5 adım, "kaç tekrar kaldı" karşılığıyla)
- Her öneride gerekçe: örn. *"Top set 5 tekrar @ RPE 7, hedef 8 → büyük artış (+5 kg → 105 kg)"*
- Durma sinyali (2 hafta ilerleme yoksa blok/hafif hafta önerisi — otomatik geçiş yapmaz)
- Dirsek ağrısı (0–10) takibi: 3'ün üzerinde o hareket için artış yapılmaz
- Dinlenme zamanlayıcısı, geçmiş ve ağırlık/e1RM grafiği, açık/koyu tema
- JSON yedekleme / geri yükleme, program düzenleme (JSON)

## Dosya yapısı
```
index.html, css/style.css, manifest.webmanifest, sw.js, icons/
program.json              Program verisi (hareketler, set/tekrar/RPE). Kodda sabit değil.
js/logic/rpe.js           RTS (Tuchscherer) RPE tablosu, e1RM, hedef ağırlık
js/logic/progression.js   İlerleme kuralları (saf fonksiyonlar)
js/logic/rounding.js      Aşağı yuvarlama, biçimlendirme
js/logic/program.js       Program doğrulama
js/storage.js             localStorage + yedekleme
js/app.js                 Arayüz
tests/                    Birim testleri (node:test)
```

## Hesaplama kuralları (özet)
**RPE tablosu:** RTS / Mike Tuchscherer tablosu, 1–12 tekrar × RPE 6–10. Tablo "1 tekrar = 1 RPE" yapısında olduğu için tek diziden türetilir (bkz. `js/logic/rpe.js`).

**Başlangıç:** 5 tekrar yapılabilen ağırlık + "kaç tekrar daha yapabilirdin" (RIR, varsayılan 2) sorulur → 5 @ RPE (10 − RIR) → e1RM. 1. hafta = 5 @ RPE 7. Örn. 70 × 5 rahat (RIR 2) → e1RM 86,3 → 1. hafta 67,5 kg. Ayarlar'dan değiştirilirse ana hareketler yeniden kalibre edilir (yapılmış antrenmanlardan gelen daha yüksek e1RM korunur).

**Bloklar:** H1–4: 5 @ RPE 8 · H5–8: top 4 @ RPE 8, geri 3 × 4 (deadlift'te geri set 2) · H9: hafif hafta (2 × 4 @ RPE 6, e1RM'den).
Blok değiştiğinde (H3, H5, yeni döngü, elle hafta atlama) ağırlık son top set'in e1RM'inden hesaplanır.

**Top set → gelecek hafta** (fark = gerçek RPE − hedef):
| Durum | Squat / Deadlift | Bench |
|---|---|---|
| fark ≤ −1 | +5 kg | +2,5 kg |
| −0,5 ≤ fark ≤ 0 | +2,5 kg | +1,25 kg (küçük plaka) / +2,5 kg |
| fark ≥ +0,5 veya hedef tekrar tutmadı | aynı | aynı |
| RPE 10 veya "form bozuldu" | −%5 | −%5 |

*Yarım RPE kuralı:* yarım puanlar her zaman daha az artış yönüne yuvarlanır (−0,5 → hedefte, +0,5 → 1 yüksek). Kalori açığında güvenli taraf.

**Geri setler:** sabit % yerine RPE tablosundan: A1 5 @ RPE 6, A2 5 @ RPE 6,5, B 4 @ RPE 6,5 (setler arası yorgunlukla son set bloğun sınırına oturur). Top set yapılıp RPE girilince geri setler o günün gerçek e1RM'inden yeniden hesaplanır (kötü günde hafifler, iyi günde ağırlaşır; top set'i geçmez). Son geri set RPE ≥ 9 gelirse gelecek hafta ek %5 hafif. Not: belgedeki sabit %10 düşüş, top set RPE 7–8 olduğu için geri setleri RPE 4–5'e düşürüyordu (simülasyonla ölçüldü).

**Çift ilerleme (yardımcılar):** karar İLK sete göre (dinç set). İlk set üst sınıra en az 1 tekrar yedekle (RPE ≤ 9; "8–9" hedeflerde ≤ 9,5) ulaştı ve hiçbir set alt sınırın altına düşmediyse ağırlık + adım, hedef alt sınır. İlk set alt sınırın altındaysa bir adım azalt. Aksi halde tekrar hedefi ilk setin kapasitesinden (tekrar + kalan tekrar − hedef RIR, hedefteyse +1, en fazla +2). Sonraki setlerin önerilen tekrarı yorgunlukla birer azalır. Not: "son set üst sınırda ve RPE ≤ 8" kuralı yorgunluk yüzünden hareketleri aylarca kilitliyordu (simülasyonla ölçüldü).
**Sabit tekrarlı (duraklamalı squat 3 × 5):** tüm setler tamam ve son set RPE ≤ hedef → artır; hedefin üstü → aynı; tükeniş → bir adım azalt (ana hareketlerle tutarlı).
**Hafif hafta:** tüm hareketlerde set sayısı yarıya, yardımcılarda ağırlık aynı, ilerleme hesaplanmaz.

**Kaçırılan antrenmanlar** (`js/logic/schedule.js`): sıra takvime bağlı değil, birkaç gün kayma sorun değil. Bir hareketin son yapılışından bu yana:
≤ 10 gün → normal · 11–17 gün → artış yok (geçen seferki ağırlık) · 18–31 gün → %5 altı · 32+ gün → %10 altı ve döngüyü baştan başlatma önerisi.
Dayanak: 2–3 haftaya kadar kuvvet büyük ölçüde korunur (Mujika & Padilla 2000; McMaster ve ark. 2013); kalori açığı nedeniyle eşikler temkinli. Düzeltme yalnızca aşağı yönlü.

Ağırlık adımı büyük olan yardımcılarda (ör. 8 kg dumbbell'de −%10 = −%25) ara sonrası ağırlık düşürülmez, tekrar alt sınıra iner.

**Takvim ve tahmin:** Program sekmesinde önümüzdeki 9 haftanın tarihleri ve "her hafta hedef RPE tutulursa" varsayımıyla tahmini top set'ler.
**e1RM rekoru:** Ana harekette önceki en iyi e1RM'den ≥ 0,5 kg yüksekse antrenman sonunda gösterilir. Gerçek 1RM denemesi programda yok (bilerek).

**Yuvarlama:** her zaman aşağı. Halter adımı = 2 × salondaki en küçük plaka (1,25 kg plaka → 2,5 kg; bench dahil en küçük artış budur). Dumbbell/makine/kablo adımları ayarlardan; hareket bazında da ayarlanabilir.

**Geri dönüş modu:** Ayarlar'a eskiden yapılan en iyi (ağırlık × tekrar) girilirse, şu anki e1RM bunun %95'inin altındayken ana hareket artışları 2 katı olur (bench: hedefte +2,5 / kolay +5; squat-deadlift: hedefte +5 / kolay +10). RPE kuralı aynen geçerli. Dayanak: daha önce kazanılmış kuvvet daha hızlı geri gelir (Staron 1991; Seaborne 2018).

- **Antrenman içinde (setten sete, Helms ve ark. 2018):** set, hedef RPE aralığının üstünde geldiyse her 0,5 RPE için sıradaki setler %2 hafifler; altında geldiyse %2 ağırlaşır (en fazla %10). Tekrar eksik kalıp ≤1 kaldıysa tükeniş sayılır, eksik her tekrar için ek %4 ve en az bir adım azalır. Ana harekette ilk geri setin aralığı bloğun geri set hedefi −0,5 / +1, sonrakiler +1 RPE.
- **Bilimsel dayanak (özet):** Pelland ve ark. 2024 (hacim/sıklık), Robinson ve ark. 2024 (tükenişe yakınlık), Helms ve ark. 2018 (RPE ile yükleme). Ana hareketlerde haftada 7–8 doğrudan set ve 2 sıklık; kas başına ~10–16 (kesirli) set; makine/kablo hareketlerinde 1–2 tekrar kalsın.
- **Hareketi atla:** henüz set girilmemiş harekette "Bu hareketi atla". Atlanan hareket "yapılmadı" sayılır, sonraki sefer aynı ağırlıkla gelir.
- **Gün 4 deadlift (hafif, teknik):** 3 × 3, o haftanın Gün 2 top setinin %75'i, 4+ tekrar kalsın. İlk set 3 kaldıysa oran −2,5 puan, 2 veya daha az kaldıysa −5 puan (en az %65). Amaç yorgunluk yaratmadan hareketi pratik etmek.
- **Erken hafif hafta:** bir ana harekette son 2 top set, önceki 4 top setin en iyi tahmini maksimumundan %3+ düşükse ana ekranda "hafif haftayı öne al" önerisi çıkar (tek kötü gün sayılmaz).
- **Çift ilerlemede çok rahat üst sınır:** ilk set hedeften 2+ RPE kolay ve iki adım sonra bile alt sınır tutuyorsa iki adım artar.

## Yerelde çalıştırma
ES modülleri `file://` üzerinden çalışmaz, küçük bir sunucu gerekir:
```bash
python3 -m http.server 8080
```
Sonra http://localhost:8080 adresini aç.

## Testler
Node 18+ gerekir, bağımlılık yok:
```bash
npm test
```

## GitHub Pages'te yayınlama
1. GitHub'da yeni bir depo oluştur (örn. `powerbuilding`) ve bu klasörü gönder:
   ```bash
   git remote add origin https://github.com/KULLANICI/powerbuilding.git
   git push -u origin main
   ```
2. Depoda **Settings → Pages → Build and deployment → Source: Deploy from a branch**, Branch: `main`, klasör: `/ (root)` → Save.
3. Birkaç dakika sonra `https://KULLANICI.github.io/powerbuilding/` adresinde yayında olur.
4. Telefonda aç → tarayıcı menüsünden **Ana ekrana ekle**.

Güncelleme yayınladığında eski sürümün önbellekte kalmaması için `sw.js` içindeki `CACHE` adını artır (örn. `powerbuilding-v2`).

## GitHub ile otomatik yedek
Ayarlar → **GitHub ile otomatik yedek**: özel (private) bir depo ve yalnızca o depoya `Contents: Read and write` izni olan fine-grained token girilir.
Her antrenman bitince veriler o depodaki `data.json` dosyasına yazılır. İnternet yoksa bir sonraki açılışta tekrar denenir.
Yeni telefonda aynı depo + token girilip **GitHub'dan geri yükle** denir. Token yalnızca o cihazda saklanır, yedek dosyasına ve `data.json`'a yazılmaz.

## Şifre kilidi
Şifre zorunludur: ilk açılışta şifre oluşturulur, sonraki her açılışta sorulur. Yeni cihazda aynı ekrandan "GitHub'dan yükle" ile depo + token + şifre girilir. Veriler cihazda ve GitHub'daki `data.json`'da
AES-GCM 256 ile şifrelenir; anahtar şifreden PBKDF2-SHA256 (310.000 tur) ile türetilir (`js/crypto.js`, tarayıcının Web Crypto API'si).
Şifre hiçbir yere yazılmaz, unutulursa veri kurtarılamaz. Şifreli veriyi yükleyen cihazda kilit otomatik açılır (şifresiz yazılmasın diye).

## Her cihazda sadece şifreyle açılış
Ayarlar → GitHub → **"Diğer cihazlarda sadece şifreyle açılsın"**: GitHub bağlantısı (token dahil) şifreyle
şifrelenip (PBKDF2-SHA256 310.000 tur + AES-GCM) site deposuna `vault.json` olarak yazılır. Veri olmayan bir cihazda
site açılınca yalnızca şifre sorulur; şifre token'ı çözer, veriler GitHub'dan çekilir. Token düz metin olarak hiçbir
yerde yayınlanmaz. Şifre en az 8 karakter olmalı. Şifre değişince `vault.json` otomatik yenilenir.
Token'ın site deposuna da (Contents: Read and write) erişimi olmalı; yoksa uygulama dosyayı indirir, elle yüklenir.

## Birden fazla cihaz
GitHub bağlıysa uygulama açılışta, her kayıtta ve uygulamaya dönüldüğünde önce uzaktakini çeker, birleştirir, sonra yazar (`js/logic/merge.js`):
antrenmanlar id'ye göre birleşir; geri alınan antrenman ve silinen tartı için silme işareti tutulur (geri gelmez);
tartılar kayıt zamanına göre, ayarlar / program / ilerleme kendi zaman damgalarına göre seçilir (monoton damga, cihaz saati farkından etkilenmez).
Yazma, çekilen sürümün kimliğiyle (sha) yapılır; arada başka cihaz yazdıysa yeniden çekilip birleştirilir.
Şifre değişince GitHub kopyası hemen yeni şifreyle yazılır; diğer cihaz yeni şifreyi bir kez sorar ve benimser.

## Veri güvenliği
Veriler yalnızca o tarayıcıda durur. Tarayıcı verisini silmek veya başka telefona geçmek her şeyi siler:
**Ayarlar → JSON yedeği indir** ile düzenli yedek al.

---
*Bu program genel bir antrenman planıdır, tıbbi tavsiye değildir. Dirsek ağrısı geri gelirse fizyoterapiste başvur.*
