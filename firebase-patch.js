// firebase-patch.js
// Dimuat di index.html SETELAH script utama. Tugasnya:
//   1) MENIMPA dua fungsi lama (fetchFromCloud & pushToCloud) supaya bicara ke Firebase,
//      bukan lagi ke Google Apps Script.
//   2) Menambahkan popup login dan tombol "Keluar akun" lewat JavaScript,
//      jadi index.html tidak perlu diubah banyak.
// Cara kerja menimpa: kalau ada dua fungsi bernama sama, yang DIDEFINISIKAN TERAKHIR yang dipakai.

/* ---------- 1) Jembatan ke firebase-sync.js ---------- */
function withTimeout(p, ms) {
  ms = ms || 15000;
  return Promise.race([
    p,
    new Promise(function (_, reject) {
      setTimeout(function () {
        var err = new Error("waktu habis");
        err.name = "AbortError";
        reject(err);
      }, ms);
    })
  ]);
}
function cloudGet() {
  if (!window.cloud) return Promise.reject(new Error("Firebase belum termuat (cek file firebase-sync.js)"));
  return withTimeout(window.cloud.get(state.user_id, state.nama_anak));
}
function cloudSave(body) {
  if (!window.cloud) return Promise.reject(new Error("Firebase belum termuat"));
  return withTimeout(window.cloud.save(body));
}

/* ---------- 2) Popup login ---------- */
function openLogin() {
  var err = document.getElementById("lg-err");
  if (err) err.classList.add("hide");
  document.getElementById("md-login").classList.remove("hide");
}
function closeLogin() {
  document.getElementById("md-login").classList.add("hide");
}
async function doLogin() {
  click();
  var err = document.getElementById("lg-err");
  err.classList.add("hide");
  var pesan = {
    "auth/invalid-credential": "Email atau kata sandi salah.",
    "auth/invalid-email": "Penulisan email salah.",
    "auth/too-many-requests": "Terlalu banyak percobaan. Tunggu sebentar.",
    "auth/network-request-failed": "Tidak ada internet.",
    "auth/unauthorized-domain": "Alamat web ini belum didaftarkan di Firebase (Authorized domains)."
  };
  try {
    if (!window.cloud) throw new Error("Firebase belum termuat");
    await window.cloud.login(
      document.getElementById("lg-email").value.trim(),
      document.getElementById("lg-pass").value
    );
    closeLogin();
    await fetchFromCloud({ showOverlay: true, replaceLocal: false });
  } catch (e) {
    err.textContent = "Gagal masuk: " + (pesan[e.code] || e.code || e.message);
    err.classList.remove("hide");
  }
}
async function doLogout() {
  click();
  await window.cloud.logout();
  isCloudReady = false;
  lastFetchOk = false;
  setSync("offline", "Belum login");
  closeParent();
  openLogin();
}

// Tempelkan popup login & tombol keluar ke halaman (dijalankan sekali saat file ini dimuat)
(function pasangTampilanLogin() {
  document.body.insertAdjacentHTML("beforeend",
    '<div id="md-login" class="ov hide"><div class="box" style="text-align:left">' +
    '<h3 style="font-size:20px">🔐 Masuk Orang Tua</h3>' +
    '<p class="sm" style="font-size:12px">Masuk sekali di tiap HP/tablet agar progres Syamil tersimpan & sama di semua perangkat.</p>' +
    '<input id="lg-email" type="email" placeholder="Email" autocomplete="username">' +
    '<input id="lg-pass" type="password" placeholder="Kata sandi" autocomplete="current-password">' +
    '<div id="lg-err" class="sm hide" style="color:#e11d48"></div>' +
    '<button class="btn" onclick="doLogin()">Masuk</button>' +
    '<button class="btn g" onclick="closeLogin()">Lanjut tanpa Cloud</button>' +
    '</div></div>');
  var set = document.getElementById("pg-set");
  if (set) set.insertAdjacentHTML("beforeend",
    '<button class="btn r" style="margin-top:4px" onclick="doLogout()">Keluar akun</button>');
})();

/* ---------- 3) Fungsi sinkronisasi baru (menimpa yang lama) ---------- */
async function fetchFromCloud(opt = { showOverlay: false, replaceLocal: false }) {
  lastFetchOk = false;
  if (opt.showOverlay) {
    $("load-t").textContent = `Memuat progres ${state.nama_anak || "Syamil"} dari Cloud...`;
    $("ov-load").classList.remove("hide");
    clearTimeout(window._skipT);
    $("skip").classList.add("hide");
    window._skipT = setTimeout(() => $("skip").classList.remove("hide"), 5000);
  }
  if (!navigator.onLine) {
    setSync("offline", "Mode Offline");
    clearTimeout(window._skipT);
    $("ov-load").classList.add("hide");
    return;
  }
  setSync("syncing", "Memuat...");
  try {
    const json = await cloudGet(); // <-- dulu: fetch ke Apps Script, sekarang: Firebase
    if (json.status === "success" && json.data) {
      const d = json.data;
      const cloud = {
        stars: Math.max(0, Number(d.stars) || 0),
        streak: Math.max(0, Number(d.streak) || 0),
        total_solved: Math.max(0, Number(d.total_solved) || 0),
        level_add: clamp(d.level_add), level_sub: clamp(d.level_sub),
        level_mul: clamp(d.level_mul), level_div: clamp(d.level_div),
        read_level: clamp(d.read_level)
      };
      if (d.nama_anak && String(d.nama_anak).trim()) state.nama_anak = String(d.nama_anak).trim();
      if (forceReset || forceOverride || forceTotal) {
        lastFetchOk = true; isCloudReady = true;
        await pushToCloud(false);
        return;
      }
      const keep = state.pending_sync && !opt.replaceLocal;
      Object.keys(cloud).forEach(k => { state[k] = keep ? Math.max(state[k] || 0, cloud[k]) : cloud[k]; });
      lastFetchOk = true; isCloudReady = true;
      saveLocal(); setSync("synced", "Tersinkron");
      if (keep) await pushToCloud(false);
    } else if (json.status === "not_found") {
      lastFetchOk = true; isCloudReady = true;
      await pushToCloud(false);
    } else {
      setSync("error", "Gagal memuat");
      syncMsg("⚠️ Server membalas: " + (json.message || json.status));
    }
  } catch (e) {
    if (e.message === "Belum login") { setSync("offline", "Belum login"); syncMsg("Belum login — masukkan email & sandi."); }
    else { setSync("offline", "Tersimpan Lokal"); syncMsg("⚠️ Gagal: " + (e.name === "AbortError" ? "waktu habis (15 dtk)" : e.message)); }
  } finally {
    clearTimeout(window._skipT);
    $("ov-load").classList.add("hide");
    if (mode) { pills(); subtitle(); }
  }
}

async function pushToCloud(isReset = false) {
  if (isReset) { forceReset = true; forceOverride = true; }
  if (!isCloudReady && !isReset) return;
  if (!navigator.onLine) { setSync("offline", "Mode Offline"); return; }
  if (pushInFlight) { pushAgain = true; return; }
  pushInFlight = true;
  const dR = forceReset, dO = forceOverride, dT = forceTotal;
  forceReset = false; forceOverride = false; forceTotal = false;
  const v0 = changeVersion;
  setSync("syncing", "Menyimpan...");
  try {
    const body = {
      action: "save", user_id: state.user_id, nama_anak: state.nama_anak, stars: state.stars,
      math_level: Math.max(state.level_add, state.level_sub, state.level_mul, state.level_div),
      level_add: state.level_add, level_sub: state.level_sub, level_mul: state.level_mul, level_div: state.level_div,
      read_level: state.read_level, streak: state.streak, total_solved: state.total_solved,
      set_levels: dO, set_total: dT, reset: dR
    };
    const json = await cloudSave(body); // <-- dulu: POST ke Apps Script, sekarang: Firebase
    if (json.status === "success") {
      if (changeVersion === v0) {
        state.pending_sync = false;
        try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
      }
      setSync("synced", "Tersinkron");
    } else {
      forceReset = forceReset || dR; forceOverride = forceOverride || dO; forceTotal = forceTotal || dT;
      setSync("offline", "Tersimpan Lokal");
    }
  } catch (e) {
    forceReset = forceReset || dR; forceOverride = forceOverride || dO; forceTotal = forceTotal || dT;
    setSync("offline", e.message === "Belum login" ? "Belum login" : "Tersimpan Lokal");
  } finally {
    pushInFlight = false;
    if (pushAgain) { pushAgain = false; pushToCloud(false); }
  }
}
