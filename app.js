// =========================================================================
// KONFIGURASI BACKEND GOOGLE APPS SCRIPT SIPINTAR (SECURED CLIENT)
// =========================================================================
const GAS_URL = "https://script.google.com/macros/s/AKfycbxhr5Zg2_97-8YDPnz4sBk_QMYckXnOffmIclULwUpWw51M2eg0K10coB2hfZGJXwhiYQ/exec";
const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // Auto-logout jika diam 30 menit

let currentUser = null;
let authToken = null;
let tokenExpiresAt = 0;
let lastActivityTime = Date.now();
let sessionTimerInterval = null;

let riwayatList = [];
let jurnalList = [];
let nilaiRaporRows = [];
let activeDoc = null;
let kelasState = { kelasAktif: '', tanggal: '', rekap: { hadir: 0, sakit: 0, izin: 0, alpha: 0 } };
let adminKurikulumData = { rekapGuru: [], perangkat: [], jurnal: [], rekapNilai: [] };

const PANDUAN_MODUL = {
  "Capaian Pembelajaran (CP) dan Tujuan Pembelajaran (TP)": "Menyusun rumusan CP per fase dan menurunkan menjadi daftar TP terukur.",
  "Alur Tujuan Pembelajaran (ATP)": "Menyusun urutan logis TP beserta alokasi jam pelajaran dalam satu tahun ajaran.",
  "Program Tahunan (Prota)": "Menghitung distribusi pekan efektif dan alokasi JP per materi selama 1 tahun.",
  "Program Semester (Promes)": "Memetakan jadwal materi pokok ke dalam rincian bulan dan pekan per semester.",
  "Silabus Pembelajaran": "Menyusun tabel silabus lengkap (TP, Materi Pokok, Kegiatan, Penilaian, Sumber Belajar).",
  "Modul Ajar / RPP Lengkap": "Menghasilkan Modul Ajar / RPP lengkap dengan langkah pembelajaran & rubrik penilaian.",
  "Lembar Kerja Peserta Didik (LKPD)": "Membuat lembar aktivitas siswa siap cetak lengkap dengan petunjuk kerja & soal.",
  "Soal Harian dan Kuis Formatif": "Membuat latihan soal harian/kuis cepat beserta kunci jawaban dan pedoman penskoran.",
  "Asesmen Sumatif Lingkup Materi": "Menyusun soal evaluasi akhir bab/materi lengkap dengan kisi-kisi & kunci jawaban.",
  "Soal STS (Sumatif Tengah Semester) dan SAS (Sumatif Akhir Semester)": "Menyusun paket soal ujian tengah/akhir semester (PG & Uraian HOTS) beserta kisi-kisi.",
  "Paket Lengkap Siap Supervisi Akademik": "Menyusun dokumen perangkat supervisi terpadu (Telaah RPP, Instrumen Observasi, & Modul).",
  "Template Administrasi Kelas & Kalender Akademik Guru": "Membuat format daftar hadir, jurnal harian guru, catatan bimbingan, & jadwal mengajar."
};

// Sanitasi output HTML untuk mencegah XSS saat merender data dari database
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Validasi client-side terhadap pola injeksi SQL / karakter berbahaya
function assertCleanInput(text, fieldName = 'Input') {
  const val = String(text || '');
  if (/(\b(union\s+select|drop\s+table|insert\s+into|delete\s+from|update\s+\w+\s+set|exec\s*\()\b|--|\/\*|\*\/)/i.test(val)) {
    throw new Error(`${fieldName} mengandung karakter/perintah yang diblokir sistem keamanan.`);
  }
  return val;
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toast-container');
  const el = document.createElement('div');
  const bg = {
    info: 'bg-blue-600',
    success: 'bg-emerald-600',
    error: 'bg-red-600',
    warning: 'bg-amber-500'
  }[type] || 'bg-blue-600';

  el.className = `${bg} text-white px-4 py-3 rounded-lg shadow-lg text-xs font-semibold flex items-center gap-2`;
  el.innerHTML = `<i class="fa-solid fa-circle-info"></i> <span>${escapeHtml(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function callGAS(action, payload = {}) {
  const syncEl = document.getElementById('sync-text');
  if (syncEl) syncEl.innerText = 'Menyinkronkan...';

  try {
    const res = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: action,
        token: authToken, // Wajib disertakan pada setiap request terautentikasi
        payload: payload
      })
    });
    const data = await res.json();
    if (syncEl) syncEl.innerText = 'Tersinkronisasi & Terproteksi';

    // Jika token expired di server atau RBAC menolak akses
    if (data.status === 'unauthorized') {
      alert(data.message || 'Sesi login telah berakhir. Silakan login kembali.');
      handleLogout();
      return data;
    }

    return data;
  } catch (err) {
    if (syncEl) syncEl.innerText = 'Koneksi Terputus';
    showToast('Gagal menghubungi server Apps Script.', 'error');
    return { status: 'error', message: err.toString() };
  }
}

// =========================================================================
// TIME LOGIN & IDLE SESSION MONITOR
// =========================================================================
function startSessionMonitor() {
  lastActivityTime = Date.now();
  ['click', 'keypress', 'mousemove', 'scroll'].forEach(evt => {
    window.addEventListener(evt, () => { lastActivityTime = Date.now(); }, { passive: true });
  });

  if (sessionTimerInterval) clearInterval(sessionTimerInterval);
  sessionTimerInterval = setInterval(() => {
    const now = Date.now();
    const remainingMs = tokenExpiresAt - now;
    const idleMs = now - lastActivityTime;

    if (remainingMs <= 0) {
      clearInterval(sessionTimerInterval);
      alert('Waktu sesi login (4 Jam) telah habis. Silakan masuk kembali.');
      handleLogout();
      return;
    }

    if (idleMs >= IDLE_TIMEOUT_MS) {
      clearInterval(sessionTimerInterval);
      alert('Anda tidak aktif selama 30 menit. Demi keamanan, sesi telah dikunci otomatis.');
      handleLogout();
      return;
    }

    const hrs = String(Math.floor(remainingMs / 3600000)).padStart(2, '0');
    const mins = String(Math.floor((remainingMs % 3600000) / 60000)).padStart(2, '0');
    const secs = String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, '0');
    const cdEl = document.getElementById('session-countdown');
    if (cdEl) cdEl.innerText = `${hrs}:${mins}:${secs}`;
  }, 1000);
}

window.onload = () => {
  const savedUser = sessionStorage.getItem('sipintar_user');
  const savedToken = sessionStorage.getItem('sipintar_token');
  const savedExp = Number(sessionStorage.getItem('sipintar_exp') || 0);

  if (savedUser && savedToken && savedExp > Date.now()) {
    currentUser = JSON.parse(savedUser);
    authToken = savedToken;
    tokenExpiresAt = savedExp;
    initApp();
  } else {
    sessionStorage.clear();
  }
};

function updatePanduanTopik() {
  const jenis = document.getElementById('gen-jenis').value;
  const hint = document.getElementById('panduan-modul-hint');
  if (hint) hint.innerText = PANDUAN_MODUL[jenis] || '';
}

async function handleLogin() {
  const btn = document.getElementById('btn-login');
  const errBox = document.getElementById('login-error');
  errBox.classList.add('hidden');

  try {
    const username = assertCleanInput(document.getElementById('username').value, 'Username');
    const password = assertCleanInput(document.getElementById('password').value, 'Password');

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Memverifikasi Kredensial...';

    const res = await callGAS('login', { username, password });

    if (res.status === 'success' && res.token) {
      currentUser = res.data;
      authToken = res.token;
      tokenExpiresAt = res.expiresAt || (Date.now() + 4 * 60 * 60 * 1000);

      sessionStorage.setItem('sipintar_user', JSON.stringify(currentUser));
      sessionStorage.setItem('sipintar_token', authToken);
      sessionStorage.setItem('sipintar_exp', String(tokenExpiresAt));

      initApp();
    } else {
      errBox.innerText = res.message || 'Login gagal.';
      errBox.classList.remove('hidden');
    }
  } catch (e) {
    errBox.innerText = e.message;
    errBox.classList.remove('hidden');
  }

  btn.disabled = false;
  btn.innerText = 'Masuk ke Sipintar';
}

function handleLogout() {
  sessionStorage.clear();
  location.reload();
}

async function initApp() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('main-app-view').classList.remove('hidden');

  document.getElementById('user-name-display').innerText = currentUser.nama;
  document.getElementById('user-role-display').innerText = `${currentUser.jabatan} (${currentUser.userId})`;
  document.getElementById('user-initial').innerText = currentUser.nama.charAt(0).toUpperCase();

  startSessionMonitor();

  const today = new Date().toISOString().substring(0, 10);
  if (document.getElementById('pilih-tanggal-presensi')) document.getElementById('pilih-tanggal-presensi').value = today;
  if (document.getElementById('jrn-tanggal')) document.getElementById('jrn-tanggal').value = today;

  // Penerapan RBAC pada Tampilan Menu Sidebar
  const roles = currentUser.roles || [];
  if (roles.includes('ADMIN_KURIKULUM')) {
    document.getElementById('menu-admin-kurikulum').classList.remove('hidden');
  }
  if (roles.includes('TENDIK') || roles.includes('ADMIN_KURIKULUM')) {
    document.getElementById('menu-tendik').classList.remove('hidden');
  }
  if (!roles.includes('TENDIK') || roles.includes('GURU')) {
    document.getElementById('menu-guru').classList.remove('hidden');
    if (currentUser.mapel) {
      document.getElementById('gen-mapel').value = currentUser.mapel;
      document.getElementById('jrn-mapel').value = currentUser.mapel;
      document.getElementById('nr-mapel').value = currentUser.mapel;
    }
    await muatJurnalGuru();
  }
  initFormTendikDefault();

  await muatRiwayat();
  if (roles.includes('ADMIN_KURIKULUM') && String(currentUser.userId).startsWith('ADMIN')) {
    switchTab('admin-kurikulum');
  } else {
    switchTab('dashboard');
  }
}

function switchTab(tabId) {
  document.querySelectorAll('.page-view').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.sidebar-menu-item').forEach(el => el.classList.remove('active'));

  const target = document.getElementById(`view-${tabId}`);
  if (target) target.classList.remove('hidden');

  const navItem = Array.from(document.querySelectorAll('.sidebar-menu-item')).find(el => el.getAttribute('onclick')?.includes(`'${tabId}'`));
  if (navItem) navItem.classList.add('active');

  const titles = {
    'dashboard': 'Dashboard Sipintar',
    'admin-kurikulum': 'Monitoring Waka Bidang Kurikulum',
    'generator': 'Generator 12 Perangkat Ajar AI',
    'arsip-guru': 'Arsip Perangkat Ajar & Paket Siap Supervisi',
    'kelas-presensi': 'Data Kelas Saya & Rekap Presensi',
    'jurnal-mengajar': 'Jurnal Mengajar Harian (+PKG 25%)',
    'nilai-rapor': 'Buku Nilai, Rekap & Deskripsi Rapor AI',
    'tendik': 'Workspace Kinerja Tenaga Kependidikan',
    'print': 'Pratinjau Cetak Dokumen Resmi'
  };
  if (titles[tabId]) document.getElementById('page-title').innerText = titles[tabId];

  if (tabId === 'admin-kurikulum' && !adminKurikulumData.rekapGuru.length) {
    muatDataAdminKurikulum();
  }
  if (tabId === 'kelas-presensi' && !document.getElementById('pilih-kelas-select').options.length) {
    muatDataKelasPresensi();
  }
  if (tabId === 'nilai-rapor' && !document.getElementById('nr-kelas').options.length) {
    muatNilaiKelas();
  }
}

function goQuickAction() {
  switchTab(currentUser.tipeAkun === 'TENDIK' ? 'tendik' : 'generator');
}

async function muatRiwayat() {
  const res = await callGAS('getRiwayat');
  if (res.status !== 'success') return;

  riwayatList = res.data || [];
  const bulanIni = new Date().toISOString().substring(0, 7);
  const countBulanIni = riwayatList.filter(x => String(x.Periode || x.Tanggal).startsWith(bulanIni)).length;

  document.getElementById('dash-total-dok').innerText = riwayatList.length;
  document.getElementById('dash-bulan-ini').innerText = countBulanIni;

  if (currentUser.tipeAkun === 'TENDIK') {
    renderTendikList();
  } else {
    renderGuruList();
  }
}

function renderGuruList() {
  const recentBox = document.getElementById('dash-recent-list');
  const tableBody = document.getElementById('table-arsip-guru');
  const filterVal = document.getElementById('filter-jenis-arsip')?.value || 'ALL';

  if (!riwayatList.length) {
    recentBox.innerHTML = '<p class="text-gray-400 text-xs">Belum ada perangkat ajar yang dibuat. Klik "Buat Baru" untuk mulai.</p>';
    tableBody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">Belum ada arsip perangkat ajar.</td></tr>';
    return;
  }

  recentBox.innerHTML = riwayatList.slice(0, 5).map((item, idx) => `
    <div onclick="bukaFormatCetak(riwayatList[${idx}])" class="cursor-pointer p-3 rounded-lg bg-gray-50 hover:bg-blue-50 border border-gray-200 flex justify-between items-center transition">
      <div>
        <span class="text-xs font-bold text-blue-600">${escapeHtml(item.Jenis_Dokumen)} • ${escapeHtml(item.Mata_Pelajaran)} (${escapeHtml(item.Kelas)})</span>
        <p class="font-semibold text-gray-800 text-sm">${escapeHtml(item.Topik)}</p>
      </div>
      <span class="text-xs text-gray-500">${escapeHtml(item.Tanggal)}</span>
    </div>
  `).join('');

  const filtered = riwayatList
    .map((item, originalIdx) => ({ item, originalIdx }))
    .filter(({ item }) => filterVal === 'ALL' || String(item.Jenis_Dokumen).toLowerCase().includes(filterVal.toLowerCase()));

  if (!filtered.length) {
    tableBody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">Tidak ada dokumen dengan filter ini.</td></tr>';
    return;
  }

  tableBody.innerHTML = filtered.map(({ item, originalIdx }) => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3 text-center">
        <input type="checkbox" class="arsip-checkbox" value="${originalIdx}" />
      </td>
      <td class="p-3 text-xs">${escapeHtml(item.Tanggal)}</td>
      <td class="p-3 font-semibold text-blue-700 text-xs">${escapeHtml(item.Jenis_Dokumen)}</td>
      <td class="p-3 text-xs">${escapeHtml(item.Mata_Pelajaran)} • ${escapeHtml(item.Kelas)}</td>
      <td class="p-3 text-xs max-w-xs truncate">${escapeHtml(item.Topik)}</td>
      <td class="p-3 text-center whitespace-nowrap">
        <button onclick="bukaFormatCetak(riwayatList[${originalIdx}])" class="bg-indigo-100 text-indigo-700 px-2.5 py-1.5 rounded text-xs font-bold hover:bg-indigo-200 mr-1">
          <i class="fa-solid fa-print mr-1"></i> Cetak
        </button>
        <button onclick="handleHapusDokumen('${escapeHtml(item.ID_Perangkat)}')" class="bg-red-100 text-red-700 px-2.5 py-1.5 rounded text-xs font-bold hover:bg-red-200" title="Hapus Dokumen">
          <i class="fa-solid fa-trash"></i>
        </button>
      </td>
    </tr>
  `).join('');
}

async function handleHapusDokumen(idPerangkat) {
  if (!confirm('Yakin ingin menghapus dokumen perangkat ajar ini? Skor PKG akan disesuaikan ulang.')) return;

  const res = await callGAS('hapusPerangkatAI', { idPerangkat });

  if (res.status === 'success') {
    showToast(res.message, 'success');
    await muatRiwayat();
    if (currentUser.roles?.includes('ADMIN_KURIKULUM')) {
      muatDataAdminKurikulum();
    }
  } else {
    showToast(res.message || 'Gagal menghapus dokumen.', 'error');
  }
}

// =========================================================================
// HALAMAN ADMIN / WAKA BIDANG KURIKULUM
// =========================================================================
async function muatDataAdminKurikulum() {
  const res = await callGAS('getMonitoringKurikulum');
  if (res.status !== 'success') {
    showToast(res.message || 'Akses ditolak.', 'error');
    return;
  }

  adminKurikulumData = res;
  document.getElementById('adm-total-guru').innerText = res.summary.totalGuru;
  document.getElementById('adm-total-perangkat').innerText = res.summary.totalPerangkat;
  document.getElementById('adm-total-jurnal').innerText = res.summary.totalJurnal;
  document.getElementById('adm-total-rapor').innerText = res.summary.totalKelasRapor;

  const filterSelect = document.getElementById('adm-filter-guru');
  const currentVal = filterSelect.value;
  filterSelect.innerHTML = '<option value="ALL">Semua Guru</option>' +
    res.rekapGuru.map(g => `<option value="${escapeHtml(g.guruId)}">${escapeHtml(g.nama)} (${escapeHtml(g.mapel)})</option>`).join('');
  if (currentVal) filterSelect.value = currentVal;

  renderAdminKurikulumTables();
}

function switchSubTabAdmin(subName) {
  ['rekap', 'perangkat', 'jurnal', 'nilai'].forEach(name => {
    document.getElementById(`adm-subtab-${name}`).classList.add('hidden');
    const btn = document.getElementById(`subtab-btn-${name}`);
    btn.className = 'px-3.5 py-2 rounded-lg text-xs font-bold bg-gray-100 text-gray-700';
  });
  document.getElementById(`adm-subtab-${subName}`).classList.remove('hidden');
  document.getElementById(`subtab-btn-${subName}`).className = 'px-3.5 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white';
}

function renderAdminKurikulumTables() {
  const filterGuru = document.getElementById('adm-filter-guru').value;

  const listRekap = adminKurikulumData.rekapGuru.filter(g => filterGuru === 'ALL' || g.guruId === filterGuru);
  document.getElementById('adm-table-rekap').innerHTML = listRekap.map(g => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3"><div class="font-semibold text-gray-800">${escapeHtml(g.nama)}</div><div class="text-[11px] text-gray-400">NIP: ${escapeHtml(g.nip)}</div></td>
      <td class="p-3">${escapeHtml(g.mapel)}</td>
      <td class="p-3 text-center font-bold text-blue-600">${g.jmlPerangkat}</td>
      <td class="p-3 text-center font-bold text-emerald-600">${g.jmlJurnal}</td>
      <td class="p-3 text-center font-bold text-purple-600">${g.kelasDinilai}</td>
      <td class="p-3 text-center font-bold">${g.skorPKG}</td>
      <td class="p-3 text-center"><span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">${escapeHtml(g.predikatPKG)}</span></td>
    </tr>
  `).join('') || '<tr><td colspan="7" class="p-4 text-center text-gray-400">Data kosong.</td></tr>';

  const listPerangkat = adminKurikulumData.perangkat
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => filterGuru === 'ALL' || p.GuruID === filterGuru);

  document.getElementById('adm-table-perangkat').innerHTML = listPerangkat.map(({ p, idx }) => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${escapeHtml(p.Tanggal)}</td>
      <td class="p-3 font-semibold text-gray-800">${escapeHtml(p.Nama_Guru)}</td>
      <td class="p-3 text-blue-700 font-semibold">${escapeHtml(p.Jenis_Dokumen)}</td>
      <td class="p-3">${escapeHtml(p.Mata_Pelajaran)} • ${escapeHtml(p.Kelas)}</td>
      <td class="p-3 max-w-xs truncate">${escapeHtml(p.Topik)}</td>
      <td class="p-3 text-center whitespace-nowrap">
        <button onclick="bukaFormatCetak(adminKurikulumData.perangkat[${idx}])" class="bg-indigo-100 text-indigo-700 px-2.5 py-1.5 rounded font-bold hover:bg-indigo-200 mr-1">
          <i class="fa-solid fa-eye mr-1"></i> Cek & Cetak
        </button>
        <button onclick="handleHapusDokumen('${escapeHtml(p.ID_Perangkat)}')" class="bg-red-100 text-red-700 px-2.5 py-1.5 rounded font-bold hover:bg-red-200" title="Hapus Dokumen">
          <i class="fa-solid fa-trash"></i>
        </button>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="6" class="p-4 text-center text-gray-400">Belum ada perangkat ajar.</td></tr>';

  const listJurnal = adminKurikulumData.jurnal.filter(j => filterGuru === 'ALL' || String(j.ID_Guru || j.GuruID) === filterGuru);
  document.getElementById('adm-table-jurnal').innerHTML = listJurnal.map(j => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${escapeHtml(j.Tanggal)} <span class="text-gray-400">(Jam ${escapeHtml(j.Jam_Ke)})</span></td>
      <td class="p-3 font-semibold text-gray-800">${escapeHtml(j.Nama_Guru)}</td>
      <td class="p-3">${escapeHtml(j.Kelas)} • ${escapeHtml(j.Mata_Pelajaran)}</td>
      <td class="p-3">${escapeHtml(j.Materi_Pokok)}</td>
      <td class="p-3 text-center font-semibold">H:${j.Hadir} | S:${j.Sakit} | I:${j.Izin} | A:${j.Alpha}</td>
    </tr>
  `).join('') || '<tr><td colspan="5" class="p-4 text-center text-gray-400">Belum ada jurnal mengajar.</td></tr>';

  const listNilai = adminKurikulumData.rekapNilai.filter(n => filterGuru === 'ALL' || n.guruId === filterGuru);
  document.getElementById('adm-table-nilai').innerHTML = listNilai.map(n => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${escapeHtml(n.tahunAjaran)} (${escapeHtml(n.semester)})</td>
      <td class="p-3 font-semibold text-gray-800">${escapeHtml(n.namaGuru)}</td>
      <td class="p-3">${escapeHtml(n.kelas)} • ${escapeHtml(n.mapel)}</td>
      <td class="p-3 text-center font-bold">${n.jumlahSiswa} Siswa</td>
      <td class="p-3 text-center font-bold text-emerald-600">${n.sudahDeskripsi} / ${n.jumlahSiswa} Terisi</td>
      <td class="p-3 text-gray-500">${escapeHtml(n.updatedAt)}</td>
    </tr>
  `).join('') || '<tr><td colspan="6" class="p-4 text-center text-gray-400">Belum ada data nilai rapor.</td></tr>';
}

// =========================================================================
// TAHAP 2: DATA KELAS, PRESENSI & JURNAL MENGAJAR
// =========================================================================
async function muatDataKelasPresensi() {
  const selectEl = document.getElementById('pilih-kelas-select');
  const tglEl = document.getElementById('pilih-tanggal-presensi');
  const tbody = document.getElementById('table-siswa-kelas');

  tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-gray-400">Memuat data siswa & presensi...</td></tr>';

  const res = await callGAS('getDataKelasPresensi', {
    kelas: selectEl.value,
    tanggal: tglEl.value
  });

  if (res.status !== 'success') {
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-red-500">Gagal memuat data kelas.</td></tr>';
    return;
  }

  if (!selectEl.options.length && res.daftarKelas.length) {
    selectEl.innerHTML = res.daftarKelas.map(k => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join('');
    selectEl.value = res.kelasAktif;
  }

  kelasState = {
    kelasAktif: res.kelasAktif,
    tanggal: res.tanggal,
    rekap: res.rekap
  };

  document.getElementById('kls-total').innerText = res.siswa.length;
  document.getElementById('kls-hadir').innerText = res.rekap.hadir;
  document.getElementById('kls-sakit').innerText = res.rekap.sakit;
  document.getElementById('kls-izin').innerText = res.rekap.izin;
  document.getElementById('kls-alpha').innerText = res.rekap.alpha;

  if (!res.siswa.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-gray-400">Belum ada data siswa pada kelas ini.</td></tr>';
    return;
  }

  tbody.innerHTML = res.siswa.map(s => {
    const badgeColor = String(s.statusPresensi).toLowerCase().includes('hadir')
      ? 'bg-emerald-100 text-emerald-700'
      : 'bg-amber-100 text-amber-700';
    return `
      <tr class="border-b hover:bg-gray-50">
        <td class="p-3 text-xs">${s.no}</td>
        <td class="p-3 text-xs font-mono">${escapeHtml(s.nis)}</td>
        <td class="p-3 font-semibold text-gray-800 text-xs">${escapeHtml(s.nama)}</td>
        <td class="p-3 text-xs">${escapeHtml(s.jk)}</td>
        <td class="p-3 text-center">
          <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${badgeColor}">${escapeHtml(s.statusPresensi)}</span>
        </td>
      </tr>
    `;
  }).join('');
}

function lanjutIsiJurnalDariKelas() {
  if (kelasState.kelasAktif) document.getElementById('jrn-kelas').value = kelasState.kelasAktif;
  if (kelasState.tanggal) document.getElementById('jrn-tanggal').value = kelasState.tanggal;
  document.getElementById('jrn-hadir').value = kelasState.rekap.hadir;
  document.getElementById('jrn-sakit').value = kelasState.rekap.sakit;
  document.getElementById('jrn-izin').value = kelasState.rekap.izin;
  document.getElementById('jrn-alpha').value = kelasState.rekap.alpha;

  if (riwayatList.length && !document.getElementById('jrn-materi').value) {
    document.getElementById('jrn-materi').value = riwayatList[0].Topik || '';
  }

  switchTab('jurnal-mengajar');
  showToast('Data kehadiran kelas otomatis disalin ke form Jurnal Mengajar!', 'info');
}

async function handleSimpanJurnal() {
  const btn = document.getElementById('btn-simpan-jurnal');
  try {
    const payload = {
      tanggal: document.getElementById('jrn-tanggal').value,
      jamKe: assertCleanInput(document.getElementById('jrn-jam').value, 'Jam Pelajaran'),
      kelas: assertCleanInput(document.getElementById('jrn-kelas').value, 'Kelas'),
      mapel: assertCleanInput(document.getElementById('jrn-mapel').value, 'Mata Pelajaran'),
      materiPokok: assertCleanInput(document.getElementById('jrn-materi').value, 'Materi Pokok'),
      hadir: document.getElementById('jrn-hadir').value,
      sakit: document.getElementById('jrn-sakit').value,
      izin: document.getElementById('jrn-izin').value,
      alpha: document.getElementById('jrn-alpha').value,
      catatan: assertCleanInput(document.getElementById('jrn-catatan').value, 'Catatan')
    };

    btn.disabled = true;
    btn.innerText = 'Menyimpan Jurnal...';

    const res = await callGAS('simpanJurnalMengajar', payload);
    btn.disabled = false;
    btn.innerText = 'Simpan Jurnal & Update Skor PKG';

    if (res.status === 'success') {
      showToast(res.message, 'success');
      document.getElementById('jrn-materi').value = '';
      document.getElementById('jrn-catatan').value = '';
      await muatJurnalGuru();
    } else {
      showToast(res.message || 'Gagal menyimpan jurnal.', 'error');
    }
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function muatJurnalGuru() {
  const res = await callGAS('getJurnalGuru');
  if (res.status !== 'success') return;

  jurnalList = res.data || [];
  if (document.getElementById('dash-total-jurnal')) {
    document.getElementById('dash-total-jurnal').innerText = jurnalList.length;
  }

  const box = document.getElementById('list-jurnal-guru');
  if (!box) return;

  if (!jurnalList.length) {
    box.innerHTML = '<p class="text-gray-400 text-xs">Belum ada catatan jurnal mengajar.</p>';
    return;
  }

  box.innerHTML = jurnalList.map(j => `
    <div class="p-3.5 rounded-lg bg-gray-50 border border-gray-200">
      <div class="flex justify-between items-center mb-1">
        <span class="text-xs font-bold text-blue-600">${escapeHtml(j.Tanggal)} • Jam Ke-${escapeHtml(j.Jam_Ke)} • Kelas ${escapeHtml(j.Kelas)}</span>
        <span class="text-[11px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-semibold">
          H:${j.Hadir} | S:${j.Sakit} | I:${j.Izin} | A:${j.Alpha}
        </span>
      </div>
      <p class="font-semibold text-gray-800">${escapeHtml(j.Mata_Pelajaran)} — ${escapeHtml(j.Materi_Pokok)}</p>
      <p class="text-xs text-gray-500 mt-0.5">${escapeHtml(j.Catatan || '-')}</p>
    </div>
  `).join('');
}

// =========================================================================
// TAHAP 3: BUKU NILAI, REKAP NILAI RAPOR & DESKRIPSI RAPOR AI
// =========================================================================
async function muatNilaiKelas() {
  const selectEl = document.getElementById('nr-kelas');
  const mapelEl = document.getElementById('nr-mapel');
  const tbody = document.getElementById('table-nilai-rapor');

  if (!mapelEl.value.trim()) {
    mapelEl.value = currentUser.mapel || 'Mata Pelajaran';
  }

  tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-gray-400">Memuat daftar siswa & data nilai...</td></tr>';

  const res = await callGAS('getNilaiKelas', {
    kelas: selectEl.value,
    mapel: mapelEl.value,
    semester: document.getElementById('nr-semester').value,
    tahunAjaran: document.getElementById('nr-tahun').value
  });

  if (res.status !== 'success') {
    tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-red-500">Gagal memuat data nilai kelas.</td></tr>';
    return;
  }

  if (!selectEl.options.length && res.daftarKelas.length) {
    selectEl.innerHTML = res.daftarKelas.map(k => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join('');
    selectEl.value = res.kelasAktif;
  }

  nilaiRaporRows = res.rows || [];
  if (riwayatList.length && !document.getElementById('nr-materi-tp').value) {
    document.getElementById('nr-materi-tp').value = riwayatList[0].Topik || '';
  }

  renderTabelNilaiRapor();
}

function renderTabelNilaiRapor() {
  const tbody = document.getElementById('table-nilai-rapor');
  if (!nilaiRaporRows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-gray-400">Belum ada data siswa pada kelas ini.</td></tr>';
    return;
  }

  tbody.innerHTML = nilaiRaporRows.map((r, idx) => `
    <tr class="border-b hover:bg-gray-50 align-top">
      <td class="p-2.5">${r.no}</td>
      <td class="p-2.5">
        <div class="font-semibold text-gray-800">${escapeHtml(r.nama)}</div>
        <div class="text-[11px] text-gray-400">NIS: ${escapeHtml(r.nis)}</div>
      </td>
      <td class="p-2 text-center">
        <input type="number" min="0" max="100" value="${r.formatif}" oninput="hitungNilaiBaris(${idx}, 'formatif', this.value)" class="w-16 p-1.5 border border-gray-300 rounded text-center" />
      </td>
      <td class="p-2 text-center">
        <input type="number" min="0" max="100" value="${r.sts}" oninput="hitungNilaiBaris(${idx}, 'sts', this.value)" class="w-16 p-1.5 border border-gray-300 rounded text-center" />
      </td>
      <td class="p-2 text-center">
        <input type="number" min="0" max="100" value="${r.sas}" oninput="hitungNilaiBaris(${idx}, 'sas', this.value)" class="w-16 p-1.5 border border-gray-300 rounded text-center" />
      </td>
      <td class="p-2.5 text-center font-bold text-blue-700 bg-blue-50/50" id="nr-akhir-${idx}">${r.nilaiRapor}</td>
      <td class="p-2.5 text-center font-bold" id="nr-pred-${idx}">${escapeHtml(r.predikat)}</td>
      <td class="p-2">
        <div class="flex gap-1.5 items-start">
          <textarea id="nr-desk-${idx}" rows="2" oninput="nilaiRaporRows[${idx}].deskripsi = this.value" placeholder="Klik Buat Deskripsi Rapor AI atau ketik manual..." class="w-full p-1.5 border border-gray-300 rounded text-[11px] leading-snug">${escapeHtml(r.deskripsi)}</textarea>
          <button onclick="copyDeskripsiSiswa(${idx})" title="Salin Deskripsi" class="p-1.5 bg-gray-100 hover:bg-gray-200 rounded text-gray-600 shrink-0">
            <i class="fa-solid fa-copy"></i>
          </button>
        </div>
      </td>
    </tr>
  `).join('');
}

function hitungNilaiBaris(idx, field, val) {
  nilaiRaporRows[idx][field] = val === '' ? '' : Math.min(100, Math.max(0, Number(val)));
  const f = Number(nilaiRaporRows[idx].formatif) || 0;
  const sts = Number(nilaiRaporRows[idx].sts) || 0;
  const sas = Number(nilaiRaporRows[idx].sas) || 0;

  if (nilaiRaporRows[idx].formatif === '' && nilaiRaporRows[idx].sts === '' && nilaiRaporRows[idx].sas === '') {
    nilaiRaporRows[idx].nilaiRapor = '';
    nilaiRaporRows[idx].predikat = '';
  } else {
    const akhir = Math.round((f * 0.40) + (sts * 0.30) + (sas * 0.30));
    const pred = akhir >= 90 ? 'A' : (akhir >= 80 ? 'B' : (akhir >= 70 ? 'C' : 'D'));
    nilaiRaporRows[idx].nilaiRapor = akhir;
    nilaiRaporRows[idx].predikat = pred;
  }

  document.getElementById(`nr-akhir-${idx}`).innerText = nilaiRaporRows[idx].nilaiRapor;
  document.getElementById(`nr-pred-${idx}`).innerText = nilaiRaporRows[idx].predikat;
}

function copyDeskripsiSiswa(idx) {
  const teks = nilaiRaporRows[idx]?.deskripsi || '';
  if (!teks) return showToast('Deskripsi masih kosong.', 'warning');
  navigator.clipboard.writeText(teks);
  showToast(`Deskripsi rapor ${nilaiRaporRows[idx].nama} disalin!`, 'success');
}

async function generateDeskripsiRaporSemua() {
  const btn = document.getElementById('btn-ai-rapor');
  const oldHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Menyusun Deskripsi AI...';

  const res = await callGAS('generateDeskripsiRaporAI', {
    mapel: document.getElementById('nr-mapel').value,
    kelas: document.getElementById('nr-kelas').value,
    materiTP: document.getElementById('nr-materi-tp').value,
    siswaList: nilaiRaporRows.map(r => ({
      siswaId: r.siswaId,
      nama: r.nama,
      nilaiRapor: r.nilaiRapor,
      predikat: r.predikat
    }))
  });

  btn.disabled = false;
  btn.innerHTML = oldHtml;

  if (res.status === 'success') {
    const mapDesc = {};
    (res.descriptions || []).forEach(d => {
      mapDesc[String(d.siswaId).trim()] = d.deskripsi;
    });

    nilaiRaporRows.forEach((r, idx) => {
      if (mapDesc[String(r.siswaId).trim()]) {
        r.deskripsi = mapDesc[String(r.siswaId).trim()];
        const ta = document.getElementById(`nr-desk-${idx}`);
        if (ta) ta.value = r.deskripsi;
      }
    });
    showToast('Deskripsi rapor seluruh siswa berhasil dibuat otomatis!', 'success');
  } else {
    showToast(res.message || 'Gagal membuat deskripsi rapor.', 'error');
  }
}

async function simpanSemuaNilaiRapor() {
  if (!nilaiRaporRows.length) return showToast('Tidak ada data nilai untuk disimpan.', 'warning');
  const btn = document.getElementById('btn-simpan-rapor');
  btn.disabled = true;
  btn.innerText = 'Menyimpan...';

  const res = await callGAS('simpanNilaiRapor', {
    kelas: document.getElementById('nr-kelas').value,
    mapel: document.getElementById('nr-mapel').value,
    semester: document.getElementById('nr-semester').value,
    tahunAjaran: document.getElementById('nr-tahun').value,
    rows: nilaiRaporRows
  });

  btn.disabled = false;
  btn.innerHTML = '<i class="fa-solid fa-floppy-disk mr-1"></i> Simpan Nilai Rapor';

  if (res.status === 'success') {
    showToast(res.message, 'success');
  } else {
    showToast(res.message || 'Gagal menyimpan nilai rapor.', 'error');
  }
}

function cetakRekapRapor() {
  if (!nilaiRaporRows.length) return showToast('Muat daftar siswa terlebih dahulu.', 'warning');
  const kelas = document.getElementById('nr-kelas').value;
  const mapel = document.getElementById('nr-mapel').value;
  const sem = document.getElementById('nr-semester').value;
  const ta = document.getElementById('nr-tahun').value;

  document.getElementById('print-judul-dok').innerText = `LEGER REKAP NILAI & DESKRIPSI RAPOR (${sem.toUpperCase()} ${ta})`;
  document.getElementById('print-mapel').innerText = mapel;
  document.getElementById('print-kelas').innerText = kelas;
  document.getElementById('print-topik').innerText = document.getElementById('nr-materi-tp').value || '-';
  document.getElementById('print-guru').innerText = currentUser.nama;
  document.getElementById('print-ttd-guru').innerText = currentUser.nama;
  document.getElementById('print-nip-guru').innerText = currentUser.nip || '-';
  document.getElementById('print-tanggal').innerText = new Date().toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric'
  });

  const rowsHtml = nilaiRaporRows.map(r => `
    <tr>
      <td style="text-align:center;">${r.no}</td>
      <td>${escapeHtml(r.nis)}</td>
      <td>${escapeHtml(r.nama)}</td>
      <td style="text-align:center;">${r.formatif}</td>
      <td style="text-align:center;">${r.sts}</td>
      <td style="text-align:center;">${r.sas}</td>
      <td style="text-align:center; font-weight:bold;">${r.nilaiRapor}</td>
      <td style="text-align:center; font-weight:bold;">${escapeHtml(r.predikat)}</td>
      <td>${escapeHtml(r.deskripsi)}</td>
    </tr>
  `).join('');

  document.getElementById('print-konten-body').innerHTML = `
    <table>
      <thead>
        <tr>
          <th style="width:30px; text-align:center;">No</th>
          <th style="width:80px;">NIS</th>
          <th>Nama Peserta Didik</th>
          <th style="width:55px; text-align:center;">Form.</th>
          <th style="width:45px; text-align:center;">STS</th>
          <th style="width:45px; text-align:center;">SAS</th>
          <th style="width:55px; text-align:center;">Rapor</th>
          <th style="width:45px; text-align:center;">Pred.</th>
          <th>Deskripsi Capaian Kompetensi</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  switchTab('print');
}

// =========================================================================
// FUNGSI CETAK & GENERATOR TAHAP 1
// =========================================================================
function togglePilihSemuaArsip(checked) {
  document.querySelectorAll('.arsip-checkbox').forEach(cb => { cb.checked = checked; });
}

function cetakPaketSupervisi() {
  const selectedIndexes = Array.from(document.querySelectorAll('.arsip-checkbox:checked')).map(cb => Number(cb.value));
  if (!selectedIndexes.length) {
    return showToast('Centang minimal 1 dokumen pada tabel untuk membuat Paket Siap Supervisi.', 'warning');
  }

  const docs = selectedIndexes.map(i => riwayatList[i]);
  const firstDoc = docs[0];

  document.getElementById('print-judul-dok').innerText = `PAKET PERANGKAT PEMBELAJARAN SIAP SUPERVISI (${docs.length} DOKUMEN)`;
  document.getElementById('print-mapel').innerText = firstDoc.Mata_Pelajaran || '-';
  document.getElementById('print-kelas').innerText = firstDoc.Kelas || '-';
  document.getElementById('print-topik').innerText = docs.map(d => d.Jenis_Dokumen).join(', ');
  document.getElementById('print-guru').innerText = firstDoc.Nama_Guru || currentUser.nama;
  document.getElementById('print-ttd-guru').innerText = firstDoc.Nama_Guru || currentUser.nama;
  document.getElementById('print-nip-guru').innerText = firstDoc.NIP || currentUser.nip || '-';
  document.getElementById('print-tanggal').innerText = new Date().toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric'
  });

  const gabunganHtml = docs.map((d, index) => `
    <div class="supervisi-section ${index > 0 ? 'page-break pt-4 border-t-2 border-gray-400' : ''}">
      <h1 style="background:#e5e7eb; padding:6px 10px;">BAGIAN ${index + 1}: ${escapeHtml(d.Jenis_Dokumen)} — ${escapeHtml(d.Topik)}</h1>
      ${marked.parse(d.Konten_AI || '')}
    </div>
  `).join('');

  document.getElementById('print-konten-body').innerHTML = gabunganHtml;
  switchTab('print');
}

// =========================================================================
// MODUL E-KINERJA HARIAN TENDIK (TERINTEGRASI SIPINTAR)
// =========================================================================
const DATABASE_TEMPLATE_TENDIK = {
  // 1. PENATA LAYANAN OPERASIONAL (KA. TU, SIMANJA, ASET, IT, PERPUS, LABORAN)
  plo_katu_prog: {
    target: 'Trajectory',
    aksi: 'Perencanaan & Pengorganisasian Layanan Ketatausahaan Sekolah',
    kegiatan: 'Menyusun program kerja ketatausahaan, pembagian uraian tugas staf TU, dan jadwal layanan administrasi sekolah',
    realisasi: '1 Dokumen Program Kerja TU',
    selesai: true
  },
  plo_katu_supervisi: {
    target: 'Non-Trajectory',
    aksi: 'Supervisi, Koordinasi & Pembinaan Tenaga Kependidikan',
    kegiatan: 'Melaksanakan rapat koordinasi, memantau disiplin kerja, dan mengevaluasi capaian layanan harian staf Tata Usaha',
    realisasi: '1 Laporan Evaluasi Layanan',
    selesai: false
  },
  plo_katu_naskah: {
    target: 'Non-Trajectory',
    aksi: 'Pengendalian Mutu Naskah Dinas & Administrasi Sekolah',
    kegiatan: 'Memeriksa dan memverifikasi konsep surat dinas, SK pembagian tugas, serta kelengkapan berkas administrasi sekolah',
    realisasi: '1 Bundel Naskah Terverifikasi',
    selesai: false
  },
  plo_simanja_anjab: {
    target: 'Trajectory',
    aksi: 'Pengelolaan Data Analisis Jabatan (Anjab) & Analisis Beban Kerja (ABK)',
    kegiatan: 'Menginput, memperbarui data uraian jabatan, perhitungan beban kerja GTK, dan peta jabatan pada aplikasi SIMANJA',
    realisasi: '1 Dokumen Anjab/ABK SIMANJA',
    selesai: true
  },
  plo_simanja_sync: {
    target: 'Trajectory',
    aksi: 'Pemutakhiran & Validasi Kebutuhan Formasi Pegawai pada SIMANJA',
    kegiatan: 'Melakukan verifikasi kesesuaian data pegawai eksisting dengan peta jabatan dan sinkronisasi laporan SIMANJA ke Dinas',
    realisasi: '1 Laporan Sinkronisasi SIMANJA',
    selesai: true
  },
  plo_aset_kib: {
    target: 'Trajectory',
    aksi: 'Penatausahaan & Pemutakhiran Kartu Inventaris Barang (KIB/KIR)',
    kegiatan: 'Menginput data pengadaan barang baru, memperbarui KIB A–F dan Kartu Inventaris Ruangan (KIR) pada aplikasi aset',
    realisasi: '1 Dokumen Pemutakhiran KIB/KIR',
    selesai: true
  },
  plo_aset_rekon: {
    target: 'Trajectory',
    aksi: 'Rekonsiliasi & Pelaporan Barang Milik Daerah (BMD) Sekolah',
    kegiatan: 'Melakukan pencocokan data belanja modal/BOS dengan buku inventaris serta menyusun laporan mutasi aset semesteran',
    realisasi: '1 Berita Acara Rekonsiliasi Aset',
    selesai: true
  },
  plo_aset_label: {
    target: 'Non-Trajectory',
    aksi: 'Inventarisasi Fisik & Pengamanan Kodefikasi Aset Sekolah',
    kegiatan: 'Melakukan pengecekan kondisi fisik barang, pemasangan label kode registrasi aset, dan pendataan barang rusak berat',
    realisasi: '1 Laporan Cek Fisik Aset',
    selesai: false
  },
  plo_dev: {
    target: 'Trajectory',
    aksi: 'Pengembangan Sistem Informasi & Otomasi Manajemen Sekolah',
    kegiatan: 'Merancang, mengembangkan, dan menguji modul baru pada aplikasi manajemen layanan sekolah',
    realisasi: '1 Modul Aplikasi',
    selesai: true
  },
  plo_it_maint: {
    target: 'Non-Trajectory',
    aksi: 'Pemeliharaan Infrastruktur IT & Jaringan Sekolah',
    kegiatan: 'Melakukan monitoring server, perbaikan jaringan internet, serta troubleshooting perangkat komputer',
    realisasi: '1 Laporan Pemeliharaan',
    selesai: false
  },
  plo_asesmen: {
    target: 'Trajectory',
    aksi: 'Dukungan Teknis Pelaksanaan Asesmen & Ujian Berbasis Komputer',
    kegiatan: 'Melakukan instalasi, sinkronisasi server lokal, dan pengecekan komputer klien ruang ujian',
    realisasi: '1 Paket Kesiapan Ruang',
    selesai: true
  },
  plo_perpus_layanan: {
    target: 'Non-Trajectory',
    aksi: 'Pelayanan Operasional & Sirkulasi Perpustakaan',
    kegiatan: 'Melayani peminjaman, pengembalian koleksi buku, dan pendataan pengunjung perpustakaan',
    realisasi: '1 Layanan Harian',
    selesai: false
  },
  plo_perpus_stok: {
    target: 'Trajectory',
    aksi: 'Pengelolaan & Inventarisasi Koleksi Bahan Pustaka',
    kegiatan: 'Melakukan katalogisasi buku baru, pelabelan, dan stok opname koleksi perpustakaan',
    realisasi: '1 Dokumen Inventaris',
    selesai: true
  },
  plo_literasi: {
    target: 'Trajectory',
    aksi: 'Pelaksanaan Program Budaya Literasi & Numerasi Sekolah',
    kegiatan: 'Menyiapkan bahan bacaan dan mendampingi kegiatan literasi peserta didik di perpustakaan',
    realisasi: '1 Kegiatan Literasi',
    selesai: true
  },
  plo_laboran: {
    target: 'Non-Trajectory',
    aksi: 'Pengelolaan & Pemeliharaan Ruang Laboratorium',
    kegiatan: 'Menyiapkan alat/bahan praktikum, membersihkan peralatan, dan mencatat log pemakaian lab',
    realisasi: '1 Layanan Lab',
    selesai: false
  },

  // 2. PENGADMINISTRASIAN PERKANTORAN
  pp_surat: {
    target: 'Non-Trajectory',
    aksi: 'Pengadministrasian Persuratan & Kearsipan Sekolah',
    kegiatan: 'Mencatat surat masuk/keluar pada buku agenda, penomoran surat, dan distribusi lembar disposisi',
    realisasi: '1 Bundel Agenda Surat',
    selesai: false
  },
  pp_layanan_siswa: {
    target: 'Non-Trajectory',
    aksi: 'Pelayanan Administrasi Kesiswaan & Alumni',
    kegiatan: 'Memproses pembuatan surat keterangan aktif siswa, administrasi mutasi, dan legalisir ijazah/rapor',
    realisasi: '1 Layanan Administrasi',
    selesai: true
  },
  pp_dapodik: {
    target: 'Trajectory',
    aksi: 'Pengelolaan & Pemutakhiran Data Pokok Pendidikan (Dapodik)',
    kegiatan: 'Melakukan verifikasi data peserta didik, GTK, rombongan belajar, dan sinkronisasi aplikasi Dapodik',
    realisasi: '1 Laporan Sinkronisasi',
    selesai: true
  },
  pp_kepegawaian: {
    target: 'Non-Trajectory',
    aksi: 'Pengadministrasian Data Kepegawaian & Kehadiran GTK',
    kegiatan: 'Merekapitulasi daftar hadir harian GTK serta mengarsipkan dokumen administrasi kepegawaian',
    realisasi: '1 Rekap Kehadiran',
    selesai: false
  },
  pp_sarpras: {
    target: 'Trajectory',
    aksi: 'Pengadministrasian Sarana Prasarana & Inventaris Aset',
    kegiatan: 'Melakukan pendataan barang inventaris ruangan (KIR/KIB) serta pencatatan kondisi aset sekolah',
    realisasi: '1 Dokumen Inventaris',
    selesai: true
  },
  pp_keuangan: {
    target: 'Trajectory',
    aksi: 'Pengadministrasian Dokumen Pertanggungjawaban Keuangan',
    kegiatan: 'Menyusun, memverifikasi kelengkapan berkas bukti transaksi, dan mengarsipkan dokumen SPJ',
    realisasi: '1 Berkas SPJ',
    selesai: true
  },
  pp_revitalisasi: {
    target: 'Non-Trajectory',
    aksi: 'Dukungan Administrasi Program Revitalisasi & Kegiatan Sekolah',
    kegiatan: 'Melaksanakan koordinasi tim dan menyusun kelengkapan administrasi pendukung program sekolah',
    realisasi: '1 Kegiatan Koordinasi',
    selesai: false
  },

  // 3. PENJAGA SEKOLAH
  ps_buka_tutup: {
    target: 'Non-Trajectory',
    aksi: 'Kesiapan Ruang Belajar & Pengendalian Utilitas Sekolah',
    kegiatan: 'Membuka/mengunci seluruh pintu ruang kelas & kantor serta memeriksa keamanan instalasi listrik dan air',
    realisasi: '1 Kegiatan Rutin',
    selesai: false
  },
  ps_patroli: {
    target: 'Non-Trajectory',
    aksi: 'Pemeliharaan Keamanan & Ketertiban Lingkungan Sekolah',
    kegiatan: 'Melaksanakan penjagaan di gerbang sekolah dan patroli keliling area gedung serta pagar sekolah',
    realisasi: '1 Laporan Keamanan',
    selesai: false
  },
  ps_tamu: {
    target: 'Non-Trajectory',
    aksi: 'Pelayanan Penerimaan Tamu & Pengawasan Akses Sekolah',
    kegiatan: 'Menerima, memeriksa identitas, mencatat tamu di buku kunjungan, dan mengarahkan ke unit tujuan',
    realisasi: '1 Log Buku Tamu',
    selesai: false
  },
  ps_kebersihan: {
    target: 'Non-Trajectory',
    aksi: 'Pemeliharaan Kebersihan & Keasrian Lingkungan Sekolah',
    kegiatan: 'Membersihkan halaman, selasar, taman sekolah, serta memastikan saluran drainase bebas sampah',
    realisasi: '1 Area Lingkungan Bersih',
    selesai: false
  },
  ps_perbaikan_ringan: {
    target: 'Trajectory',
    aksi: 'Pemeliharaan & Perbaikan Ringan Fasilitas Sekolah',
    kegiatan: 'Melakukan perbaikan ringan kunci pintu, engsel jendela, meja/kursi kelas, atau sarana air/listrik',
    realisasi: '1 Unit Fasilitas Diperbaiki',
    selesai: true
  },
  ps_piket_malam: {
    target: 'Non-Trajectory',
    aksi: 'Pengamanan Aset & Gedung Sekolah di Luar Jam Kerja',
    kegiatan: 'Melaksanakan piket jaga malam, menyalakan/mematikan lampu penerangan, dan patroli keamanan aset',
    realisasi: '1 Shift Jaga Malam',
    selesai: false
  }
};

function initFormTendikDefault() {
  const tglEl = document.getElementById('tu-tanggal');
  const mulaiEl = document.getElementById('tu-jam-mulai');
  if (tglEl) tglEl.value = new Date().toISOString().substring(0, 10);
  if (mulaiEl) {
    const now = new Date();
    mulaiEl.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
}

function terapkanTemplateTendik() {
  const key = document.getElementById('tu-template').value;
  const item = DATABASE_TEMPLATE_TENDIK[key];
  if (!item) return;

  document.getElementById('tu-jenis-target').value = item.target;
  document.getElementById('tu-rencana-aksi').value = item.aksi;
  document.getElementById('tu-kegiatan').value = item.kegiatan;
  document.getElementById('tu-realisasi').value = item.realisasi;
  document.getElementById('tu-is-selesai').checked = item.selesai;
}

function hitungDurasiTendik() {
  const mulai = document.getElementById('tu-jam-mulai').value;
  const selesai = document.getElementById('tu-jam-selesai').value;
  const infoEl = document.getElementById('tu-durasi-info');
  if (!mulai || !selesai) return null;

  const start = new Date(`2000-01-01T${mulai}:00`);
  const end = new Date(`2000-01-01T${selesai}:00`);
  const diffMin = Math.round((end - start) / 60000);

  if (diffMin <= 0) {
    if (infoEl) infoEl.innerText = 'Durasi Kerja: Jam selesai harus lebih besar dari jam mulai';
    return null;
  }

  const jam = Math.floor(diffMin / 60);
  const menit = diffMin % 60;
  const label = `${jam} Jam ${menit} Menit`;
  if (infoEl) infoEl.innerText = `Durasi Kerja: ${label} (${diffMin} Menit)`;
  return { label, totalMenit: diffMin };
}

// =========================================================================
// MESIN KAMERA DOKUMENTASI, PEMINDAI DOKUMEN (SCANNER) & SIMPAN TENDIK
// =========================================================================
let tendikStream = null;
let tendikCameraMode = 'dokumentasi'; // 'dokumentasi' | 'scanner'
let tendikFacingMode = 'environment'; // utamakan kamera belakang di HP
let buktiTendikBuffer = { base64: '', mimeType: '', label: '' };

function getValSafe(id, fallback = '') {
  const el = document.getElementById(id);
  return el ? el.value : fallback;
}

async function bukaKameraTendik(mode = 'dokumentasi') {
  tendikCameraMode = mode;
  const modal = document.getElementById('camera-scanner-modal');
  const titleEl = document.getElementById('cam-modal-title');
  const iconEl = document.getElementById('cam-modal-icon');
  const guideEl = document.getElementById('scanner-guide-frame');
  const btnLabel = document.getElementById('btn-capture-label');
  const videoEl = document.getElementById('tu-video-stream');

  if (mode === 'scanner') {
    titleEl.innerText = 'Pemindai Dokumen / Surat (Auto-Scan Tajam)';
    iconEl.className = 'fa-solid fa-file-invoice';
    btnLabel.innerText = 'Pindai & Pertajam Dokumen';
    guideEl.classList.remove('hidden');
    videoEl.style.filter = 'grayscale(100%) contrast(155%) brightness(108%)';
  } else {
    titleEl.innerText = 'Kamera Dokumentasi Kegiatan (+Timestamp)';
    iconEl.className = 'fa-solid fa-camera';
    btnLabel.innerText = 'Jepret Foto Dokumentasi';
    guideEl.classList.add('hidden');
    videoEl.style.filter = 'none';
  }

  modal.classList.remove('hidden');
  await nyalakanStreamKamera();
}

async function nyalakanStreamKamera() {
  hentikantStreamKamera();
  const videoEl = document.getElementById('tu-video-stream');
  try {
    tendikStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: tendikFacingMode }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false
    });
    videoEl.srcObject = tendikStream;
  } catch (err) {
    tutupKameraTendik();
    showToast('Kamera tidak tersedia/ditolak browser. Membuka pemilih file...', 'warning');
    document.getElementById('tu-foto')?.click();
  }
}

function gantiArahKamera() {
  tendikFacingMode = tendikFacingMode === 'environment' ? 'user' : 'environment';
  nyalakanStreamKamera();
}

function hentikantStreamKamera() {
  if (tendikStream) {
    tendikStream.getTracks().forEach(t => t.stop());
    tendikStream = null;
  }
}

function tutupKameraTendik() {
  hentikantStreamKamera();
  document.getElementById('camera-scanner-modal')?.classList.add('hidden');
}

function ambilGambarTendik() {
  const video = document.getElementById('tu-video-stream');
  const canvas = document.getElementById('tu-capture-canvas');
  if (!video || !video.videoWidth) return showToast('Kamera belum siap.', 'warning');

  const maxW = 1200;
  const scale = Math.min(1, maxW / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);

  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  if (tendikCameraMode === 'scanner') {
    // Efek Pemindai Dokumen (Grayscale + High Contrast Adaptive)
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Tingkatkan kontras kertas putih & teks hitam
      let enhanced = (gray - 128) * 1.65 + 138;
      enhanced = Math.max(0, Math.min(255, enhanced));
      d[i] = d[i + 1] = d[i + 2] = enhanced;
    }
    ctx.putImageData(imgData, 0, 0);
  } else {
    // Watermark Dokumentasi Kegiatan (Nama Pegawai + Tanggal & Jam)
    const waktuStr = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    const teksWatermark = `${currentUser?.nama || 'Tendik'} • ${waktuStr} WIB • SMAN 1 Bumi Agung`;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(0, canvas.height - 34, canvas.width, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(teksWatermark, 12, canvas.height - 12);
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const labelMode = tendikCameraMode === 'scanner' ? 'Hasil Scan Dokumen (JPG)' : 'Foto Kamera Dokumentasi';

  setPratinjauBuktiTendik(dataUrl, 'image/jpeg', labelMode);
  tutupKameraTendik();
  showToast(`${labelMode} siap disimpan!`, 'success');
}

function prosesFileManualTendik(input) {
  if (!input.files || !input.files.length) return;
  const file = input.files[0];
  const reader = new FileReader();
  reader.onload = ev => {
    setPratinjauBuktiTendik(ev.target.result, file.type || 'image/jpeg', `File: ${file.name}`);
  };
  reader.readAsDataURL(file);
}

function setPratinjauBuktiTendik(dataUrl, mimeType, label) {
  buktiTendikBuffer = {
    base64: dataUrl.split(',')[1],
    mimeType: mimeType,
    label: label
  };
  const box = document.getElementById('tu-preview-box');
  const img = document.getElementById('tu-preview-img');
  const lbl = document.getElementById('tu-preview-label');
  const badge = document.getElementById('tu-mode-badge');

  if (img) img.src = dataUrl;
  if (lbl) lbl.innerText = label;
  if (box) box.classList.remove('hidden');
  if (badge) {
    badge.innerText = label;
    badge.classList.remove('hidden');
  }
}

function hapusBuktiTendik() {
  buktiTendikBuffer = { base64: '', mimeType: '', label: '' };
  const input = document.getElementById('tu-foto');
  if (input) input.value = '';
  document.getElementById('tu-preview-box')?.classList.add('hidden');
  document.getElementById('tu-mode-badge')?.classList.add('hidden');
}

async function handleSimpanTendik() {
  const btn = document.getElementById('btn-simpan-tu');
  const durasiObj = hitungDurasiTendik();
  if (!durasiObj) {
    return showToast('Periksa kembali Jam Mulai dan Jam Selesai Anda.', 'warning');
  }

  try {
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Menyimpan & Mengunggah Bukti...';
    }

    const jamMulai = getValSafe('tu-jam-mulai');
    const jamSelesai = getValSafe('tu-jam-selesai');
    const cekSelesai = document.getElementById('tu-is-selesai')?.checked;

    const payload = {
      tanggal: getValSafe('tu-tanggal', new Date().toISOString().substring(0, 10)),
      jamMulai: jamMulai,
      jamSelesai: jamSelesai,
      waktuLabel: `${jamMulai} - ${jamSelesai} (${durasiObj.label})`,
      durasiMenit: durasiObj.totalMenit,
      jenisTarget: getValSafe('tu-jenis-target', 'Non-Trajectory'),
      statusSelesai: cekSelesai ? 'Selesai' : 'Proses',
      rencanaAksi: assertCleanInput(getValSafe('tu-rencana-aksi'), 'Rencana Aksi'),
      kegiatan: assertCleanInput(getValSafe('tu-kegiatan'), 'Kegiatan Harian'),
      realisasi: assertCleanInput(getValSafe('tu-realisasi'), 'Realisasi'),
      linkDokumen: getValSafe('tu-link-dokumen').trim(),
      fotoBase64: buktiTendikBuffer.base64,
      fotoMimeType: buktiTendikBuffer.mimeType
    };

    const res = await callGAS('simpanKerjaTendik', payload);

    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk mr-1"></i> Simpan Bukti Dukung & Update Kinerja';
    }

    if (res.status === 'success') {
      showToast(res.message || 'Log E-Kinerja Tendik berhasil disimpan!', 'success');
      if (document.getElementById('tu-kegiatan')) document.getElementById('tu-kegiatan').value = '';
      if (document.getElementById('tu-realisasi')) document.getElementById('tu-realisasi').value = '';
      if (document.getElementById('tu-link-dokumen')) document.getElementById('tu-link-dokumen').value = '';
      hapusBuktiTendik();
      await muatRiwayat();
    } else {
      showToast(res.message || 'Gagal menyimpan data kinerja.', 'error');
    }
  } catch (e) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk mr-1"></i> Simpan Bukti Dukung & Update Kinerja';
    }
    showToast(e.message || 'Terjadi kesalahan saat menyimpan.', 'error');
  }
}

function renderTendikList() {
  const recentBox = document.getElementById('dash-recent-list');
  const tuBox = document.getElementById('list-riwayat-tu');
  if (!tuBox) return;

  if (!riwayatList.length) {
    const empty = '<p class="text-gray-400 text-xs">Belum ada aktivitas e-Kinerja Tendik yang tercatat.</p>';
    if (recentBox && currentUser.tipeAkun === 'TENDIK') recentBox.innerHTML = empty;
    tuBox.innerHTML = empty;
    return;
  }

  const html = riwayatList.map(item => {
    const isSelesai = String(item.Status).toLowerCase() === 'selesai';
    const badgeCls = isSelesai ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700';
    const linkBukti = item.Bukti_URL || item.Link_Bukti || '';
    const linkBtn = linkBukti
      ? `<a href="${escapeHtml(linkBukti)}" target="_blank" class="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline mt-1.5"><i class="fa-solid fa-up-right-from-square"></i> Buka Bukti Dukung</a>`
      : '';

    return `
      <div class="p-3.5 rounded-xl bg-gray-50 border border-gray-200 flex justify-between items-start gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-blue-600 mb-1">
            <span>${escapeHtml(item.Tanggal)}</span>
            <span>•</span>
            <span>${escapeHtml(item.Waktu || `${item.Durasi_Menit || 0} Menit`)}</span>
            <span class="px-2 py-0.2 rounded bg-indigo-100 text-indigo-700">${escapeHtml(item.Jenis_Target || item.Kategori || 'Kinerja')}</span>
          </div>
          <p class="text-[11px] font-semibold text-gray-500">${escapeHtml(item.Rencana_Aksi || '')}</p>
          <p class="font-bold text-gray-800 text-xs mt-0.5">${escapeHtml(item.Kegiatan || item.Judul_Pekerjaan)}</p>
          <p class="text-xs text-gray-600 mt-0.5">Realisasi: <b>${escapeHtml(item.Realisasi || item.Output_AI || '-')}</b></p>
          ${linkBtn}
        </div>
        <span class="px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${badgeCls}">${escapeHtml(item.Status || 'Proses')}</span>
      </div>
    `;
  }).join('');

  if (recentBox && currentUser.tipeAkun === 'TENDIK') recentBox.innerHTML = html;
  tuBox.innerHTML = html;
}

function cetakLaporanTendik() {
  if (!riwayatList.length) return showToast('Belum ada data kinerja Tendik untuk dicetak.', 'warning');

  document.getElementById('print-judul-dok').innerText = 'LAPORAN CAPAIAN KINERJA HARIAN TENAGA KEPENDIDIKAN';
  document.getElementById('print-mapel').innerText = currentUser.jabatan || 'Tenaga Kependidikan';
  document.getElementById('print-kelas').innerText = 'SMAN 1 Bumi Agung';
  document.getElementById('print-topik').innerText = `Rekapitulasi ${riwayatList.length} Kegiatan E-Kinerja`;
  document.getElementById('print-guru').innerText = currentUser.nama;
  document.getElementById('print-ttd-guru').innerText = currentUser.nama;
  document.getElementById('print-nip-guru').innerText = currentUser.nip || '-';
  document.getElementById('print-tanggal').innerText = new Date().toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric'
  });

  const rowsHtml = riwayatList.map((item, i) => `
    <tr>
      <td style="text-align:center;">${i + 1}</td>
      <td>${escapeHtml(item.Tanggal)}<br><small>${escapeHtml(item.Waktu || '')}</small></td>
      <td>${escapeHtml(item.Jenis_Target || '-')}</td>
      <td><b>${escapeHtml(item.Rencana_Aksi || '-')}</b><br>${escapeHtml(item.Kegiatan || item.Judul_Pekerjaan || '-')}</td>
      <td>${escapeHtml(item.Realisasi || item.Output_AI || '-')}</td>
      <td style="text-align:center;">${escapeHtml(item.Status || '-')}</td>
    </tr>
  `).join('');

  document.getElementById('print-konten-body').innerHTML = `
    <table>
      <thead>
        <tr>
          <th style="width:30px; text-align:center;">No</th>
          <th style="width:110px;">Tanggal & Jam</th>
          <th style="width:95px;">Target</th>
          <th>Rencana Aksi & Uraian Kegiatan Harian</th>
          <th style="width:110px;">Realisasi</th>
          <th style="width:70px; text-align:center;">Status</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  switchTab('print');
}

async function handleGeneratePerangkat() {
  const btn = document.getElementById('btn-gen-ai');
  const oldHtml = btn.innerHTML;

  try {
    const semester = assertCleanInput(document.getElementById('gen-semester').value, 'Semester');
    const topikInput = assertCleanInput(document.getElementById('gen-topik').value, 'Topik');

    const payload = {
      jenisDokumen: document.getElementById('gen-jenis').value,
      mapel: assertCleanInput(document.getElementById('gen-mapel').value, 'Mata Pelajaran'),
      kelas: assertCleanInput(document.getElementById('gen-kelas').value, 'Kelas'),
      waktu: assertCleanInput(document.getElementById('gen-waktu').value, 'Alokasi Waktu'),
      topik: `${topikInput} (Semester ${semester})`
    };

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> AI Sedang Menyusun Perangkat...';

    const res = await callGAS('generatePerangkatAI', payload);
    btn.disabled = false;
    btn.innerHTML = oldHtml;

    if (res.status === 'success') {
      activeDoc = {
        ID_Perangkat: res.id,
        GuruID: currentUser.userId,
        Tanggal: new Date().toISOString().substring(0, 10),
        Jenis_Dokumen: payload.jenisDokumen,
        Mata_Pelajaran: payload.mapel,
        Kelas: payload.kelas,
        Topik: payload.topik,
        Nama_Guru: currentUser.nama,
        NIP: currentUser.nip,
        Konten_AI: res.konten
      };
      document.getElementById('preview-ai-box').innerHTML = marked.parse(res.konten);
      showToast(res.message, 'success');
      await muatRiwayat();
    } else {
      showToast(res.message || 'Gagal membuat perangkat ajar.', 'error');
    }
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function handleSimpanTendik() {
  const btn = document.getElementById('btn-simpan-tu');
  try {
    const payload = {
      kategori: document.getElementById('tu-kategori').value,
      judulPekerjaan: assertCleanInput(document.getElementById('tu-judul').value, 'Judul Pekerjaan'),
      durasiMenit: document.getElementById('tu-durasi').value,
      outputAI: assertCleanInput(document.getElementById('tu-output').value, 'Catatan')
    };

    btn.disabled = true;
    btn.innerText = 'Menyimpan...';

    const res = await callGAS('simpanKerjaTendik', payload);
    btn.disabled = false;
    btn.innerText = 'Simpan & Update Skor Kinerja';

    if (res.status === 'success') {
      showToast(res.message, 'success');
      document.getElementById('tu-judul').value = '';
      document.getElementById('tu-output').value = '';
      await muatRiwayat();
    } else {
      showToast(res.message || 'Gagal menyimpan data.', 'error');
    }
  } catch (e) {
    showToast(e.message, 'error');
  }
}

function copyTeksPerangkat() {
  if (!activeDoc || !activeDoc.Konten_AI) return showToast('Belum ada dokumen untuk disalin.', 'warning');
  navigator.clipboard.writeText(activeDoc.Konten_AI);
  showToast('Teks perangkat ajar disalin ke clipboard!', 'success');
}

function bukaFormatCetak(doc) {
  if (!doc) return showToast('Pilih dokumen terlebih dahulu.', 'warning');
  activeDoc = doc;

  document.getElementById('print-judul-dok').innerText = doc.Jenis_Dokumen || 'PERANGKAT PEMBELAJARAN';
  document.getElementById('print-mapel').innerText = doc.Mata_Pelajaran || '-';
  document.getElementById('print-kelas').innerText = doc.Kelas || '-';
  document.getElementById('print-topik').innerText = doc.Topik || '-';
  document.getElementById('print-guru').innerText = doc.Nama_Guru || currentUser.nama;
  document.getElementById('print-ttd-guru').innerText = doc.Nama_Guru || currentUser.nama;
  document.getElementById('print-nip-guru').innerText = doc.NIP || currentUser.nip || '-';
  document.getElementById('print-tanggal').innerText = new Date(doc.Tanggal || new Date()).toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric'
  });
  document.getElementById('print-konten-body').innerHTML = marked.parse(doc.Konten_AI || '');

  switchTab('print');
}

function cetakTabBaru() {
  const content = document.getElementById('print-document-area').innerHTML;
  const win = window.open('', '_blank');
  if (!win) return showToast('Izinkan pop-up di browser Anda untuk mencetak.', 'error');

  win.document.write(`
    <!DOCTYPE html>
    <html><head><title>Cetak Dokumen Resmi — Sipintar</title>
    <script src="https://cdn.tailwindcss.com"><\/script>
    <style>
      body { font-family: 'Times New Roman', serif; padding: 24px; color: #000; background: #fff; }
      .rpp-html-content table { width: 100%; border-collapse: collapse; margin: 12px 0; }
      .rpp-html-content th, .rpp-html-content td { border: 1px solid #000; padding: 7px; text-align: left; }
      .rpp-html-content th { background: #f3f4f6; }
      .rpp-html-content ul { list-style: disc; padding-left: 1.5rem; margin-bottom: 8px; }
      .rpp-html-content ol { list-style: decimal; padding-left: 1.5rem; margin-bottom: 8px; }
      .rpp-html-content h1, .rpp-html-content h2, .rpp-html-content h3 { font-weight: bold; margin-top: 12px; margin-bottom: 4px; }
      @media print { .page-break { page-break-before: always; } }
    </style>
    </head><body>${content}</body></html>
  `);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 900);
}
// =========================================================================
// KONTROL UI INTERAKTIF (LIPAT SIDEBAR <<, SMARTPHONE DRAWER, SMART BOARD)
// =========================================================================
function toggleSidebarCollapse() {
  const sidebar = document.getElementById('app-sidebar');
  const icon = document.getElementById('sidebar-collapse-icon');
  if (!sidebar) return;

  sidebar.classList.toggle('collapsed');
  const isCollapsed = sidebar.classList.contains('collapsed');

  if (icon) {
    icon.className = isCollapsed ? 'fa-solid fa-angles-right' : 'fa-solid fa-angles-left';
  }
}

function toggleMobileSidebar(open) {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('mobile-sidebar-backdrop');
  if (!sidebar || !backdrop) return;

  if (open) {
    sidebar.classList.add('mobile-open');
    backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.remove('mobile-open');
    backdrop.classList.add('hidden');
  }
}

function toggleSmartBoardMode() {
  document.documentElement.classList.toggle('smartboard-mode');
  const active = document.documentElement.classList.contains('smartboard-mode');
  if (typeof showToast === 'function') {
    showToast(active ? 'Mode Smart Board Diaktifkan' : 'Mode Tampilan Standar', 'info');
  }
}

function renderMiniCalendar() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const namaBulan = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const monthEl = document.getElementById('mini-cal-month');
  const gridEl = document.getElementById('mini-calendar-grid');
  if (!monthEl || !gridEl) return;

  monthEl.innerText = `${namaBulan[month]} ${year}`;
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  let html = '';
  for (let i = 0; i < firstDay; i++) {
    html += `<div></div>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = d === today;
    const cls = isToday
      ? 'w-7 h-7 mx-auto rounded-full bg-[#2b328c] text-white font-bold flex items-center justify-center shadow-xs'
      : 'py-1.5 text-slate-600 rounded-lg hover:bg-slate-100';
    html += `<div class="${cls}">${d}</div>`;
  }
  gridEl.innerHTML = html;
}

// Jalankan otomatis saat halaman selesai dimuat
document.addEventListener('DOMContentLoaded', () => {
  renderMiniCalendar();
});

// =========================================================================
// ASISTEN AI KHUSUS TENAGA KEPENDIDIKAN (NARASI SKP & NASKAH DINAS TU)
// =========================================================================
let activeDokumenTendikAI = null;

function switchSubTendik(mode) {
  const viewLog = document.getElementById('subtu-view-logbook');
  const viewDok = document.getElementById('subtu-view-dokumen-ai');
  const btnLog = document.getElementById('btn-subtu-logbook');
  const btnDok = document.getElementById('btn-subtu-dokumen-ai');

  if (mode === 'dokumen-ai') {
    viewLog?.classList.add('hidden');
    viewDok?.classList.remove('hidden');
    if (btnLog) btnLog.className = 'px-4 py-2.5 rounded-xl text-xs font-bold bg-white text-gray-700 border border-gray-200 hover:bg-indigo-50';
    if (btnDok) btnDok.className = 'px-4 py-2.5 rounded-xl text-xs font-bold bg-purple-600 text-white shadow-xs';
    const unitEl = document.getElementById('tu-dok-unit');
    if (unitEl && !unitEl.value) unitEl.value = currentUser?.jabatan || 'Tenaga Kependidikan';
  } else {
    viewDok?.classList.add('hidden');
    viewLog?.classList.remove('hidden');
    if (btnDok) btnDok.className = 'px-4 py-2.5 rounded-xl text-xs font-bold bg-white text-gray-700 border border-gray-200 hover:bg-indigo-50';
    if (btnLog) btnLog.className = 'px-4 py-2.5 rounded-xl text-xs font-bold bg-[#2b328c] text-white shadow-xs';
  }
}

async function generateNarasiKinerjaTendikAI() {
  const promptInput = document.getElementById('tu-ai-prompt');
  const catatan = (promptInput?.value || '').trim();
  if (!catatan) {
    return showToast('Ketik terlebih dahulu catatan singkat kegiatan Anda hari ini.', 'warning');
  }

  const btn = document.getElementById('btn-tu-ai-narasi');
  const oldHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Menyusun...';

  const res = await callGAS('generateNarasiTendikAI', {
    catatanSingkat: catatan,
    jabatan: currentUser?.jabatan || 'Tenaga Kependidikan'
  });

  btn.disabled = false;
  btn.innerHTML = oldHtml;

  if (res.status === 'success' && res.hasil) {
    document.getElementById('tu-jenis-target').value = res.hasil.jenisTarget || 'Non-Trajectory';
    document.getElementById('tu-rencana-aksi').value = res.hasil.rencanaAksi || '';
    document.getElementById('tu-kegiatan').value = res.hasil.kegiatan || '';
    document.getElementById('tu-realisasi').value = res.hasil.realisasi || '1 Kegiatan';
    document.getElementById('tu-is-selesai').checked = Boolean(res.hasil.isSelesai);
    showToast('Narasi SKP berhasil disusun otomatis oleh AI!', 'success');
  } else {
    showToast(res.message || 'Gagal menyusun narasi AI.', 'error');
  }
}

async function handleGenerateDokumenTendikAI() {
  const btn = document.getElementById('btn-gen-dok-tu');
  const oldHtml = btn.innerHTML;

  try {
    const payload = {
      jenisDokumen: getValSafe('tu-dok-jenis'),
      nomorSurat: assertCleanInput(getValSafe('tu-dok-nomor'), 'Nomor Surat'),
      unitPembuat: assertCleanInput(getValSafe('tu-dok-unit'), 'Unit Pembuat'),
      rincian: assertCleanInput(getValSafe('tu-dok-rincian'), 'Rincian Isi')
    };

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> AI Sedang Menyusun Naskah Dinas...';

    const res = await callGAS('generateDokumenTendikAI', payload);
    btn.disabled = false;
    btn.innerHTML = oldHtml;

    if (res.status === 'success') {
      activeDokumenTendikAI = {
        jenisDokumen: payload.jenisDokumen,
        unitPembuat: payload.unitPembuat,
        nomorSurat: payload.nomorSurat,
        konten: res.konten
      };
      document.getElementById('preview-dok-tu-ai').innerHTML = marked.parse(res.konten || '');
      showToast('Naskah dinas berhasil disusun AI!', 'success');
    } else {
      showToast(res.message || 'Gagal membuat naskah dinas.', 'error');
    }
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = oldHtml;
    showToast(e.message, 'error');
  }
}

function copyDokumenTendikAI() {
  if (!activeDokumenTendikAI?.konten) return showToast('Belum ada dokumen untuk disalin.', 'warning');
  navigator.clipboard.writeText(activeDokumenTendikAI.konten);
  showToast('Teks naskah dinas disalin ke clipboard!', 'success');
}

function cetakDokumenTendikAI() {
  if (!activeDokumenTendikAI?.konten) return showToast('Susun naskah dinas terlebih dahulu.', 'warning');

  document.getElementById('print-judul-dok').innerText = activeDokumenTendikAI.jenisDokumen.toUpperCase();
  document.getElementById('print-mapel').innerText = activeDokumenTendikAI.unitPembuat || 'Tata Usaha';
  document.getElementById('print-kelas').innerText = 'SMAN 1 Bumi Agung';
  document.getElementById('print-topik').innerText = activeDokumenTendikAI.nomorSurat || '-';
  document.getElementById('print-guru').innerText = currentUser?.nama || '-';
  document.getElementById('print-ttd-guru').innerText = currentUser?.nama || '-';
  document.getElementById('print-nip-guru').innerText = currentUser?.nip || '-';
  document.getElementById('print-tanggal').innerText = new Date().toLocaleDateString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric'
  });
  document.getElementById('print-konten-body').innerHTML = marked.parse(activeDokumenTendikAI.konten);
  switchTab('print');
}