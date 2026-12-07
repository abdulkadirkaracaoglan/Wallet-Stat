# Wallet Stat (web sürümü) – iPhone'a kurulum

Uygulama Safari'den bir kez yüklenir ve ana ekrana eklenir. Ondan sonra internetsiz çalışır ve süresi dolmaz.
Veriler sadece telefonunda durur, GitHub'a ya da başka bir yere gitmez.

## 1) Dosyaları ücretsiz olarak internete koy (GitHub Pages, bir kerelik)
1. https://github.com adresinden ücretsiz bir hesap aç.
2. Sağ üstten **+ → New repository**:
   - Repository name: `wallet-stat`
   - **Public** seç (ücretsiz Pages için gerekli; yayınlanan sadece kod, senin verilerin değil)
   - **Create repository**
3. Açılan sayfada **"uploading an existing file"** linkine tıkla.
4. Zip'i aç ve **içindeki dosyaları** (klasörün kendisini değil) sürükle:
   `index.html, style.css, app.js, sw.js, manifest.webmanifest, icon-192.png, icon-512.png, apple-touch-icon.png`
   Ardından **Commit changes**.
5. Repo'da **Settings → Pages**:
   - Source: **Deploy from a branch**
   - Branch: **main** / **(root)** → **Save**
6. 1–2 dakika bekle. Adresin şöyle olacak: `https://KULLANICIADIN.github.io/wallet-stat/`

## 2) iPhone'a ekle
1. Bu adresi iPhone'da **Safari** ile aç.
2. **Paylaş** butonu → **Ana Ekrana Ekle** → ("Web Uygulaması olarak aç" seçeneği varsa açık kalsın) → **Ekle**.
3. Bundan sonra uygulamayı **hep ana ekrandaki ikondan** aç ve verilerini orada gir.
   (Safari sekmesinde girilen veriler ana ekran uygulamasında görünmez, ikisi ayrı tutulur.)
4. İstersen test et: telefonu Uçak moduna al ve uygulamayı aç, yine çalışır.

## Gizlilik nasıl sağlanıyor?
- Veriler telefonda, tarayıcının yerel deposunda (localStorage) tutulur.
- `index.html` içindeki güvenlik kuralı (`connect-src 'none'`) sayfanın herhangi bir sunucuya
  bağlanmasını tarayıcı seviyesinde engeller. Kodda hata olsa bile veri dışarı gidemez.
- Analiz aracı, reklam, dış font ya da kütüphane yok. Her şey bu 8 dosyanın içinde.
- GitHub sadece kodu barındırır. İnternet varken uygulama açılışta kodun yeni sürümü var mı diye bakar
  (sadece dosya indirir, hiçbir veri göndermez). İnternet yoksa önbellekteki kopyayla açılır.

## Dikkat
- **Ana ekrandaki ikonu silersen veriler de silinir.** Ayarlar → *Yedek dosyası oluştur* ile ara sıra
  yedek al ve "Dosyalar > iPhone'umda" klasörüne kaydet. Geri yüklemek için *Yedekten geri yükle*.
- PIN kilidi verileri meraklı gözlerden korur, ama verileri şifrelemez.
- iPhone'u sıfırlarsan ya da yeni telefona geçersen yedek dosyasıyla taşıyabilirsin.

## Güncelleme yaparsan
Değişen dosyaları GitHub'a yükle, 2–3 dakika bekle. Telefonda uygulamayı tamamen kapatıp aç.
Ayarlar'ın en altındaki "Sürüm" yazısından yeni sürümün gelip gelmediğini görebilirsin; gelmediyse
"Güncellemeyi kontrol et"e bas. Veriler silinmez.

## Mac'te denemek istersen
Terminal'de klasöre girip `python3 -m http.server 8000` yaz, Safari'de `http://localhost:8000` adresini aç.
