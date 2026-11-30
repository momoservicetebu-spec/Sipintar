// =========================================================================
// KONFIGURASI BACKEND GOOGLE APPS SCRIPT SIPINTAR
// =========================================================================
const GAS_URL = "https://script.google.com/macros/s/AKfycbxhr5Zg2_97-8YDPnz4sBk_QMYckXnOffmIclULwUpWw51M2eg0K10coB2hfZGJXwhiYQ/exec";

let currentUser = null;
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
  el.innerHTML = `<i class="fa-solid fa-circle-info"></i> <span>${msg}</span>`;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function callGAS(action, payload = {}) {
  document.getElementById('sync-text').innerText = 'Menyinkronkan...';
  try {
    const res = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, payload })
    });
    const data = await res.json();
    document.getElementById('sync-text').innerText = 'Tersinkronisasi ke DB_ABSENSI_SEKOLAH';
    return data;
  } catch (err) {
    document.getElementById('sync-text').innerText = 'Koneksi Terputus';
    showToast('Gagal menghubungi server Apps Script.', 'error');
    return { status: 'error', message: err.toString() };
  }
}

window.onload = () => {
  const saved = sessionStorage.getItem('sipintar_user');
  if (saved) {
    currentUser = JSON.parse(saved);
    initApp();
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
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Memverifikasi...';

  const res = await callGAS('login', {
    username: document.getElementById('username').value,
    password: document.getElementById('password').value
  });

  if (res.status === 'success') {
    currentUser = res.data;
    sessionStorage.setItem('sipintar_user', JSON.stringify(currentUser));
    initApp();
  } else {
    errBox.innerText = res.message || 'Login gagal.';
    errBox.classList.remove('hidden');
  }
  btn.disabled = false;
  btn.innerText = 'Masuk ke Sipintar';
}

function handleLogout() {
  sessionStorage.removeItem('sipintar_user');
  location.reload();
}

async function initApp() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('main-app-view').classList.remove('hidden');

  document.getElementById('user-name-display').innerText = currentUser.nama;
  document.getElementById('user-role-display').innerText = `${currentUser.jabatan} (${currentUser.userId})`;
  document.getElementById('user-initial').innerText = currentUser.nama.charAt(0).toUpperCase();

  const today = new Date().toISOString().substring(0, 10);
  if (document.getElementById('pilih-tanggal-presensi')) document.getElementById('pilih-tanggal-presensi').value = today;
  if (document.getElementById('jrn-tanggal')) document.getElementById('jrn-tanggal').value = today;

  if (currentUser.isKurikulum) {
    document.getElementById('menu-admin-kurikulum').classList.remove('hidden');
  }

  if (currentUser.tipeAkun === 'TENDIK') {
    document.getElementById('menu-tendik').classList.remove('hidden');
  } else {
    document.getElementById('menu-guru').classList.remove('hidden');
    if (currentUser.mapel) {
      document.getElementById('gen-mapel').value = currentUser.mapel;
      document.getElementById('jrn-mapel').value = currentUser.mapel;
      document.getElementById('nr-mapel').value = currentUser.mapel;
    }
    await muatJurnalGuru();
  }

  await muatRiwayat();
  if (currentUser.isKurikulum && String(currentUser.userId).startsWith('ADMIN')) {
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
  const res = await callGAS('getRiwayat', { userId: currentUser.userId, tipe: currentUser.tipeAkun });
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
        <span class="text-xs font-bold text-blue-600">${item.Jenis_Dokumen} • ${item.Mata_Pelajaran} (${item.Kelas})</span>
        <p class="font-semibold text-gray-800 text-sm">${item.Topik}</p>
      </div>
      <span class="text-xs text-gray-500">${item.Tanggal}</span>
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
      <td class="p-3 text-xs">${item.Tanggal}</td>
      <td class="p-3 font-semibold text-blue-700 text-xs">${item.Jenis_Dokumen}</td>
      <td class="p-3 text-xs">${item.Mata_Pelajaran} • ${item.Kelas}</td>
      <td class="p-3 text-xs max-w-xs truncate">${item.Topik}</td>
      <td class="p-3 text-center whitespace-nowrap">
        <button onclick="bukaFormatCetak(riwayatList[${originalIdx}])" class="bg-indigo-100 text-indigo-700 px-2.5 py-1.5 rounded text-xs font-bold hover:bg-indigo-200 mr-1">
          <i class="fa-solid fa-print mr-1"></i> Cetak
        </button>
        <button onclick="handleHapusDokumen('${item.ID_Perangkat}', '${item.GuruID}')" class="bg-red-100 text-red-700 px-2.5 py-1.5 rounded text-xs font-bold hover:bg-red-200" title="Hapus Dokumen">
          <i class="fa-solid fa-trash"></i>
        </button>
      </td>
    </tr>
  `).join('');
}

async function handleHapusDokumen(idPerangkat, guruId) {
  if (!confirm('Yakin ingin menghapus dokumen perangkat ajar ini? Skor PKG Anda akan disesuaikan ulang.')) return;

  const res = await callGAS('hapusPerangkatAI', {
    idPerangkat: idPerangkat,
    guruId: guruId || currentUser.userId
  });

  if (res.status === 'success') {
    showToast(res.message, 'success');
    await muatRiwayat();
    if (currentUser.isKurikulum) {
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
  if (res.status !== 'success') return;

  adminKurikulumData = res;
  document.getElementById('adm-total-guru').innerText = res.summary.totalGuru;
  document.getElementById('adm-total-perangkat').innerText = res.summary.totalPerangkat;
  document.getElementById('adm-total-jurnal').innerText = res.summary.totalJurnal;
  document.getElementById('adm-total-rapor').innerText = res.summary.totalKelasRapor;

  const filterSelect = document.getElementById('adm-filter-guru');
  const currentVal = filterSelect.value;
  filterSelect.innerHTML = '<option value="ALL">Semua Guru</option>' +
    res.rekapGuru.map(g => `<option value="${g.guruId}">${g.nama} (${g.mapel})</option>`).join('');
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

  // 1. Rekap Guru
  const listRekap = adminKurikulumData.rekapGuru.filter(g => filterGuru === 'ALL' || g.guruId === filterGuru);
  document.getElementById('adm-table-rekap').innerHTML = listRekap.map(g => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3"><div class="font-semibold text-gray-800">${g.nama}</div><div class="text-[11px] text-gray-400">NIP: ${g.nip}</div></td>
      <td class="p-3">${g.mapel}</td>
      <td class="p-3 text-center font-bold text-blue-600">${g.jmlPerangkat}</td>
      <td class="p-3 text-center font-bold text-emerald-600">${g.jmlJurnal}</td>
      <td class="p-3 text-center font-bold text-purple-600">${g.kelasDinilai}</td>
      <td class="p-3 text-center font-bold">${g.skorPKG}</td>
      <td class="p-3 text-center"><span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">${g.predikatPKG}</span></td>
    </tr>
  `).join('') || '<tr><td colspan="7" class="p-4 text-center text-gray-400">Data kosong.</td></tr>';

  // 2. Semua Perangkat Ajar
  const listPerangkat = adminKurikulumData.perangkat
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => filterGuru === 'ALL' || p.GuruID === filterGuru);

  document.getElementById('adm-table-perangkat').innerHTML = listPerangkat.map(({ p, idx }) => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${p.Tanggal}</td>
      <td class="p-3 font-semibold text-gray-800">${p.Nama_Guru}</td>
      <td class="p-3 text-blue-700 font-semibold">${p.Jenis_Dokumen}</td>
      <td class="p-3">${p.Mata_Pelajaran} • ${p.Kelas}</td>
      <td class="p-3 max-w-xs truncate">${p.Topik}</td>
      <td class="p-3 text-center whitespace-nowrap">
        <button onclick="bukaFormatCetak(adminKurikulumData.perangkat[${idx}])" class="bg-indigo-100 text-indigo-700 px-2.5 py-1.5 rounded font-bold hover:bg-indigo-200 mr-1">
          <i class="fa-solid fa-eye mr-1"></i> Cek & Cetak
        </button>
        <button onclick="handleHapusDokumen('${p.ID_Perangkat}', '${p.GuruID}')" class="bg-red-100 text-red-700 px-2.5 py-1.5 rounded font-bold hover:bg-red-200" title="Hapus Dokumen">
          <i class="fa-solid fa-trash"></i>
        </button>
      </td>
    </tr>
  `).join('') || '<tr><td colspan="6" class="p-4 text-center text-gray-400">Belum ada perangkat ajar.</td></tr>';

  // 3. Semua Jurnal Mengajar
  const listJurnal = adminKurikulumData.jurnal.filter(j => filterGuru === 'ALL' || String(j.ID_Guru || j.GuruID) === filterGuru);
  document.getElementById('adm-table-jurnal').innerHTML = listJurnal.map(j => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${j.Tanggal} <span class="text-gray-400">(Jam ${j.Jam_Ke})</span></td>
      <td class="p-3 font-semibold text-gray-800">${j.Nama_Guru}</td>
      <td class="p-3">${j.Kelas} • ${j.Mata_Pelajaran}</td>
      <td class="p-3">${j.Materi_Pokok}</td>
      <td class="p-3 text-center font-semibold">H:${j.Hadir} | S:${j.Sakit} | I:${j.Izin} | A:${j.Alpha}</td>
    </tr>
  `).join('') || '<tr><td colspan="5" class="p-4 text-center text-gray-400">Belum ada jurnal mengajar.</td></tr>';

  // 4. Status Nilai Rapor
  const listNilai = adminKurikulumData.rekapNilai.filter(n => filterGuru === 'ALL' || n.guruId === filterGuru);
  document.getElementById('adm-table-nilai').innerHTML = listNilai.map(n => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-3">${n.tahunAjaran} (${n.semester})</td>
      <td class="p-3 font-semibold text-gray-800">${n.namaGuru}</td>
      <td class="p-3">${n.kelas} • ${n.mapel}</td>
      <td class="p-3 text-center font-bold">${n.jumlahSiswa} Siswa</td>
      <td class="p-3 text-center font-bold text-emerald-600">${n.sudahDeskripsi} / ${n.jumlahSiswa} Terisi</td>
      <td class="p-3 text-gray-500">${n.updatedAt}</td>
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
    selectEl.innerHTML = res.daftarKelas.map(k => `<option value="${k}">${k}</option>`).join('');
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
        <td class="p-3 text-xs font-mono">${s.nis}</td>
        <td class="p-3 font-semibold text-gray-800 text-xs">${s.nama}</td>
        <td class="p-3 text-xs">${s.jk}</td>
        <td class="p-3 text-center">
          <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${badgeColor}">${s.statusPresensi}</span>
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
  btn.disabled = true;
  btn.innerText = 'Menyimpan Jurnal...';

  const res = await callGAS('simpanJurnalMengajar', {
    guruId: currentUser.userId,
    namaGuru: currentUser.nama,
    tanggal: document.getElementById('jrn-tanggal').value,
    jamKe: document.getElementById('jrn-jam').value,
    kelas: document.getElementById('jrn-kelas').value,
    mapel: document.getElementById('jrn-mapel').value,
    materiPokok: document.getElementById('jrn-materi').value,
    hadir: document.getElementById('jrn-hadir').value,
    sakit: document.getElementById('jrn-sakit').value,
    izin: document.getElementById('jrn-izin').value,
    alpha: document.getElementById('jrn-alpha').value,
    catatan: document.getElementById('jrn-catatan').value
  });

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
}

async function muatJurnalGuru() {
  const res = await callGAS('getJurnalGuru', { guruId: currentUser.userId });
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
        <span class="text-xs font-bold text-blue-600">${j.Tanggal} • Jam Ke-${j.Jam_Ke} • Kelas ${j.Kelas}</span>
        <span class="text-[11px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-semibold">
          H:${j.Hadir} | S:${j.Sakit} | I:${j.Izin} | A:${j.Alpha}
        </span>
      </div>
      <p class="font-semibold text-gray-800">${j.Mata_Pelajaran} — ${j.Materi_Pokok}</p>
      <p class="text-xs text-gray-500 mt-0.5">${j.Catatan || '-'}</p>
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
    selectEl.innerHTML = res.daftarKelas.map(k => `<option value="${k}">${k}</option>`).join('');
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
        <div class="font-semibold text-gray-800">${r.nama}</div>
        <div class="text-[11px] text-gray-400">NIS: ${r.nis}</div>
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
      <td class="p-2.5 text-center font-bold" id="nr-pred-${idx}">${r.predikat}</td>
      <td class="p-2">
        <div class="flex gap-1.5 items-start">
          <textarea id="nr-desk-${idx}" rows="2" oninput="nilaiRaporRows[${idx}].deskripsi = this.value" placeholder="Klik Buat Deskripsi Rapor AI atau ketik manual..." class="w-full p-1.5 border border-gray-300 rounded text-[11px] leading-snug">${r.deskripsi}</textarea>
          <button onclick="copyDeskripsiSiswa(${idx})" title="Salin Deskripsi" class="p-1.5 bg-gray-100 hover:bg-gray-200 rounded text-gray-600 shrink-0">
            <i class="fa-solid fa-copy"></i>
          </button>
        </div>
      </td>
    </tr>
  `).join('');
}

function hitungNilaiBaris(idx, field, val) {
  nilaiRaporRows[idx][field] = val === '' ? '' : Number(val);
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
    guruId: currentUser.userId,
    namaGuru: currentUser.nama,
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
      <td>${r.nis}</td>
      <td>${r.nama}</td>
      <td style="text-align:center;">${r.formatif}</td>
      <td style="text-align:center;">${r.sts}</td>
      <td style="text-align:center;">${r.sas}</td>
      <td style="text-align:center; font-weight:bold;">${r.nilaiRapor}</td>
      <td style="text-align:center; font-weight:bold;">${r.predikat}</td>
      <td>${r.deskripsi}</td>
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
      <h1 style="background:#e5e7eb; padding:6px 10px;">BAGIAN ${index + 1}: ${d.Jenis_Dokumen} — ${d.Topik}</h1>
      ${marked.parse(d.Konten_AI || '')}
    </div>
  `).join('');

  document.getElementById('print-konten-body').innerHTML = gabunganHtml;
  switchTab('print');
}

function renderTendikList() {
  const recentBox = document.getElementById('dash-recent-list');
  const tuBox = document.getElementById('list-riwayat-tu');

  if (!riwayatList.length) {
    const empty = '<p class="text-gray-400 text-xs">Belum ada aktivitas kinerja tercatat.</p>';
    recentBox.innerHTML = empty;
    tuBox.innerHTML = empty;
    return;
  }

  const html = riwayatList.map(item => `
    <div class="p-3 rounded-lg bg-gray-50 border border-gray-200 flex justify-between items-start">
      <div>
        <span class="text-[11px] font-bold text-blue-600">${item.Kategori} • ${item.Tanggal}</span>
        <p class="font-semibold text-gray-800">${item.Judul_Pekerjaan}</p>
        <p class="text-xs text-gray-500 mt-0.5">${item.Output_AI || '-'}</p>
      </div>
      <span class="px-2.5 py-1 rounded bg-emerald-100 text-emerald-700 text-xs font-semibold">${item.Status}</span>
    </div>
  `).join('');

  recentBox.innerHTML = html;
  tuBox.innerHTML = html;
}

async function handleGeneratePerangkat() {
  const btn = document.getElementById('btn-gen-ai');
  const oldHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> AI Sedang Menyusun Perangkat...';

  const semester = document.getElementById('gen-semester').value;
  const topikInput = document.getElementById('gen-topik').value;

  const payload = {
    guruId: currentUser.userId,
    nip: currentUser.nip,
    namaGuru: currentUser.nama,
    jenisDokumen: document.getElementById('gen-jenis').value,
    mapel: document.getElementById('gen-mapel').value,
    kelas: document.getElementById('gen-kelas').value,
    waktu: document.getElementById('gen-waktu').value,
    topik: `${topikInput} (Semester ${semester})`
  };

  const res = await callGAS('generatePerangkatAI', payload);
  btn.disabled = false;
  btn.innerHTML = oldHtml;

  if (res.status === 'success') {
    activeDoc = {
      ID_Perangkat: res.id,
      GuruID: payload.guruId,
      Tanggal: new Date().toISOString().substring(0, 10),
      Jenis_Dokumen: payload.jenisDokumen,
      Mata_Pelajaran: payload.mapel,
      Kelas: payload.kelas,
      Topik: payload.topik,
      Nama_Guru: payload.namaGuru,
      NIP: payload.nip,
      Konten_AI: res.konten
    };
    document.getElementById('preview-ai-box').innerHTML = marked.parse(res.konten);
    showToast(res.message, 'success');
    await muatRiwayat();
  } else {
    showToast(res.message || 'Gagal membuat perangkat ajar.', 'error');
  }
}

async function handleSimpanTendik() {
  const btn = document.getElementById('btn-simpan-tu');
  btn.disabled = true;
  btn.innerText = 'Menyimpan...';

  const res = await callGAS('simpanKerjaTendik', {
    tendikId: currentUser.userId,
    nip: currentUser.nip,
    namaTendik: currentUser.nama,
    kategori: document.getElementById('tu-kategori').value,
    judulPekerjaan: document.getElementById('tu-judul').value,
    durasiMenit: document.getElementById('tu-durasi').value,
    outputAI: document.getElementById('tu-output').value
  });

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