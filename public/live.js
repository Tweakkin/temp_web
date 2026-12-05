// Connexion en direct au serveur, avec reconnexion automatique.
// onState(etat) est appelé à chaque changement ; onStatus(true/false) indique la connexion.
function connectLive(url, onState, onStatus) {
  var es = null, last = Date.now(), ok = false;
  function status(v) { if (v !== ok) { ok = v; onStatus && onStatus(v); } }
  function open() {
    try { if (es) es.close(); } catch (e) {}
    es = new EventSource(url);
    last = Date.now();
    es.addEventListener('state', function (e) { last = Date.now(); status(true); onState(JSON.parse(e.data)); });
    es.addEventListener('ping', function () { last = Date.now(); status(true); });
    es.onopen = function () { last = Date.now(); status(true); };
    es.onerror = function () { status(false); };
  }
  open();
  onStatus && onStatus(false);
  // Si plus aucune nouvelle du serveur depuis 25 s : on relance la connexion.
  setInterval(function () { if (Date.now() - last > 25000) { status(false); open(); } }, 5000);
  // Retour sur la page (téléphone sorti de veille) : on vérifie tout de suite.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && (es.readyState === 2 || Date.now() - last > 12000)) open();
  });
  window.addEventListener('online', open);
  window.addEventListener('pageshow', function (e) { if (e.persisted) open(); });
}

var TEAM_COLORS = {
  cyan: '#5CE1E6', rouge: '#FF5757', jaune: '#FFDE59', vert: '#7ED957',
  orange: '#FF914D', violet: '#CB6CE6', rose: '#FF66C4', blanc: '#FFFFFF'
};
function colorOf(name) { return TEAM_COLORS[name] || (/^#[0-9a-f]{3,8}$/i.test(name || '') ? name : TEAM_COLORS.cyan); }
function setsWon(m) {
  var a = 0, b = 0;
  (m.sets || []).forEach(function (s) { if (s[0] > s[1]) a++; else if (s[1] > s[0]) b++; });
  return [a, b];
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

// Public deployments use their HTTPS origin; local servers keep LAN selection.
function refereeUsesPublicUrl() {
  var host = location.hostname;
  return !(/^(localhost|127(?:\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$/i.test(host) ||
    /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || /\.local$/i.test(host));
}
function refereeBaseUrl(state, ip) {
  if (refereeUsesPublicUrl()) return location.origin;
  var addresses = state.addresses || [];
  var host = ip || (addresses[0] && addresses[0].ip);
  return host ? 'http://' + host + ':' + state.port : location.origin;
}
