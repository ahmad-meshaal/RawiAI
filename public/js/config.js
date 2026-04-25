// ───────────────────────────────────────────────────────────────
// Roayti — frontend config
//
// API_BASE: where the backend lives.
//   • If served from the same origin as the backend (e.g. when the
//     Render service serves both the API and the static files), leave
//     it as "" — relative URLs will hit the same host.
//   • If you host the frontend on GitHub Pages and the backend on
//     Render, set this to your Render URL, e.g.:
//     window.ROAYTI_API_BASE = "https://your-app.onrender.com";
// ───────────────────────────────────────────────────────────────
window.ROAYTI_API_BASE = window.ROAYTI_API_BASE || "";

// You can also override in the browser via localStorage:
//   localStorage.setItem("roayti_api_base", "https://your-app.onrender.com");
const _override = (typeof localStorage !== "undefined") && localStorage.getItem("roayti_api_base");
if (_override) window.ROAYTI_API_BASE = _override;
