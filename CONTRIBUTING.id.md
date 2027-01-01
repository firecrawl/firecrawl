# Berkontribusi pada Firecrawl

Pertama-tama, terima kasih karena telah mempertimbangkan untuk berkontribusi pada Firecrawl! Kontribusi dari orang-orang seperti Anda membuat Firecrawl menjadi alat yang hebat.

## Memulai

Untuk mulai berkontribusi, ikuti langkah-langkah berikut:

1. Fork repositori di GitHub.
2. Clone fork Anda ke mesin lokal Anda.
3. Buat branch baru untuk perubahan Anda.
4. Buat perubahan Anda dan commit dengan pesan commit yang jelas.
5. Push perubahan Anda ke fork Anda di GitHub.
6. Kirim pull request ke repositori utama.

## Menyiapkan Lingkungan Pengembangan

Untuk menyiapkan lingkungan pengembangan, Anda perlu menginstal dependensi berikut:

- Docker

Setelah Anda menginstal dependensi, ikuti langkah-langkah berikut:

1. Clone repositori:

```bash
git clone https://github.com/firecrawl/firecrawl.git
```

2. Masuk ke direktori proyek:

```bash
cd firecrawl
```

3. Salin file `.env.example` di direktori root dan di `apps/api` ke `.env` dan isi variabel lingkungan yang diperlukan:

```bash
cp .env.example .env
cp apps/api/.env.example apps/api/.env
```

4. Jalankan Docker Compose untuk memulai layanan:

```bash
docker compose up
```

Perintah ini akan memulai semua layanan yang diperlukan, termasuk API dan worker.

Jika Anda ingin menjalankan API secara terpisah, Anda dapat melakukannya dengan mengikuti langkah-langkah di [README](apps/api/README.md).

## Mengirim Pull Request

Saat mengirim pull request, harap pastikan hal-hal berikut:

- Kode Anda mengikuti gaya dan konvensi pengkodean proyek.
- Perubahan Anda terdokumentasi dengan baik.
- Anda telah menyertakan tes untuk perubahan Anda, jika berlaku.
- Pull request Anda memiliki judul dan deskripsi yang jelas.

## Melaporkan Masalah

Jika Anda menemukan masalah, harap laporkan dengan membuat issue baru di GitHub. Berikan informasi sebanyak mungkin, termasuk langkah-langkah untuk mereproduksi masalah dan pesan kesalahan apa pun yang Anda terima.

## Panduan Gaya Kode

Harap ikuti panduan gaya kode proyek saat melakukan perubahan. Ini mencakup:

- Menggunakan nama variabel dan fungsi yang bermakna.
- Menulis kode yang jelas dan ringkas.
- Mengomentari kode Anda jika diperlukan.

## Lisensi

Dengan berkontribusi pada Firecrawl, Anda setuju bahwa kontribusi Anda akan dilisensikan di bawah [Lisensi MIT](LICENSE).

Terima kasih atas kontribusi Anda!
