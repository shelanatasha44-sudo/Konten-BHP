/**
 * Pengingat H-1 penyumpahan (email ke petugas).
 * BELUM AKTIF sampai pasangPengingatSumpah() dijalankan sekali dari editor Apps Script.
 *
 * Tiap hari kerja pukul ±15.00 WIB, skrip memeriksa berkas yang disumpah pada hari kerja berikutnya
 * (Jumat → Sabtu s.d. Senin). Berkas yang masih kurang (Dokumen Penyumpahan belum dibuat atau kolom pokok kosong)
 * dikirim sebagai satu email ringkas ke petugas yang membuat/terakhir mengubah berkas (email di sheet Pengguna).
 * Bila petugas itu belum punya email, ringkasan dikirim ke Admin Utama.
 * Memakai fungsi yang sudah ada di Code.gs: berkas_(), daftarPengguna_(), log_().
 * Perlu izin tambahan: https://www.googleapis.com/auth/script.send_mail (tambahkan ke oauthScopes di appsscript.json).
 */
const PENGINGAT_JAM = 15;

function tglIso_(d) { return Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy-MM-dd'); }

/** Rentang tanggal yang diingatkan hari ini: setelah hari ini s.d. hari kerja berikutnya. Kosong di Sabtu/Minggu. */
function rentangPengingat_(sekarang) {
  const hariIni = new Date(tglIso_(sekarang) + 'T00:00:00+07:00');
  const dow = Number(Utilities.formatDate(sekarang, 'Asia/Jakarta', 'u')); // 1=Senin ... 7=Minggu
  if (dow >= 6) return null;
  const tambah = dow === 5 ? 3 : 1;
  const akhir = new Date(hariIni.getTime() + tambah * 864e5);
  return { dari: tglIso_(new Date(hariIni.getTime() + 864e5)), sampai: tglIso_(akhir) };
}

/** Kolom pokok yang dibutuhkan dokumen hari sumpah (pemeriksaan ringkas sisi server). */
function kurangBerkas_(r) {
  const k = [];
  const isi = function (v) { return String(v == null ? '' : v).trim() !== ''; };
  if (!isi(r.nama)) k.push('nama pemohon');
  if (!isi(r.nomorPenetapan)) k.push('nomor penetapan');
  if (!isi(r.tglPenetapan)) k.push('tanggal penetapan');
  if (!isi(r.alamat)) k.push('alamat pemohon');
  if (!isi(r.kelurahan)) k.push('kelurahan');
  if (!isi(r.waktu)) k.push('jam sumpah');
  if (!isi(r.tempat)) k.push('tempat sumpah');
  if (r.jenis === 'Perwalian' && !(r.anak || []).some(function (a) { return a && isi(a.nama); })) k.push('data anak');
  if (r.jenis !== 'Perwalian' && !(r.terampu && isi(r.terampu.nama))) k.push('data terampu');
  return k;
}

/** Susun daftar email tanpa mengirim apa pun (dipakai juga untuk uji coba). */
function susunPengingat_(sekarang) {
  const rg = rentangPengingat_(sekarang || new Date());
  if (!rg) return { rentang: null, email: [] };
  const pengguna = daftarPengguna_().filter(function (u) { return u.aktif; });
  const emailDari = function (uname) {
    const u = pengguna.find(function (x) { return x.username === uname; });
    return u && /@/.test(String(u.email || '')) ? String(u.email).trim().toLowerCase() : '';
  };
  const admin = pengguna.filter(function (u) { return u.role === 'superadmin' && /@/.test(String(u.email || '')); })
    .map(function (u) { return String(u.email).trim().toLowerCase(); });
  const per = {};
  berkas_(false).forEach(function (r) {
    if (!r.tglSumpah || r.tglSumpah < rg.dari || r.tglSumpah > rg.sampai) return;
    const kurang = kurangBerkas_(r);
    if (!kurang.length) return;
    const meta = r._meta || {};
    let tujuan = [emailDari(meta.dibuatOleh), emailDari(meta.diubahOleh)].filter(Boolean);
    if (!tujuan.length) tujuan = admin;
    tujuan.filter(function (e, i, a) { return a.indexOf(e) === i; }).forEach(function (e) {
      (per[e] = per[e] || []).push({ r: r, kurang: kurang });
    });
  });
  return {
    rentang: rg,
    email: Object.keys(per).map(function (e) {
      const L = per[e].sort(function (a, b) { return (a.r.tglSumpah + (a.r.waktu || '')).localeCompare(b.r.tglSumpah + (b.r.waktu || '')); });
      return { ke: e, subjek: 'Pengingat: ' + L.length + ' berkas penyumpahan ' + (rg.dari === rg.sampai ? 'besok' : 'mendatang') + ' masih perlu dilengkapi', isi: isiPengingat_(L) };
    })
  };
}

function isiPengingat_(L) {
  const BLN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  const tgl = function (s) { const p = String(s).split('-'); return Number(p[2]) + ' ' + BLN[Number(p[1]) - 1] + ' ' + p[0]; };
  let url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) {}
  return 'Berikut berkas penyumpahan yang jadwalnya sudah dekat tetapi masih perlu dilengkapi:\n\n' +
    L.map(function (x, i) {
      return (i + 1) + '. ' + (x.r.nama || '(tanpa nama)') + ' (' + (x.r.jenis || '-') + ')\n' +
        '   Sumpah: ' + tgl(x.r.tglSumpah) + (x.r.waktu ? ', ' + x.r.waktu : '') + (x.r.tempat ? ', ' + x.r.tempat : '') + '\n' +
        '   Masih kurang: ' + x.kurang.join(', ');
    }).join('\n\n') +
    '\n\nSilakan lengkapi di aplikasi Dokumen Penyumpahan' + (url ? ': ' + url : '.') +
    '\n\nEmail ini dikirim otomatis oleh aplikasi Dokumen Penyumpahan BHP Medan.';
}

/** Dijalankan pemicu harian. */
function kirimPengingatSumpah() {
  const s = susunPengingat_(new Date());
  s.email.forEach(function (m) {
    MailApp.sendEmail({ to: m.ke, subject: m.subjek, body: m.isi, name: 'Dokumen Penyumpahan BHP Medan' });
  });
  if (s.email.length) log_({ username: 'system', nama: 'Pengingat H-1' }, 'PENGINGAT_EMAIL', '', '', s.email.map(function (m) { return m.ke; }).join(', '));
}

/** Uji coba tanpa mengirim: lihat hasilnya di Log eksekusi. */
function cobaPengingatSumpah() {
  Logger.log(JSON.stringify(susunPengingat_(new Date()), null, 2));
}

/** Jalankan SEKALI dari editor untuk menyalakan; hapusPengingatSumpah() untuk mematikan. */
function pasangPengingatSumpah() {
  hapusPengingatSumpah();
  ScriptApp.newTrigger('kirimPengingatSumpah').timeBased().everyDays(1).atHour(PENGINGAT_JAM).inTimezone('Asia/Jakarta').create();
}
function hapusPengingatSumpah() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'kirimPengingatSumpah'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
