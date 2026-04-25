// Roayti — shared app utilities (header, auth state, toast, modal)
(function () {
  let currentUser = null;
  let userPromise = null;

  function loadUser() {
    if (userPromise) return userPromise;
    if (!api.getToken() && !document.cookie.includes("token=")) {
      userPromise = Promise.resolve(null);
      return userPromise;
    }
    userPromise = api.get("/api/auth/me").catch(() => null);
    return userPromise;
  }

  async function getUser() {
    if (currentUser !== null) return currentUser;
    currentUser = await loadUser();
    return currentUser;
  }

  function setUser(u) { currentUser = u; userPromise = Promise.resolve(u); }

  // ── Toast ─────────────────────────────────────────────────────
  function ensureToast() {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    return el;
  }
  function toast(msg, type = "") {
    const el = ensureToast();
    el.textContent = msg;
    el.className = type;
    requestAnimationFrame(() => el.classList.add("show"));
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 3500);
  }

  // ── Modal ─────────────────────────────────────────────────────
  function showModal(node) {
    const back = document.createElement("div");
    back.className = "modal-backdrop";
    const modal = document.createElement("div");
    modal.className = "modal";
    if (typeof node === "string") modal.innerHTML = node;
    else modal.appendChild(node);
    back.appendChild(modal);
    document.body.appendChild(back);
    requestAnimationFrame(() => back.classList.add("show"));
    function close() { back.remove(); }
    back.addEventListener("click", (e) => { if (e.target === back) close(); });
    return { close, modal, back };
  }

  // ── Header ────────────────────────────────────────────────────
  async function renderHeader(activeId) {
    const user = await getUser();
    const path = window.location.pathname.split("/").pop() || "index.html";
    const items = [
      { id: "home", label: "روايتي", href: "index.html" },
      { id: "library", label: "المكتبة العامة", href: "library.html" },
    ];
    const navHtml = items
      .map((it) => `<a href="${it.href}" class="${activeId === it.id ? "active" : ""}">${it.label}</a>`)
      .join("");
    const userHtml = user
      ? `<a href="profile.html" class="user-chip" title="${user.username}">
          <span class="avatar">${user.username[0].toUpperCase()}</span>
          <span>${user.username}</span>
        </a>
        <a href="#" id="logoutBtn" class="btn ghost sm">خروج</a>`
      : `<a href="login.html" class="btn secondary sm">دخول</a>
         <a href="signup.html" class="btn sm">إنشاء حساب</a>`;
    const html = `
      <div class="inner">
        <a href="index.html" class="brand">
          <span class="quill">📜</span><span>راوي</span>
        </a>
        <nav class="nav">
          ${navHtml}
          ${userHtml}
        </nav>
      </div>`;
    let header = document.querySelector(".site-header");
    if (!header) {
      header = document.createElement("header");
      header.className = "site-header";
      document.body.insertBefore(header, document.body.firstChild);
    }
    header.innerHTML = html;
    const lo = document.getElementById("logoutBtn");
    if (lo) lo.addEventListener("click", async (e) => {
      e.preventDefault();
      try { await api.post("/api/auth/logout"); } catch {}
      api.setToken("");
      currentUser = null;
      userPromise = null;
      window.location.href = "index.html";
    });
  }

  async function requireAuth() {
    const user = await getUser();
    if (!user) {
      window.location.href = `login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      return null;
    }
    return user;
  }

  // ── HTML escape ───────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // ── URL params ────────────────────────────────────────────────
  function qp(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  // ── Theme ─────────────────────────────────────────────────────
  function applyTheme() {
    const t = localStorage.getItem("roayti_theme") || "light";
    document.documentElement.setAttribute("data-theme", t);
  }
  applyTheme();

  window.app = {
    getUser, setUser, renderHeader, requireAuth, toast, showModal, esc, qp, applyTheme,
  };
})();
