// Roayti API helper — wraps fetch with auth token + error handling
(function () {
  const TOKEN_KEY = "roayti_token";

  function base() { return window.ROAYTI_API_BASE || ""; }
  function getToken() { return localStorage.getItem(TOKEN_KEY) || ""; }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

  async function request(path, opts = {}) {
    const url = base() + path;
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      opts.headers || {}
    );
    const token = getToken();
    if (token) headers["Authorization"] = "Bearer " + token;

    const res = await fetch(url, {
      method: opts.method || "GET",
      headers,
      credentials: "include",
      body: opts.body ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined,
    });

    let data = null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      try { data = await res.json(); } catch { data = null; }
    } else if (res.status !== 204) {
      try { data = await res.text(); } catch { data = null; }
    }
    if (!res.ok) {
      const msg = (data && data.message) || `خطأ ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function uploadFile(file) {
    const fd = new FormData();
    fd.append("file", file);
    const headers = {};
    const token = getToken();
    if (token) headers["Authorization"] = "Bearer " + token;
    const res = await fetch(base() + "/api/upload", {
      method: "POST", headers, body: fd, credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "فشل الرفع");
    return data;
  }

  // Resolve uploaded file URLs (which are relative to the API server)
  function fileUrl(u) {
    if (!u) return "";
    if (u.startsWith("http://") || u.startsWith("https://")) return u;
    return base() + u;
  }

  window.api = {
    base, getToken, setToken, request, uploadFile, fileUrl,
    get: (p) => request(p),
    post: (p, body) => request(p, { method: "POST", body }),
    put: (p, body) => request(p, { method: "PUT", body }),
    patch: (p, body) => request(p, { method: "PATCH", body }),
    del: (p) => request(p, { method: "DELETE" }),
  };
})();
