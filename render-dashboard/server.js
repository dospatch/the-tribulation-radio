const http = require("node:http");

const PORT = Number(process.env.PORT || 10000);
const STATUS_URL = String(process.env.RADIO_STATUS_URL || "https://tribulationradio.freesrv.com/?health=1").trim();
const CACHE_MS = 15000;
const TIMEOUT_MS = 8000;
let cached = null;
let cachedAt = 0;

function statusCandidates() {
  const candidates = [STATUS_URL];
  try {
    const base = new URL(STATUS_URL);
    for (const route of ["/health", "/healthz", "/?health=1"]) {
      const candidate = new URL(route, base.origin).toString();
      if (!candidates.includes(candidate)) candidates.push(candidate);
    }
  } catch {}
  return candidates;
}

async function getRadioStatus() {
  const now = Date.now();
  if (cached && now - cachedAt < CACHE_MS) {
    return { data: cached, stale: false, checkedAt: cachedAt, error: null };
  }
  const failures = [];
  for (const target of statusCandidates()) {
    try {
      const response = await fetch(target, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) {
        failures.push(new URL(target).pathname + new URL(target).search + " returned HTTP " + response.status);
        continue;
      }
      const data = await response.json();
      if (!data || typeof data !== "object" || !("status" in data) || !("radio" in data)) {
        failures.push(new URL(target).pathname + " returned an unexpected status payload");
        continue;
      }
      cached = data;
      cachedAt = Date.now();
      return { data: cached, stale: false, checkedAt: cachedAt, error: null };
    } catch (error) {
      failures.push(error.name === "TimeoutError" ? "Status request timed out" : error.message);
    }
  }
  return { data: cached, stale: Boolean(cached), checkedAt: cachedAt, error: failures.join("; ") || "No radio status endpoint responded" };
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function page(result) {
  const status = result.data || {};
  const station = status.station || {};
  const stale = result.stale;
  const hostReachable = Boolean(result.data && !stale && status.status === "online");
  const live = Boolean(result.data && !stale && status.radio === "live");
  const track = station.currentTrack?.title || "Waiting for the next broadcast";
  const state = stale ? "Connection issue • Last known status" :
    (!result.data ? "Station host unavailable" : hostReachable ? "Station host connected" : "Station host is starting");
  const statusColor = hostReachable ? "#8bd4a5" : "#e8c16b";
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const checked = result.checkedAt ? new Date(result.checkedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "Never";
  const updated = status.timestamp ? esc(status.timestamp) : "Unknown";
  const botLabel = hostReachable ? "Online" : stale ? "Last known" : "Unknown";
  const broadcastLabel = live ? "LIVE" : stale ? "Last known" : "Offline";
  const volume = Math.max(0, Math.min(100, number(status.volume ?? station.volume)));
  const discordLink = String(process.env.DISCORD_INVITE_URL || "").trim();
  const invite = discordLink && /^https:\/\/discord\.gg\//.test(discordLink)
    ? '<a class="button button-outline" href="' + esc(discordLink) + '" target="_blank" rel="noopener">Join our Discord ↗</a>'
    : '<a class="button button-outline" href="#community">Discord invite coming soon ↗</a>';

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#080a0e"><meta name="description" content="Tribulation Radio station status — Faith, Hope, Encouragement.">
<meta http-equiv="refresh" content="30"><title>Tribulation Radio • Station</title>
<style>
:root{color-scheme:dark;--bg:#080a0e;--panel:#111720;--panel2:#151d28;--line:#293442;--gold:#e8c16b;--muted:#a5afbd;--text:#f8f7f3;--green:#8bd4a5}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(ellipse at 75% -8%,#263347 0,transparent 38%),radial-gradient(ellipse at 4% 35%,#251d11 0,transparent 28%),var(--bg);color:var(--text);font:16px/1.6 Inter,system-ui,-apple-system,Segoe UI,Arial,sans-serif}
a{color:inherit;text-decoration:none}.wrap{width:min(1120px,92%);margin:auto}.nav{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:20px 0;border-bottom:1px solid #ffffff12}
.brand{display:flex;align-items:center;gap:12px;font-size:12px;font-weight:850;letter-spacing:.1em}.logo{width:43px;height:43px;display:grid;place-items:center;border-radius:14px;background:linear-gradient(145deg,#f4d994,#9d702b);font-size:22px}
.navlinks{display:flex;gap:24px;color:#c5ccd5;font-size:14px}.navlinks a:hover{color:var(--gold)}
.button{display:inline-flex;align-items:center;justify-content:center;padding:11px 17px;border-radius:12px;font-size:13px;font-weight:800;transition:transform .2s}.button:hover{transform:translateY(-2px)}.button-gold{background:linear-gradient(135deg,#f0d48d,#c19445);color:#17130b}.button-outline{border:1px solid #3a4655;background:#141b25}
.hero{padding:64px 0 45px;display:grid;grid-template-columns:1.05fr .95fr;gap:40px;align-items:center}.eyebrow{color:var(--gold);font-size:11px;font-weight:850;letter-spacing:.2em;text-transform:uppercase}
h1{font-size:clamp(42px,6.5vw,72px);line-height:1.04;letter-spacing:-.06em;margin:15px 0}.gold{color:var(--gold)}.lead{color:#b9c3cf;font-size:18px;max-width:570px}.actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:25px}
.station{border:1px solid #303b49;border-radius:25px;padding:27px;background:linear-gradient(145deg,#1a2432,#0d1219 75%);box-shadow:0 25px 75px #0006;position:relative;overflow:hidden}.station:before{content:"";position:absolute;right:-90px;top:-100px;width:270px;height:270px;border:1px solid #d9a84b20;border-radius:50%;background:#d9a84b0b}
.station-head{position:relative;display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:10px;letter-spacing:.12em;font-weight:850;color:var(--gold)}.status-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:${statusColor};box-shadow:0 0 11px ${statusColor};margin-right:7px}
.art{height:155px;display:grid;place-items:center;font-size:86px;filter:drop-shadow(0 10px 22px #d9a84b22)}.station h2{font-size:25px;letter-spacing:-.04em;margin:0}.station .desc{color:var(--muted);margin:5px 0 0}
.player{margin-top:20px;padding:15px;border:1px solid #ffffff12;border-radius:15px;background:#090d13b8}.player-top,.player-bottom{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#c2cbd6}.playing{color:${live ? "var(--green)" : "var(--gold)"};font-weight:850;letter-spacing:.1em}.bars{display:flex;align-items:center;gap:4px;height:28px;margin:10px 0}.bars i{width:3px;border-radius:4px;background:linear-gradient(#f0d48d,#9d702b);height:var(--h)}
.section{padding:35px 0 65px}.section-head{display:flex;justify-content:space-between;align-items:end;gap:20px;margin-bottom:22px}.section h2{font-size:clamp(26px,3.5vw,35px);line-height:1.2;letter-spacing:-.04em;margin:8px 0}.muted{color:var(--muted)}.section-head p{max-width:430px;margin:0}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}.metric{border:1px solid var(--line);border-radius:17px;padding:20px;background:linear-gradient(145deg,var(--panel2),var(--panel));min-width:0}.metric-label{color:#91a0b2;font-size:10px;letter-spacing:.14em;font-weight:800;text-transform:uppercase}.metric-value{font-size:20px;font-weight:800;margin-top:8px;overflow-wrap:anywhere}.metric-value.small{font-size:16px}.metric-icon{font-size:20px;margin-bottom:9px}
.volume-track{height:5px;background:#293341;border-radius:99px;margin-top:12px;overflow:hidden}.volume-fill{height:100%;width:${volume}%;background:linear-gradient(90deg,#bd8c39,#f0d48d);border-radius:99px}
.notice{display:flex;align-items:flex-start;gap:14px;border:1px solid #55452b;background:linear-gradient(110deg,#211c13,#111720);border-radius:17px;padding:20px}.notice-icon{font-size:22px}.notice h3{font-size:15px;margin:0 0 4px}.notice p{color:var(--muted);font-size:13px;margin:0}
.community{display:flex;align-items:center;justify-content:space-between;gap:22px;padding:28px;border:1px solid #5a482a;border-radius:22px;background:linear-gradient(110deg,#211c13,#111720 70%)}.community h2{margin:7px 0}.community p{margin:0;color:var(--muted)}
.footer{display:flex;justify-content:space-between;gap:15px;flex-wrap:wrap;border-top:1px solid #ffffff12;padding:24px 0;color:#8793a2;font-size:12px}
@media(max-width:800px){.navlinks{display:none}.hero{grid-template-columns:1fr;padding-top:45px;gap:25px}.metrics{grid-template-columns:repeat(2,1fr)}.section-head{align-items:start;flex-direction:column}.community{align-items:start;flex-direction:column}}
@media(max-width:430px){.metrics{grid-template-columns:1fr 1fr;gap:9px}.metric{padding:15px}.metric-value{font-size:17px}.hero h1{font-size:clamp(42px,13vw,60px)}.station{padding:20px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}

/* Station control-center sidebar */
body{padding-left:0}.side-nav{position:fixed;z-index:20;left:0;top:0;bottom:0;width:238px;padding:20px 15px;background:linear-gradient(180deg,#111823,#090d13);border-right:1px solid #293442;display:flex;flex-direction:column;gap:18px;box-shadow:12px 0 35px #0002}.side-brand{display:flex;align-items:center;gap:10px;padding:5px 8px 17px;border-bottom:1px solid #ffffff12;color:#f4d994;font-size:11px;font-weight:900;letter-spacing:.08em}.side-mark{width:38px;height:38px;display:grid;place-items:center;border-radius:12px;background:linear-gradient(145deg,#f4d994,#9d702b);font-size:21px}.side-caption{padding:0 10px;color:#718093;font-size:9px;font-weight:900;letter-spacing:.18em;text-transform:uppercase}.side-links{display:grid;gap:5px}.side-links a{display:flex;align-items:center;gap:11px;padding:11px 12px;border:1px solid transparent;border-radius:11px;color:#bac4d0;font-size:13px;font-weight:750}.side-links a:hover{color:var(--gold);background:#d9a84b12;border-color:#d9a84b24}.side-health{margin-top:auto;border:1px solid #293442;background:#111720;border-radius:14px;padding:13px}.side-health .label{font-size:9px;color:#91a0b2;font-weight:850;letter-spacing:.13em;text-transform:uppercase}.side-health strong{display:block;font-size:12px;margin-top:5px;color:#e8c16b}.sidebar-toggle{display:none;position:fixed;z-index:30;left:12px;top:12px;border:1px solid #3a4655;border-radius:11px;background:#141b25;color:var(--gold);padding:10px 13px;font-weight:850}@media(min-width:1000px){body{padding-left:238px}.wrap{width:min(1120px,calc(100% - 48px))}}@media(max-width:999px){.sidebar-toggle{display:block}.side-nav{width:min(275px,84vw);transform:translateX(-105%);transition:transform .22s ease}.side-nav.open{transform:translateX(0)}body.sidebar-open:after{content:"";position:fixed;inset:0;z-index:15;background:#0009}.nav{padding-top:64px}}@media(prefers-reduced-motion:reduce){.side-nav{transition:none}}
</style></head>
<body>
<button class="sidebar-toggle" id="sidebar-toggle" aria-expanded="false" aria-controls="station-sidebar">☰ Menu</button><aside class="side-nav" id="station-sidebar" aria-label="Station dashboard navigation"><a class="side-brand" href="https://the-tribulation-radio.vercel.app/"><span class="side-mark">📻</span><span>TRIBULATION RADIO</span></a><div class="side-caption">Control center</div><nav class="side-links"><a href="https://the-tribulation-radio.vercel.app/">⌂ <span>Station website</span></a><a href="/">▦ <span>Overview dashboard</span></a><a href="#status">◉ <span>Live status</span></a><a href="#community">♧ <span>Community</span></a><a href="https://tribulationradio.freesrv.com/" target="_blank" rel="noopener">↗ <span>Station host</span></a></nav><div class="side-health"><div class="label">Host snapshot</div><strong>Check below for live host and broadcast details</strong></div></aside>
<header class="wrap nav"><a class="brand" href="#"><span class="logo">📻</span><span>TRIBULATION RADIO</span></a>
<nav class="navlinks"><a href="#station">Station</a><a href="#status">Live status</a><a href="#community">Community</a></nav><a class="button button-gold" href="#community">Join the community ↗</a></header>
<main>
<section class="wrap hero" id="station"><div><div class="eyebrow">Faith • Hope • Encouragement</div><h1>Faith. Hope.<br><span class="gold">Sound.</span></h1><p class="lead">Welcome to Tribulation Radio—a station and community built to bring encouragement, uplifting sound, and people together.</p><div class="actions"><a class="button button-gold" href="#status">Explore station status ↓</a><a class="button button-outline" href="#community">Our community ✦</a></div></div>
<div class="station"><div class="station-head"><span><span class="status-dot"></span>STATION ${live ? "LIVE" : "STATUS"}</span><span>24/7 RADIO</span></div><div class="art" aria-hidden="true">📻</div><h2>${esc(track)}</h2><p class="desc">${live ? "Broadcast is currently marked live by the host." : "A hopeful station. A welcoming community."}</p><div class="player"><div class="player-top"><strong>TRIBULATION RADIO</strong><span class="playing">${live ? "● ON AIR" : "○ STANDBY"}</span></div><div class="bars" aria-hidden="true"><i style="--h:8px"></i><i style="--h:19px"></i><i style="--h:13px"></i><i style="--h:25px"></i><i style="--h:16px"></i><i style="--h:22px"></i><i style="--h:10px"></i><i style="--h:26px"></i><i style="--h:14px"></i><i style="--h:20px"></i><i style="--h:9px"></i><i style="--h:23px"></i></div><div class="player-bottom"><span>Music • Faith • Encouragement</span><span>${live ? "LIVE" : "HOST NOT CONNECTED"}</span></div></div></div></section>
<section class="wrap section" id="status"><div class="section-head"><div><div class="eyebrow">Station dashboard</div><h2>Broadcast status</h2></div><p class="muted">A live status snapshot from the radio host. This page refreshes automatically every 30 seconds.</p></div>
<div class="metrics">
<div class="metric"><div class="metric-icon">🤖</div><div class="metric-label">Discord Bot</div><div class="metric-value">${esc(botLabel)}</div></div>
<div class="metric"><div class="metric-icon">📡</div><div class="metric-label">Live Broadcast</div><div class="metric-value" style="color:${live ? "var(--green)" : "var(--muted)"}">${esc(broadcastLabel)}</div></div>
<div class="metric"><div class="metric-icon">🔊</div><div class="metric-label">Voice Connection</div><div class="metric-value small">${esc(stale ? "Last known: " + (status.voice || "Unknown") : status.voice || "Unknown")}</div></div>
<div class="metric"><div class="metric-icon">🎵</div><div class="metric-label">Music Library</div><div class="metric-value">${number(station.tracks)} tracks</div></div>
<div class="metric"><div class="metric-icon">🎚️</div><div class="metric-label">Station Volume</div><div class="metric-value">${volume}%</div><div class="volume-track"><div class="volume-fill"></div></div></div>
<div class="metric"><div class="metric-icon">🎤</div><div class="metric-label">Song Requests</div><div class="metric-value">${number(status.requests?.pending)} pending</div></div>
<div class="metric"><div class="metric-icon">👥</div><div class="metric-label">Listeners</div><div class="metric-value">${number(station.listeners)}</div></div>
<div class="metric"><div class="metric-icon">🕒</div><div class="metric-label">Host Check</div><div class="metric-value small">${esc(checked)}</div></div>
</div></section>
<section class="wrap section"><div class="notice"><div class="notice-icon">ℹ️</div><div><h3>${esc(state)}</h3><p>${result.error ? "We could not retrieve a fresh status from the host. " + esc(result.error) : "The host timestamp is " + updated + ". Playback controls are managed through the station host and Discord bot."}</p></div></div></section>
<section class="wrap section" id="community"><div class="community"><div><div class="eyebrow">Come be part of it</div><h2>Join the Tribulation Radio community</h2><p>Connect with listeners, share encouragement, and keep up with station news.</p></div>${invite}</div></section>
</main><footer class="wrap footer"><span>© ${new Date().getFullYear()} Tribulation Radio. All rights reserved.</span><span>Real Music • Real People • Real Faith</span><span>Main station: <a href="https://tribulationradio.freesrv.com/">tribulationradio.freesrv.com ↗</a></span></footer>
<script>
const sideToggle=document.getElementById("sidebar-toggle"),sideNav=document.getElementById("station-sidebar");sideToggle.addEventListener("click",()=>{const open=sideNav.classList.toggle("open");document.body.classList.toggle("sidebar-open",open);sideToggle.setAttribute("aria-expanded",String(open));sideToggle.textContent=open?"✕ Close":"☰ Menu";});sideNav.querySelectorAll("a").forEach(link=>link.addEventListener("click",()=>{sideNav.classList.remove("open");document.body.classList.remove("sidebar-open");sideToggle.setAttribute("aria-expanded","false");sideToggle.textContent="☰ Menu";}));
</script>
</body></html>`;
}

function updateChannels() {
  let configured = {};
  try { configured = JSON.parse(process.env.DISCORD_WEBHOOKS_JSON || "{}"); } catch {}
  const channels = {};
  for (const [name, url] of Object.entries(configured)) {
    if (typeof url === "string" && /^https:\/\/discord\.com\/api\/webhooks\//.test(url)) channels[name] = url;
  }
  if (process.env.DISCORD_WEBHOOK_URL && /^https:\/\/discord\.com\/api\/webhooks\//.test(process.env.DISCORD_WEBHOOK_URL)) {
    channels["Radio Updates"] = channels["Radio Updates"] || process.env.DISCORD_WEBHOOK_URL;
  }
  return channels;
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 16000) { reject(new Error("Request too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch { reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}
function safeKeyMatch(a, b) {
  const crypto = require("node:crypto");
  if (!a || !b) return false;
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function updatesForm() {
  const channels = updateChannels();
  const options = Object.keys(channels).map(name => '<option value="' + esc(name) + '">' + esc(name) + '</option>').join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tribulation Radio • Update Center</title><style>
  :root{color-scheme:dark;--bg:#080a0e;--panel:#111720;--line:#293442;--gold:#e8c16b;--muted:#a5afbd}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 75% 0,#263347,transparent 40%),var(--bg);color:#f8f7f3;font:16px/1.6 system-ui,Arial}.wrap{width:min(850px,92%);margin:auto}.nav{padding:22px 0;border-bottom:1px solid #ffffff12;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}a{color:var(--gold);text-decoration:none}.hero{padding:35px 0 15px}.eyebrow{font-size:11px;letter-spacing:.18em;color:var(--gold);font-weight:900}h1{font-size:clamp(32px,6vw,54px);line-height:1.1;margin:10px 0}.card{background:linear-gradient(145deg,#151d28,#10151d);border:1px solid var(--line);border-radius:20px;padding:24px;margin:15px 0}label{display:block;font-size:12px;font-weight:800;color:#c5ccd5;margin:14px 0 6px}input,select,textarea{width:100%;background:#080d13;color:#f8f7f3;border:1px solid #354253;border-radius:10px;padding:12px;font:inherit}textarea{min-height:105px;resize:vertical}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.btn{margin-top:18px;border:0;border-radius:11px;padding:13px 20px;background:linear-gradient(135deg,#f0d48d,#c19445);color:#17130b;font-weight:900;font-size:14px}.hint{font-size:12px;color:var(--muted)}#result{margin-top:14px;font-weight:800}@media(max-width:600px){.grid{grid-template-columns:1fr}.card{padding:17px}}</style></head><body><header class="wrap nav"><strong style="color:#f4d994">📻 TRIBULATION RADIO • UPDATE CENTER</strong><a href="/">← Station dashboard</a></header><main class="wrap"><section class="hero"><div class="eyebrow">ADMIN • DISCORD PUBLISHER</div><h1>Publish a station update.</h1><p style="color:var(--muted)">Fill this out and submit. The update will be formatted and posted directly to the selected Discord channel.</p></section><form class="card" id="update-form"><label>Admin key (private)</label><input id="key" type="password" autocomplete="current-password" required placeholder="Enter the Update Admin Key"><div class="grid"><div><label>Update categories (select all that apply)</label><div id="category-list" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#080d13;border:1px solid #354253;border-radius:10px;padding:12px"><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="✨ Added" style="width:auto">✨ Added</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🛠️ Fixed" style="width:auto">🛠️ Fixed</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🐛 Bug Fixes" style="width:auto">🐛 Bug Fixes</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🚀 Improvements" style="width:auto">🚀 Improvements</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="📢 Announcements" style="width:auto">📢 Announcements</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="📻 Radio Updates" style="width:auto">📻 Radio Updates</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🔒 Security" style="width:auto">🔒 Security</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="⚠️ Known Issues" style="width:auto">⚠️ Known Issues</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🗓️ Schedule / Programming" style="width:auto">🗓️ Schedule / Programming</label><label style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" name="category" value="🧰 Maintenance" style="width:auto">🧰 Maintenance</label></div></div><div><label>Discord destination</label><select id="channel" required>${options || '<option value="">Webhook not configured yet</option>'}</select></div></div><label>Update title</label><input id="title" maxlength="240" required placeholder="Example: Station Dashboard Improvements"><label>What changed? (one item per line)</label><textarea id="details" maxlength="5000" required placeholder="Added a new station status tile\nFixed dashboard mobile navigation\nResolved a player status display bug"></textarea><label>Optional version / reference</label><input id="version" maxlength="80" placeholder="Example: v1.2 or December update"><label>Optional extra note</label><textarea id="note" maxlength="1500" placeholder="Maintenance details, known limitations, or next steps"></textarea><button class="btn" type="submit">📣 Submit & Post to Discord</button><div id="result" role="status"></div><p class="hint">The admin key and Discord webhook URLs are never shown publicly. Keep your admin key private.</p></form></main><script>
const adminKeyInput=document.getElementById("key");try{adminKeyInput.value=sessionStorage.getItem("tribulationRadioUpdateAdminKey")||"";}catch{}adminKeyInput.addEventListener("input",()=>{try{sessionStorage.setItem("tribulationRadioUpdateAdminKey",adminKeyInput.value);}catch{}});document.getElementById("update-form").addEventListener("submit",async e=>{e.preventDefault();const out=document.getElementById("result"),btn=e.currentTarget.querySelector("button"),selectedCategories=[...document.querySelectorAll('input[name="category"]:checked')].map(input=>input.value);if(!selectedCategories.length){out.textContent="⚠️ Select at least one update category.";return;}btn.disabled=true;out.textContent="Publishing…";try{const res=await fetch("/api/updates",{method:"POST",headers:{"content-type":"application/json","x-admin-key":adminKeyInput.value},body:JSON.stringify({category:selectedCategories.join(" • "),channel:document.getElementById("channel").value,title:document.getElementById("title").value,details:document.getElementById("details").value,version:document.getElementById("version").value,note:document.getElementById("note").value})});const data=await res.json();if(!res.ok)throw new Error(data.error||"Posting failed");out.textContent="✅ Posted successfully to Discord!";e.currentTarget.reset();adminKeyInput.value=sessionStorage.getItem("tribulationRadioUpdateAdminKey")||"";}catch(err){out.textContent="❌ "+err.message;}finally{btn.disabled=false;}});
</script></body></html>`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://" + (req.headers.host || "localhost"));
  if (url.pathname === "/updates" || url.pathname === "/updates/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(updatesForm());
    return;
  }
  if (url.pathname === "/api/updates" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const adminKey = String(process.env.UPDATE_ADMIN_KEY || "");
      if (!adminKey || !safeKeyMatch(req.headers["x-admin-key"], adminKey)) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "Invalid admin key. Configure UPDATE_ADMIN_KEY in Render and enter it here." }));
        return;
      }
      const channels = updateChannels();
      const webhook = channels[String(body.channel || "")];
      if (!webhook) throw new Error("This Discord destination is not configured. Add its webhook in DISCORD_WEBHOOKS_JSON.");
      const category = String(body.category || "📢 Announcements").slice(0, 80);
      const title = String(body.title || "").trim().slice(0, 240);
      const details = String(body.details || "").trim().slice(0, 5000);
      const version = String(body.version || "").trim().slice(0, 80);
      const note = String(body.note || "").trim().slice(0, 1500);
      if (!title || !details) throw new Error("Please enter an update title and change details.");
      const bullets = details.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 30).map(line => "• " + line).join("\n");
      const embed = { title: category + " — " + title, description: bullets, color: category.includes("Bug") || category.includes("Known") ? 15158332 : category.includes("Fixed") ? 3066993 : 15844367, timestamp: new Date().toISOString(), footer: { text: "Tribulation Radio • Official Station Updates" }, fields: [] };
      if (version) embed.fields.push({ name: "Version / Reference", value: version, inline: true });
      if (note) embed.fields.push({ name: "Additional Note", value: note.slice(0, 1024), inline: false });
      const response = await fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "Tribulation Radio • Updates", embeds: [embed], allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Discord rejected the post (HTTP " + response.status + "). Check the channel webhook.");
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ ok: true, message: "Update posted to Discord." }));
    } catch (error) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: error.message || "Could not publish update." }));
    }
    return;
  }
  if (url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: true, service: "tribulation-radio-render-status" }));
    return;
  }
  if (url.pathname === "/api/status" && req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type"
    });
    res.end();
    return;
  }
  if (url.pathname === "/api/status") {
    const result = await getRadioStatus();
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-max-age": "86400"
    });
    res.end(JSON.stringify({
      data: result.data,
      stale: result.stale,
      checkedAt: result.checkedAt,
      error: result.error
    }));
    return;
  }
  if (url.pathname !== "/" && url.pathname !== "/status") {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  const result = await getRadioStatus();
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(page(result));
});

server.listen(PORT, "0.0.0.0", () => console.log("Tribulation Radio Render station website listening on port " + PORT));
