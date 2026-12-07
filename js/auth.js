const ACCOUNTS_KEY = "revaLocalAccountsV1";
const SESSION_KEY = "revaLocalSessionV1";
const LEGACY_KEYS = [
  "revaCpnsProgressV1",
  "revaCpnsActiveExamV1",
  "revaCpnsLastResultV1",
  "revaCpnsExamHistoryV1",
  "revaCpnsUnlockCelebratedV1",
];

function readJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function accounts() {
  const saved = readJson(ACCOUNTS_KEY, []);
  return Array.isArray(saved) ? saved : [];
}

export function getLocalSession() {
  const session = readJson(SESSION_KEY, null);
  if (!session?.userId) return null;
  return accounts().some((account) => account.id === session.userId) ? session : null;
}

export function accountStorageKey(baseKey) {
  const session = getLocalSession();
  return `${baseKey}:${session?.userId ?? "guest"}`;
}

export function logoutLocal() {
  localStorage.removeItem(SESSION_KEY);
}

function encodeBytes(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function decodeBytes(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function hashPassword(password, salt) {
  if (!crypto?.subtle) throw new Error("Pembuatan akun lokal memerlukan HTTPS atau localhost.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256);
  return encodeBytes(new Uint8Array(digest));
}

function sameHash(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

function migrateLegacyHistory(userId) {
  for (const oldKey of LEGACY_KEYS) {
    const value = localStorage.getItem(oldKey);
    const newKey = `${oldKey}:${userId}`;
    if (value !== null && localStorage.getItem(newKey) === null) localStorage.setItem(newKey, value);
    if (value !== null) localStorage.removeItem(oldKey);
  }
}

function safeNextPath() {
  const next = new URLSearchParams(location.search).get("next");
  const route = next?.split(/[?#]/, 1)[0];
  if (!next || !["index.html", "belajar.html", "tryout.html"].includes(route)) return "index.html";
  return next;
}

function initializeLocalLogin() {
  const root = document.querySelector('[data-page="login"]');
  if (!root) return;
  const session = getLocalSession();
  if (session) {
    location.replace(safeNextPath());
    return;
  }

  const form = document.querySelector("#authForm");
  const emailInput = document.querySelector("#authEmail");
  const passwordInput = document.querySelector("#authPassword");
  const confirmInput = document.querySelector("#authConfirmPassword");
  const confirmRow = document.querySelector("#confirmPasswordRow");
  const alert = document.querySelector("#authAlert");
  const modeSwitch = document.querySelector("#authModeSwitch");
  const submit = document.querySelector("#authSubmit");
  const emailInUse = () => accounts().some((account) => account.email === emailInput.value.trim().toLowerCase());
  let mode = emailInUse() ? "login" : "register";

  const setMode = (nextMode) => {
    mode = nextMode;
    const registering = mode === "register";
    document.querySelector("#authEyebrow").textContent = registering ? "AKUN DI PERANGKAT INI" : "SELAMAT DATANG KEMBALI";
    document.querySelector("#authTitle").textContent = registering ? "Buat ruang belajarmu" : "Masuk ke ruang belajar";
    document.querySelector("#authDescription").textContent = registering
      ? "Buat akun lokal agar progres Reva tersimpan di browser ini."
      : "Lanjutkan persiapan CPNS-mu dari progres terakhir.";
    submit.textContent = registering ? "Buat akun lokal" : "Masuk";
    confirmRow.hidden = !registering;
    passwordInput.autocomplete = registering ? "new-password" : "current-password";
    modeSwitch.textContent = registering ? "Sudah punya akun di perangkat ini? Masuk" : "Belum ada akun di perangkat ini? Buat akun lokal";
    alert.textContent = "";
  };

  emailInput.addEventListener("input", () => {
    if (accounts().length && mode === "register" && emailInUse()) setMode("login");
  });
  modeSwitch.addEventListener("click", () => setMode(mode === "register" ? "login" : "register"));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    alert.textContent = "";
    submit.disabled = true;
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    try {
      if (!emailInput.validity.valid) throw new Error("Masukkan alamat email yang valid.");
      if (mode === "register") {
        if (emailInUse()) throw new Error("Akun ini sudah ada di browser. Silakan masuk.");
        if (password.length < 8) throw new Error("Gunakan kata sandi minimal 8 karakter.");
        if (password !== confirmInput.value) throw new Error("Konfirmasi kata sandi belum sama.");
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const account = {
          id: crypto.randomUUID(),
          email,
          salt: encodeBytes(salt),
          passwordHash: await hashPassword(password, salt),
          createdAt: new Date().toISOString(),
        };
        saveJson(ACCOUNTS_KEY, [...accounts(), account]);
        saveJson(SESSION_KEY, { userId: account.id, email: account.email, loggedInAt: new Date().toISOString() });
        migrateLegacyHistory(account.id);
      } else {
        const account = accounts().find((item) => item.email === email);
        if (!account) {
          setMode("register");
          throw new Error("Akun belum dibuat di browser ini. Buat akun lokal terlebih dahulu.");
        }
        const candidate = await hashPassword(password, decodeBytes(account.salt));
        if (!sameHash(candidate, account.passwordHash)) throw new Error("Email atau kata sandi tidak cocok.");
        saveJson(SESSION_KEY, { userId: account.id, email: account.email, loggedInAt: new Date().toISOString() });
        migrateLegacyHistory(account.id);
      }
      location.replace(safeNextPath());
    } catch (error) {
      alert.textContent = error.message || "Tidak dapat menyimpan akun lokal.";
      submit.disabled = false;
    }
  });

  setMode(mode);
}

initializeLocalLogin();