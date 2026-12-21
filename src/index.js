const {
  Client,
  GatewayIntentBits,
  ActivityType,
  REST,
  Routes
} = require("discord.js");

const fs = require("node:fs");
const http = require("node:http");
const crypto = require("node:crypto");

const config = require("./config");
const RadioPlayer = require("./radio/player");
const UrlMusicQueue = require("./radio/url-music-queue");
const StationEngine = require("./radio/station");
const RequestQueue = require("./radio/requests");
const PlayHistory = require("./radio/play-history");
const StationAutomation = require("./radio/automation");
const DeploymentAnnouncements = require("./radio/deployment-announcements");
const path = require("node:path");
const { liveEmbed, liveButtons } = require("./radio/embeds");
const { canControlRadio } = require("./permissions");
const { validatePlaybackUrl } = require("./radio/url-safety");

if (!config.token) {
  console.error("DISCORD_TOKEN is missing.");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const radio = new RadioPlayer(client, config);
const urlMusicQueue = new UrlMusicQueue(client, config);
const requestQueue = new RequestQueue(path.join(__dirname, "..", "data", "requests.json"));
const playHistory = new PlayHistory(path.join(__dirname, "..", "data", "play-history.json"));

const station = new StationEngine({
  musicDir: path.join(__dirname, "..", "music"),
  stationIdDir: path.join(__dirname, "..", "station-ids"),
  announcementDir: path.join(__dirname, "..", "announcements"),
  volume: config.volume
});

const discordRest = new REST({ version: "10" }).setToken(config.token);

async function sendSongRequestLog(interaction, title, description, requestId) {
  const channel = (config.requestChannelId ? await client.channels.fetch(config.requestChannelId).catch(() => null) : null) || interaction.guild.channels.cache.find(ch => ch.name.toLowerCase().replace(/[^a-z0-9]/g, "") === "songrequests" && ch.isTextBased());
  if (!channel?.isTextBased()) { console.warn("[Song request log] Song Requests channel unavailable."); return; }
  await channel.send({ embeds: [{ title, description, fields: [{ name: "Request ID", value: "`" + requestId + "`", inline: true }, { name: "Handled by", value: "<@" + interaction.user.id + ">", inline: true }], timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } }).catch(error => console.error("[Song request log] Could not post:", error.message));
}

// Maintain one editable Now Playing message in each configured channel.
// Discord REST is used so the voice-channel text chat can be updated as well.
async function upsertNowPlaying(channelId, configKey, payload, label) {
  if (!channelId) return null;
  if (config[configKey]) {
    try {
      return await discordRest.patch(Routes.channelMessage(channelId, config[configKey]), { body: payload });
    } catch (error) {
      const messageWasDeleted = error?.code === 10008 || error?.status === 404;
      if (!messageWasDeleted) {
        console.error("[Now Playing] Could not edit the saved message in", label + ":", error.message);
        return null;
      }
      console.warn("[Now Playing] Saved message was deleted; creating a replacement in", label + ".");
    }
  }
  try {
    const message = await discordRest.post(Routes.channelMessages(channelId), { body: payload });
    if (message?.id) {
      config[configKey] = message.id;
      config.save();
    }
    return message;
  } catch (error) {
    console.error("[Now Playing] Could not publish to", label + ":", error.message);
    return null;
  }
}

// Publish real song/playlist metadata received from the station's ICY stream.
let lastExternalTrackTitle = "";
radio.onTrackChange = async title => {
  const cleanTitle = String(title || "").trim().slice(0, 240);
  if (!cleanTitle || cleanTitle === lastExternalTrackTitle) return;
  lastExternalTrackTitle = cleanTitle;
  try { playHistory.add({ title: cleanTitle, source: "Live stream" }); }
  catch (error) { console.error("[Play history] Could not save live-stream track:", error.message); }
  await upsertNowPlaying(config.statusChannelId, "nowPlayingMessageId", {
    embeds: [{
      title: "🎶 TRIBULATION RADIO • NOW PLAYING",
      description: "**" + cleanTitle.replace(/\*/g, "\\*") + "**",
      fields: [
        { name: "📻 STATION", value: "Tribulation Radio • LIVE", inline: true },
        { name: "🎵 SOURCE", value: "Live stream metadata", inline: true }
      ],
      footer: { text: "This post updates automatically when the song changes." },
      timestamp: new Date().toISOString()
    }]
  }, "status channel");
};

station.onTrackStart = async track => {
  try { playHistory.add({ title: track.title, source: track.type || "Station" }); }
  catch (error) { console.error("[Play history] Could not save station track:", error.message); }
  if (track.type === "request") {
    const request = requestQueue.findApprovedBySong(track.title);
    if (request) requestQueue.markPlayed(request.id);
  }
  const title = String(track.title || "Unknown track").slice(0, 240).replace(/\*/g, "\\*");
  const timestamp = new Date().toISOString();
  const statusPayload = {
    embeds: [{
      title: "🎵 NOW PLAYING",
      description: "**" + title + "**",
      fields: [
        { name: "📻 TYPE", value: String(track.type || "Station").slice(0, 100), inline: true },
        { name: "🟢 STATUS", value: "LIVE • 24/7", inline: true }
      ],
      footer: { text: "📻 Tribulation Radio • This panel updates automatically." },
      timestamp
    }]
  };
  const voicePayload = {
    embeds: [{
      title: "🎶 NOW PLAYING • TRIBULATION RADIO",
      description: "**" + title + "**",
      fields: [
        { name: "📻 STATION", value: "Tribulation Radio", inline: true },
        { name: "🟢 ON AIR", value: "Live broadcast", inline: true }
      ],
      footer: { text: "This post updates automatically whenever the song changes." },
      timestamp
    }]
  };
  await Promise.all([
    upsertNowPlaying(config.statusChannelId, "nowPlayingMessageId", statusPayload, "status channel"),
    upsertNowPlaying(config.voiceChannelId, "voiceNowPlayingMessageId", voicePayload, "voice-channel chat")
  ]);
};

urlMusicQueue.onTrackStart = async item => {
  try { playHistory.add({ title: item?.title || item?.url, source: "Listener / DJ link", requesterId: item?.requester }); }
  catch (error) { console.error("[Play history] Could not save listener/DJ track:", error.message); }
  const title = String(item?.title || item?.url || "Unknown track").slice(0, 240).replace(/\*/g, "\\*");
  const timestamp = new Date().toISOString();
  const statusPayload = {
    embeds: [{
      title: "🎵 NOW PLAYING",
      description: "**" + title + "**",
      fields: [
        { name: "📻 TYPE", value: "Listener / DJ link", inline: true },
        { name: "🟢 STATUS", value: "LIVE • 24/7", inline: true }
      ],
      footer: { text: "📻 Tribulation Radio • This panel updates automatically." },
      timestamp
    }]
  };
  const voicePayload = {
    embeds: [{
      title: "🎶 NOW PLAYING • TRIBULATION RADIO",
      description: "**" + title + "**",
      fields: [
        { name: "📻 STATION", value: "Tribulation Radio", inline: true },
        { name: "🟢 ON AIR", value: "Live broadcast", inline: true }
      ],
      footer: { text: "This post updates automatically whenever the song changes." },
      timestamp
    }]
  };
  await Promise.all([
    upsertNowPlaying(config.statusChannelId, "nowPlayingMessageId", statusPayload, "status channel"),
    upsertNowPlaying(config.voiceChannelId, "voiceNowPlayingMessageId", voicePayload, "voice-channel chat")
  ]);
};

const automation = new StationAutomation({
  station,
  requestQueue,
  channels: { announcement: null }
});
const deploymentAnnouncements = new DeploymentAnnouncements(client, config);

// When submitted-link playback drains, restore the continuous station stream.
urlMusicQueue.onEmpty = async () => {
  if (!client.isReady() || !config.voiceChannelId || radio.getStatus().running) return;
  try {
    const libraryTracks = station.getStatus().tracks;
    if (libraryTracks > 0) {
      if (!station.getStatus().running) await station.start();
      automation.start();
      config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
    } else {
      station.stop();
      automation.stop();
      config.streamUrl = "https://streams.radiomast.io/ref-128k-mp3-stereo";
    }
    config.save();
    await radio.start();
    console.log("[Radio recovery] Restored continuous station broadcast after URL queue drained.");
  } catch (error) {
    console.error("[Radio recovery] Could not restore continuous broadcast:", error.message);
  }
};

async function startStationAfterLibraryUpload() {
  if (!station.getStatus().running && !station.everStarted && station.getStatus().tracks > 0) {
    await station.start();
    automation.start();
    console.log("Auto-started Tribulation Radio after audio was detected.");
  }

  if (station.getStatus().running && config.voiceChannelId && !radio.getStatus().running) {
    config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
    config.save();
    await radio.start();
    console.log("Auto-started Discord voice after station audio was detected.");
  }

  await automation.tick();
}

station.onLibraryChange = async change => {
  console.log(
    "Station library:",
    change.musicCount + " music, " +
    change.stationIds + " station IDs, " +
    change.announcements + " announcements"
  );

  await startStationAfterLibraryUpload();
};

const webPort = Number(process.env.PORT || 10431);
const webHost = "0.0.0.0";
const startedAt = new Date();


const dashboardSessions = new Map();
const DASHBOARD_PASSWORD = String(process.env.DASHBOARD_PASSWORD || "").trim();

function htmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseCookies(request) {
  const header = request.headers.cookie || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}

function dashboardAuthorized(request) {
  const cookies = parseCookies(request);
  const token = cookies.tribulation_dashboard;
  if (!token) return false;
  const expires = dashboardSessions.get(token);
  if (!expires || expires < Date.now()) {
    dashboardSessions.delete(token);
    return false;
  }
  return true;
}

function renderDashboardLogin(message = "") {
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Tribulation Radio • Dashboard Login</title><style>" +
    "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090d12;color:#f5f7fa;font-family:Arial}main{width:min(92%,420px);padding:30px;border:1px solid #27313d;border-radius:20px;background:#111820;box-sizing:border-box}h1{margin-top:0}input,button{width:100%;box-sizing:border-box;padding:13px;margin-top:10px;border-radius:10px;border:1px solid #344150;background:#0b1118;color:#fff}button{cursor:pointer;background:#1d6ee8;border:0;font-weight:700}.error{color:#ff8c8c;margin-top:12px}</style></head><body><main><h1>📻 Tribulation Radio</h1><p>Station dashboard login</p><form method=\"POST\" action=\"/?dashboard=login\"><input name=\"password\" type=\"password\" placeholder=\"Dashboard password\" required><button type=\"submit\">Sign In</button></form>" +
    (message ? "<div class=\"error\">" + htmlEscape(message) + "</div>" : "") +
    "</main></body></html>";
}

function renderDashboard() {
  const stationStatus = station.getStatus();
  const radioStatus = radio.getStatus();
  const field = (label, name, value, multiline = false) =>
    "<label>" + htmlEscape(label) + "<" + (multiline ? "textarea" : "input") +
    " name=\"" + name + "\" " + (multiline ? "rows=\"7\"" : "type=\"text\"") +
    ">" + htmlEscape(value) + (multiline ? "</textarea>" : "") + "</label>";

  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Tribulation Radio • Dashboard</title><style>" +
    ":root{color-scheme:dark}body{margin:0;background:#090d12;color:#f5f7fa;font-family:Arial,Helvetica,sans-serif}main{width:min(1100px,94%);margin:30px auto;padding:28px;box-sizing:border-box}.top{display:flex;justify-content:space-between;gap:20px;align-items:center;flex-wrap:wrap}h1{margin:0 0 6px}.muted{color:#9da9b6}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin:20px 0}.card{padding:18px;border:1px solid #27313d;border-radius:16px;background:#111820}.label{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#8995a3}.value{font-size:19px;font-weight:700;margin-top:6px}form.panel{padding:22px;border:1px solid #27313d;border-radius:16px;background:#111820}label{display:block;margin:15px 0;font-weight:700}input,textarea{display:block;width:100%;box-sizing:border-box;margin-top:7px;padding:12px;border-radius:10px;border:1px solid #344150;background:#0b1118;color:#fff;font:inherit}textarea{resize:vertical}button{padding:12px 18px;border:0;border-radius:10px;background:#1d6ee8;color:#fff;font-weight:700;cursor:pointer;margin:8px 8px 0 0}.secondary{background:#27313d}.notice{padding:13px 16px;border-radius:10px;background:#10251a;border:1px solid #245b38;color:#b8f1c8;margin:15px 0}.warning{padding:13px 16px;border-radius:10px;background:#2b2110;border:1px solid #66501f;color:#f4d99a;margin:15px 0}.section{margin-top:24px}.small{font-size:13px;color:#8e9aa8}a{color:#8fc2ff}</style></head><body><main>" +
    "<div class=\"top\"><div><h1>📻 Tribulation Radio Dashboard</h1><div class=\"muted\">Edit what your Discord station panel says after deployment.</div></div><a href=\"/\">← Status</a></div>" +
    (!DASHBOARD_PASSWORD ? "<div class=\"warning\">Dashboard is disabled because <b>DASHBOARD_PASSWORD</b> is not set in the hosting environment.</div>" : "") +
    "<div class=\"grid\"><div class=\"card\"><div class=\"label\">Bot</div><div class=\"value\">" + (client.isReady() ? "🟢 Online" : "🟡 Starting") + "</div></div><div class=\"card\"><div class=\"label\">Radio</div><div class=\"value\">" + (radioStatus.running ? "🟢 LIVE" : "🔴 OFFLINE") + "</div></div><div class=\"card\"><div class=\"label\">Now Playing</div><div class=\"value\">" + htmlEscape(stationStatus.currentTrack?.title || "Waiting for audio") + "</div></div><div class=\"card\"><div class=\"label\">Library</div><div class=\"value\">" + stationStatus.tracks + " music tracks</div></div></div>" +
    "<form class=\"panel\" method=\"POST\" action=\"/?dashboard=save\"><div class=\"section\"><h2>Discord Station Panel</h2>" +
    field("Station Name", "name", config.name) +
    field("Panel Title", "panelTitle", config.panelTitle) +
    field("Panel Message", "panelDescription", config.panelDescription, true) +
    field("Panel Footer", "panelFooter", config.panelFooter) +
    "<h3>Discord Channel IDs</h3>" +
    field("Announcements Channel ID", "announcementChannelId", config.announcementChannelId) +
    field("Now Playing Channel ID", "statusChannelId", config.statusChannelId) +
    field("Song Requests Channel ID", "requestChannelId", config.requestChannelId) +
    field("Radio Chat Channel ID", "chatChannelId", config.chatChannelId) +
    field("Playlist URLs (one per line)", "playlistUrls", (config.playlistUrls || []).join("\n"), true) +
    field("Voice Channel ID", "voiceChannelId", config.voiceChannelId) +
    field("Radio Staff Role ID", "staffRoleId", config.staffRoleId) +
    "<h3>Station</h3>" + field("Volume (0-100)", "volume", config.volume) +
    "<button type=\"submit\">💾 Save Settings</button><button class=\"secondary\" type=\"submit\" name=\"publish\" value=\"1\">📢 Save & Publish Panel</button></form>" +
    "<p class=\"small\">The panel message is saved and edited instead of creating a new message every time. Changes are stored in <code>data/config.json</code>.</p>" +
    "</main></body></html>";
}

function parseFormBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) request.destroy();
    });
    request.on("end", () => resolve(new URLSearchParams(body)));
    request.on("error", reject);
  });
}

async function handleDashboard(request, response, url) {
  if (!DASHBOARD_PASSWORD) {
    response.writeHead(503, {"Content-Type":"text/html; charset=utf-8"});
    response.end(renderDashboard());
    return true;
  }

  if (request.method === "GET") {
    if (!dashboardAuthorized(request)) {
      response.writeHead(200, {"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});
      response.end(renderDashboardLogin());
      return true;
    }
    response.writeHead(200, {"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});
    response.end(renderDashboard());
    return true;
  }

  if (request.method === "POST" && url.searchParams.get("dashboard") === "login") {
    const form = await parseFormBody(request);
    if (form.get("password") !== DASHBOARD_PASSWORD) {
      response.writeHead(401, {"Content-Type":"text/html; charset=utf-8"});
      response.end(renderDashboardLogin("Incorrect dashboard password."));
      return true;
    }
    const token = crypto.randomBytes(32).toString("hex");
    dashboardSessions.set(token, Date.now() + 7 * 24 * 60 * 60 * 1000);
    response.writeHead(303, {"Location":"/?dashboard=1","Set-Cookie":"tribulation_dashboard="+token+"; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict"});
    response.end();
    return true;
  }

  if (request.method === "POST" && url.searchParams.get("dashboard") === "save") {
    if (!dashboardAuthorized(request)) {
      response.writeHead(303, {"Location":"/?dashboard=1"});
      response.end();
      return true;
    }
    const form = await parseFormBody(request);
    config.name = String(form.get("name") || "Tribulation Radio").trim().slice(0, 100);
    config.panelTitle = String(form.get("panelTitle") || "📻 TRIBULATION RADIO • LIVE STATION").trim().slice(0, 256);
    config.panelDescription = String(form.get("panelDescription") || "").trim().slice(0, 4000);
    config.panelFooter = String(form.get("panelFooter") || "📻 Tribulation Radio • Broadcasting 24/7").trim().slice(0, 2048);
    config.announcementChannelId = String(form.get("announcementChannelId") || "").trim();
    config.statusChannelId = String(form.get("statusChannelId") || "").trim();
    config.requestChannelId = String(form.get("requestChannelId") || "").trim();
    config.chatChannelId = String(form.get("chatChannelId") || "").trim();
    config.playlistUrls = String(form.get("playlistUrls") || "").split(/\r?\n/).map(value => value.trim()).filter(value => /^https?:\/\//i.test(value)).slice(0, 20);
    config.voiceChannelId = String(form.get("voiceChannelId") || "").trim();
    config.staffRoleId = String(form.get("staffRoleId") || "").trim();
    config.volume = Math.min(100, Math.max(0, Number(form.get("volume") || 80)));
    config.save();

    if (form.get("publish") === "1") {
      try {
        const { publishSetupPanel } = require("./radio/setup-panel");
        await publishSetupPanel(client, config);
      } catch (error) {
        console.error("Dashboard panel publish error:", error.message);
      }
    }

    response.writeHead(303, {"Location":"/?dashboard=1&saved=1"});
    response.end();
    return true;
  }

  response.writeHead(405, {"Content-Type":"text/plain; charset=utf-8","Allow":"GET, POST"});
  response.end("Method Not Allowed");
  return true;
}

function getWebStatus() {
  const status = radio.getStatus();
  const stationStatus = station.getStatus();

  return {
    service: "Tribulation Radio",
    status: "online",
    bot: client.isReady() ? "online" : "starting",
    radio: status.running ? "live" : "offline",
    voice: status.connected ? "connected" : "disconnected",
    stream: stationStatus.running ? "configured" : (status.streamConfigured ? "configured" : "not configured"),
    volume: status.volume,
    station: stationStatus,
    requests: { pending: requestQueue.pending().length, approved: requestQueue.approved().length },
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt: startedAt.toISOString(),
    timestamp: new Date().toISOString()
  };
}

function renderStatusPage() {
  const status = radio.getStatus();
  const stationStatus = station.getStatus();
  const botOnline = client.isReady();
  const radioState = status.running ? "LIVE" : "OFFLINE";
  const radioIcon = status.running ? "🟢" : "🔴";
  const voiceState = status.connected ? "Connected" : "Disconnected";
  const streamState = stationStatus.running ? "Tribulation Radio Engine" : (status.streamConfigured ? "External stream" : "Waiting for station audio");

  return "<!doctype html>" +
    '<html lang="en"><head>' +
    '<meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="refresh" content="30">' +
    '<title>Tribulation Radio • Status</title>' +
    '<style>' +
    ':root{color-scheme:dark;font-family:Arial,Helvetica,sans-serif}' +
    'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090d12;color:#f5f7fa}' +
    'main{width:min(92%,720px);box-sizing:border-box;padding:32px;border:1px solid #27313d;border-radius:20px;background:#111820;box-shadow:0 20px 60px rgba(0,0,0,.35)}' +
    'h1{margin:0 0 8px;font-size:32px}.subtitle{margin:0 0 28px;color:#aeb8c4}' +
    '.hero{padding:22px;border-radius:16px;background:#0b1118;border:1px solid #27313d;margin-bottom:20px}' +
    '.live{font-size:24px;font-weight:700;margin-bottom:8px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}' +
    '.card{padding:16px;border-radius:14px;background:#0b1118;border:1px solid #27313d}.label{color:#8e9aa8;font-size:12px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:7px}' +
    '.value{font-size:17px;font-weight:700}footer{margin-top:24px;color:#7f8a96;font-size:13px;text-align:center}' +
    '</style></head><body><main>' +
    '<h1>📻 Tribulation Radio</h1>' +
    '<p><a href="/?dashboard=1" style="color:#8fc2ff">⚙️ Open Station Dashboard</a></p>' +
    '<p class="subtitle">Broadcasting 24/7 • Station Status</p>' +
    '<section class="hero"><div class="live">' + radioIcon + " " + radioState + '</div>' +
    '<div>' + (botOnline ? "Discord bot is online." : "Discord bot is starting.") + '</div></section>' +
    '<section class="grid">' +
    '<div class="card"><div class="label">Discord Bot</div><div class="value">' + (botOnline ? "🟢 Online" : "🟡 Starting") + '</div></div>' +
    '<div class="card"><div class="label">Radio</div><div class="value">' + radioState + '</div></div>' +
    '<div class="card"><div class="label">Station Engine</div><div class="value">' + (stationStatus.running ? "🟢 Broadcasting" : "🔴 Waiting") + '</div></div>' +
    '<div class="card"><div class="label">Now Playing</div><div class="value">' + (stationStatus.currentTrack ? stationStatus.currentTrack.title : "Waiting for audio") + '</div></div>' +
    '<div class="card"><div class="label">Voice</div><div class="value">' + voiceState + '</div></div>' +
    '<div class="card"><div class="label">Stream</div><div class="value">' + streamState + '</div></div>' +
    '<div class="card"><div class="label">Volume</div><div class="value">' + status.volume + '%</div></div>' +
    '<div class="card"><div class="label">Uptime</div><div class="value">' + Math.floor(process.uptime() / 60) + ' min</div></div>' +
    '</section><footer>📻 Tribulation Radio • Broadcasting 24/7</footer>' +
    '</main></body></html>';
}

const webServer = http.createServer(async (request, response) => {
  const url = new URL(
    request.url || "/",
    "http://" + (request.headers.host || "localhost")
  );

  const dashboardRequested =
    url.pathname === "/dashboard" ||
    (url.pathname === "/" && url.searchParams.get("dashboard") === "1") ||
    (url.pathname === "/" && url.searchParams.get("dashboard") === "login") ||
    (url.pathname === "/" && url.searchParams.get("dashboard") === "save");

  if (dashboardRequested) {
    await handleDashboard(request, response, url);
    return;
  }

  if (request.method !== "GET") {
    response.writeHead(405, {
      "Content-Type": "text/plain; charset=utf-8",
      "Allow": "GET"
    });
    response.end("Method Not Allowed");
    return;
  }

  const healthRequested =
    url.pathname === "/health" ||
    url.pathname === "/healthz" ||
    (url.pathname === "/" && url.searchParams.get("health") === "1");

  if (
    url.pathname === "/stream" ||
    (url.pathname === "/" && url.searchParams.get("stream") === "1")
  ) {
    station.addListener(response);
    return;
  }

  if (healthRequested) {
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    response.end(JSON.stringify(getWebStatus(), null, 2));
    return;
  }

  if (url.pathname === "/" || url.pathname === "/status") {
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    });
    response.end(renderStatusPage());
    return;
  }

  response.writeHead(404, {
    "Content-Type": "text/plain; charset=utf-8"
  });
  response.end("Not Found");
});

webServer.on("error", error => {
  console.error("Web status server error:", error.message);
});

webServer.listen(webPort, webHost, () => {
  console.log("Tribulation Radio web status server listening on " + webHost + ":" + webPort);
});

// Discord gateway lifecycle diagnostics. discord.js handles transient reconnects itself.
client.on("shardReady", (id, unavailableGuilds) => {
  console.log("[Discord gateway] Shard " + id + " ready" +
    (unavailableGuilds?.size ? "; unavailable guilds: " + unavailableGuilds.size : ""));
});
client.on("shardReconnecting", id => {
  console.warn("[Discord gateway] Shard " + id + " reconnecting; keeping service alive.");
});
client.on("shardResume", (id, replayedEvents) => {
  console.log("[Discord gateway] Shard " + id + " resumed; replayed " + replayedEvents + " events.");
});
client.on("shardDisconnect", (event, id) => {
  console.warn("[Discord gateway] Shard " + id + " disconnected. Code=" +
    (event?.code ?? "unknown") + ", reason=" + (event?.reason || "none"));
});
client.on("error", error => {
  console.error("[Discord client error]", error?.stack || error);
});
client.on("warn", warning => {
  console.warn("[Discord client warning]", warning);
});
client.on("invalidated", () => {
  console.error("[Discord gateway] Session invalidated; discord.js will attempt recovery if possible.");
});

client.once("ready", async () => {
  // Register guild slash commands automatically on every successful bot startup.
  try {
    if (!config.clientId || !config.guildId) {
      console.warn("[Slash commands] CLIENT_ID or GUILD_ID is missing; commands cannot be registered.");
    } else {
      const commands = [
        require("./commands/radio").data.toJSON(),
        require("./commands/request").data.toJSON(),
        require("./commands/setup").data.toJSON(),
        require("./commands/help").data.toJSON()
      ];
      const rest = new REST({ version: "10" }).setToken(config.token);
      await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands });
      console.log("[Slash commands] Registered: " + commands.map(command => "/" + command.name).join(", "));
    }
  } catch (error) {
    console.error("[Slash commands] Registration failed:", error?.stack || error);
  }

  console.log("==============================================");
  console.log("TRIBULATION RADIO DISCORD BOT");
  console.log("Logged in as " + client.user.tag);
  console.log("==============================================");

  automation.channels.announcement = config.announcementChannelId
    ? await client.channels.fetch(config.announcementChannelId).catch(() => null)
    : null;

  client.user.setPresence({
    activities: [
      {
        name: "Tribulation Radio • 24/7",
        type: ActivityType.Listening
      }
    ],
    status: "online"
  });

  try {
    const libraryTracks = station.getStatus().tracks;

    // Do not start an empty local station engine. Without uploaded audio it
    // returns an endless empty HTTP stream, which makes Discord voice playback
    // idle/reconnect repeatedly. Use the public live stream as the fallback.
    if (libraryTracks > 0) {
      if (!station.getStatus().running) {
        await station.start();
        automation.start();
        console.log("Auto-started Tribulation Radio station engine with", libraryTracks, "tracks.");
      }
      config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
    } else {
      config.streamUrl = "https://streams.radiomast.io/ref-128k-mp3-stereo";
      console.log("No local music tracks found; using the public Radiomast stream.");
    }
    config.save();

    if (config.voiceChannelId) {
      await radio.start();
      console.log("Auto-started Discord voice broadcast.");

      const channel = config.statusChannelId
        ? await client.channels.fetch(config.statusChannelId).catch(() => null)
        : null;

      if (channel) {
        await channel
          .send({
            embeds: [liveEmbed()],
            components: [liveButtons()]
          })
          .catch(() => {});
      }

      automation.channels.announcement = config.announcementChannelId
        ? await client.channels.fetch(config.announcementChannelId).catch(() => null)
        : null;
    }
  } catch (error) {
    console.error("Auto-start failed:", error.message);
    await deploymentAnnouncements.announceFailure("Radio startup failed", error).catch(() => {});
    if (config.voiceChannelId && radio.running) {
      // A transient Discord voice IP-discovery/socket failure during Render
      // startup must not leave the station marked running but silent forever.
      // Reuse RadioPlayer\u2019s bounded exponential reconnect schedule.
      console.warn("[Radio startup recovery] Scheduling voice reconnect after auto-start failure.");
      radio.restartSoon();
    } else {
      console.log("Add your audio to music/, then use /radio start.");
    }
  }

  // Resume pending listener/DJ links after a restart. The currently playing
  // item is intentionally not persisted; only upcoming items are restored.
  const pendingQueueCount = urlMusicQueue.getQueue().count;
  if (pendingQueueCount && config.voiceChannelId) {
    radio.stop();
    station.stop();
    automation.stop();
    const resumedCount = await urlMusicQueue.resumePersistedQueue();
    console.log("[Radio queue] Resumed", resumedCount, "pending item(s) after startup.");
    if (!resumedCount) {
      // If every saved link is now invalid or unsupported, restore the normal
      // station instead of leaving the voice channel silent.
      if (station.getStatus().tracks > 0) {
        await station.start();
        automation.start();
        config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
      } else {
        config.streamUrl = "https://streams.radiomast.io/ref-128k-mp3-stereo";
      }
      config.save();
      await radio.start().catch(error => console.error("[Radio queue] Could not restore live station after queue validation:", error.message));
    }
  } else if (pendingQueueCount) {
    console.warn("[Radio queue] Saved items are waiting; configure RADIO_VOICE_CHANNEL_ID to resume playback.");
  }

  // When playlist URLs are configured, play them through the URL queue even if no local station files exist.
  if (Array.isArray(config.playlistUrls) && config.playlistUrls.length) {
    radio.stop();
    station.stop();
    automation.stop();
    for (const playlistUrl of config.playlistUrls) {
      try {
        await urlMusicQueue.enqueue(playlistUrl, client.user.id);
        console.log("Configured playlist URL queued:", playlistUrl);
      } catch (error) {
        console.error("Configured playlist URL could not be queued:", error.message);
      }
    }
  }

  await deploymentAnnouncements.announceStartup().catch(error =>
    console.error("[Deployment announcements] Startup report failed:", error.message)
  );
  await deploymentAnnouncements.announceReleaseIfNew().catch(error =>
    console.error("[Deployment announcements] Release announcement failed:", error.message)
  );
});

client.on("messageCreate", async message => {
  if (message.author.bot || !message.guild) return;
  const targetChannelId = config.chatChannelId || config.requestChannelId;
  if (!targetChannelId || message.channelId !== targetChannelId) return;

  const urls = message.content.match(/https?:\/\/[^\s<>]+/gi) || [];
  if (!urls.length) return;

  // Remember whether an operator had an active broadcast so a rejected
  // member link cannot leave the station silenced.
  const previousRadioRunning = radio.getStatus().running;
  const previousStationRunning = station.getStatus().running;
  const previousStreamUrl = config.streamUrl;

  radio.stop();
  station.stop();
  automation.stop();

  async function restorePreviousBroadcast() {
    const queue = urlMusicQueue.getQueue();
    if (queue.current || queue.upcoming.length || !previousRadioRunning) return;

    try {
      if (previousStationRunning && station.getStatus().tracks > 0) {
        await station.start();
        automation.start();
        config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
      } else {
        station.stop();
        automation.stop();
        config.streamUrl = previousStreamUrl ||
          "https://streams.radiomast.io/ref-128k-mp3-stereo";
      }
      config.save();
      await radio.start();
      console.log("[Radio recovery] Restored prior broadcast after rejected member link.");
    } catch (restoreError) {
      console.error("[Radio recovery] Failed to restore prior broadcast:", restoreError.message);
    }
  }

  for (const rawUrl of urls.slice(0, 3)) {
    const url = rawUrl.replace(/[),.!?]+$/, "");
    try {
      // Listener submissions are transient queue requests. They are never
      // copied into the trusted dashboard/startup playlist configuration.
      const result = await urlMusicQueue.enqueue(url, message.author.id);
      await message.channel.send({
        embeds: [{
          color: result.queued ? 0xF1C40F : 0x2ECC71,
          title: result.queued ? "🎶 TRIBULATION RADIO • LINK QUEUED" : "🎶 TRIBULATION RADIO • NOW PLAYING",
          description: (result.queued
            ? "Your submitted link has been added to the radio queue."
            : "Your submitted link is being played on the radio now.") +
            "\n\n[Open submitted audio link](" + url + ")",
          fields: [
            { name: "Requested by", value: "<@" + message.author.id + ">", inline: true },
            ...(result.queued
              ? [{ name: "Queue position", value: String(result.position), inline: true }]
              : [{ name: "Station", value: "Tribulation Radio • Live", inline: true }])
          ],
          footer: { text: "Tribulation Radio • Auto link announcements" },
          timestamp: new Date().toISOString()
        }],
        allowedMentions: { users: [message.author.id] }
      }).catch(async () => {
        await message.reply({
          content: result.queued
            ? "🎵 Link queued (position " + result.position + ")."
            : "▶️ Your link is starting now.",
          allowedMentions: { repliedUser: false }
        });
      });
    } catch (error) {
      await message.reply({
        content: "⚠️ I couldn't queue that link: " + error.message,
        allowedMentions: { repliedUser: false }
      }).catch(() => {});
      await restorePreviousBroadcast();
    }
  }
});

client.on("interactionCreate", async interaction => {
  const interactionStartedAt = Date.now();
  const interactionLabel = interaction.isChatInputCommand()
    ? "/" + interaction.commandName + (interaction.options?.getSubcommand(false) ? " " + interaction.options.getSubcommand(false) : "")
    : interaction.isButton() ? "button:" + interaction.customId : interaction.type;
  console.log("[Interaction received] " + interactionLabel + " • user=" + interaction.user?.id + " • guild=" + interaction.guildId + " • id=" + interaction.id);

  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "radio") {
        await require("./commands/radio").execute(
          interaction,
          radio,
          station,
          webPort,
          requestQueue,
          urlMusicQueue,
          playHistory
        );
      } else if (interaction.commandName === "request") {
        await require("./commands/request").execute(
          interaction,
          config,
          requestQueue
        );
      } else if (interaction.commandName === "setup-radio") {
        await require("./commands/setup").execute(
          interaction
        );
      } else if (interaction.commandName === "help") {
        await require("./commands/help").execute(interaction);
      } else {
        console.warn("[Interaction] No handler registered for " + interactionLabel);
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: "⚠️ This command is not supported by the current bot version. Please try again after the bot updates.", ephemeral: true });
        }
      }

      console.log("[Interaction completed] " + interactionLabel + " • elapsedMs=" + (Date.now() - interactionStartedAt) + " • acknowledged=" + (interaction.replied || interaction.deferred));
      return;
    }

    if (!interaction.isButton()) {
      return;
    }

    const requestActionMatch = interaction.customId.match(/^radio_request_(approve|reject):([a-z0-9]+)$/i);
    if (requestActionMatch) {
      const action = requestActionMatch[1].toLowerCase();
      const requestId = requestActionMatch[2];

      if (!canControlRadio(interaction, config)) {
        return interaction.reply({
          content: "🛡️ Only Radio Staff, Manage Server, or Administrators can approve or reject song requests.",
          ephemeral: true
        });
      }

      const request = requestQueue.find(requestId);
      if (!request || request.status !== "pending") {
        return interaction.reply({ content: "⚠️ This request was already handled or could not be found.", ephemeral: true });
      }

      // Acknowledge the button immediately while URL validation/queueing runs.
      await interaction.deferUpdate();

      if (action === "reject") {
        requestQueue.reject(requestId);
        await interaction.message.edit({
          content: "❌ **Request rejected by Radio Staff.** Request ID: " + requestId + " • **" + request.song.slice(0, 180) + "**",
          components: []
        });
        await sendSongRequestLog(interaction, "❌ SONG REQUEST REJECTED", "**Song:** " + request.song.slice(0, 180) + "\n**Requester:** <@" + request.userId + ">\n**Status:** Rejected by staff.", requestId);
        const requester = await client.users.fetch(request.userId).catch(() => null);
        await requester?.send("❌ Your Tribulation Radio song request was rejected by staff: **" + request.song.slice(0, 180) + "**").catch(() => {});
        return;
      }

      let parsedRequestUrl = null;
      try {
        parsedRequestUrl = new URL(request.song);
        if (!["http:", "https:"].includes(parsedRequestUrl.protocol)) parsedRequestUrl = null;
      } catch {}

      if (parsedRequestUrl) {
        try {
          const safeUrl = await validatePlaybackUrl(parsedRequestUrl.toString());
          radio.stop();
          station.stop();
          automation.stop();
          const result = await urlMusicQueue.enqueue(safeUrl, request.userId);
          requestQueue.approve(requestId);
          await interaction.message.edit({
            content: "✅ **Request approved by Radio Staff and added to playback.** " +
              (result.queued ? "Queue position: **" + result.position + "**." : "It is starting now.") +
              "\n🎵 " + request.song.slice(0, 180) + " • Request ID: " + requestId,
            components: []
          });
          await sendSongRequestLog(interaction, "✅ SONG REQUEST APPROVED • ADDED TO QUEUE", "**Song/link:** " + request.song.slice(0, 180) + "\n**Requester:** <@" + request.userId + ">\n**Playback:** " + (result.queued ? "Queued at position " + result.position + "." : "Starting now.") + "\n**Status:** Approved and queued for playback.", requestId);
          const requester = await client.users.fetch(request.userId).catch(() => null);
          await requester?.send("✅ Your Tribulation Radio request was approved and queued: **" + request.song.slice(0, 180) + "**").catch(() => {});
          return;
        } catch (error) {
          return interaction.followUp({ content: "⚠️ I couldn't queue this link safely: " + error.message + ". The request is still pending.", ephemeral: true });
        }
      }

      const musicDir = path.join(__dirname, "..", "music");
      const files = fs.existsSync(musicDir)
        ? fs.readdirSync(musicDir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(musicDir, entry.name))
        : [];
      const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      const wanted = normalize(request.song);
      const match = wanted ? files.find(file => {
        const name = normalize(path.basename(file, path.extname(file)));
        return name && (name.includes(wanted) || wanted.includes(name));
      }) : null;

      requestQueue.approve(requestId);
      let searchQueued = false;
      let searchedTitle = "";
      if (match) {
        station.queueFile(match, "request");
        // Switch from the external live stream to the local station engine
        // so the approved library track can actually be heard in Discord.
        radio.stop();
        if (!station.getStatus().running) {
          await station.start();
          automation.start();
        }
        config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
        config.save();
        await radio.start();
        await interaction.message.edit({
          content: "✅ **Request approved and added to the station queue/rotation.** 🎵 **" +
            path.basename(match, path.extname(match)) + "** • Requested by <@" + request.userId +
            "> • Request ID: " + requestId,
          components: []
        });
        await sendSongRequestLog(interaction, "✅ SONG REQUEST APPROVED • ADDED TO STATION QUEUE", "**Song:** " + path.basename(match, path.extname(match)) + "\n**Requester:** <@" + request.userId + ">\n**Playback:** Added to station rotation queue.\n**Status:** Approved and queued.", requestId);
      } else {
        try {
          const result = await urlMusicQueue.enqueueSearch(request.song, request.userId);
          searchQueued = true;
          searchedTitle = result.searchedTitle || request.song;
          await interaction.message.edit({
            content: "✅ **Request approved and added to playback queue.**\n🎵 **" + searchedTitle.slice(0, 180) + "** • Requested by <@" + request.userId + ">\n" + (result.queued ? "📥 Added to the queue." : "▶️ Starting playback now.") + "\nRequest ID: " + requestId,
            components: []
          });
          await sendSongRequestLog(interaction, "✅ SONG REQUEST APPROVED • SEARCHED & QUEUED", "**Song requested:** " + request.song.slice(0, 180) + "\n**Matched source:** " + searchedTitle.slice(0, 180) + "\n**Requester:** <@" + request.userId + ">\n**Playback:** " + (result.queued ? "Added to queue." : "Starting now.") + "\n**Status:** Approved and queued.", requestId);
        } catch (error) {
          console.error("Song title search/queue failed:", error.message);
          await interaction.message.edit({
            content: "✅ **Request approved by Radio Staff:** **" + request.song.slice(0, 180) + "**\n⚠️ **Could not find a playable source, so it was not queued.** Staff may submit a direct audio URL or playlist link.\nRequest ID: " + requestId,
            components: []
          });
          await sendSongRequestLog(interaction, "🟡 SONG REQUEST APPROVED • SOURCE UNAVAILABLE", "**Song:** " + request.song.slice(0, 180) + "\n**Requester:** <@" + request.userId + ">\n**Playback:** Title search did not resolve to a playable source.\n**Error:** " + error.message.slice(0, 300) + "\n**Status:** Approved, not queued.", requestId);
        }
      }

      const requester = await client.users.fetch(request.userId).catch(() => null);
      await requester?.send(match || searchQueued
        ? "✅ Your Tribulation Radio request was approved and queued for playback: **" + (searchedTitle || request.song).slice(0, 180) + "**"
        : "✅ Your Tribulation Radio request was approved, but no playable source was found yet: **" + request.song.slice(0, 180) + "**"
      ).catch(() => {});
      return;
    }

    console.log("[Radio panel button] Received: " + interaction.customId + " from " + interaction.user.tag);

    if (interaction.customId === "radio_status") {
      const status = radio.getStatus();

      return interaction.reply({
        embeds: [
          {
            title: "📻 Tribulation Radio Status",
            description: status.running
              ? "🟢 The radio is currently running."
              : "🔴 The radio is currently stopped.",
            fields: [
              {
                name: "📻 VOICE",
                value: status.connected
                  ? "🟢 Connected"
                  : "🔴 Disconnected",
                inline: true
              },
              {
                name: "🎵 STREAM",
                value: status.streamConfigured
                  ? "🟢 Configured"
                  : "🟡 Waiting for stream",
                inline: true
              },
              {
                name: "🔊 VOLUME",
                value: status.volume + "%",
                inline: true
              }
            ],
            footer: {
              text:
                "📻 Tribulation Radio • 24/7"
            },
            timestamp: new Date().toISOString()
          }
        ],
        flags: 64
      });
    }

    if (interaction.customId === "radio_listen") {
      const memberVoiceChannelId = interaction.member?.voice?.channelId || null;
      const configuredVoiceChannelId = String(config.voiceChannelId || "").trim();
      const radioStatus = radio.getStatus();

      let listenMessage;
      if (!configuredVoiceChannelId) {
        listenMessage = "🔴 The radio voice channel has not been configured yet. Please contact Radio Staff.";
      } else if (memberVoiceChannelId === configuredVoiceChannelId) {
        listenMessage = radioStatus.running && radioStatus.connected
          ? "✅ You're already in the **Tribulation Radio** voice channel! The station is live—keep listening. 📻🎶"
          : "✅ You're in the **Tribulation Radio** voice channel, but the station is not currently connected. Please contact Radio Staff.";
      } else if (memberVoiceChannelId) {
        listenMessage = "🔊 You're in a different voice channel. Please join <#" + configuredVoiceChannelId + "> to listen to **Tribulation Radio**.";
      } else {
        listenMessage = "🔊 To listen, join <#" + configuredVoiceChannelId + "> voice channel. If the station is offline, please contact Radio Staff.";
      }

      return interaction.reply({
        content: listenMessage,
        flags: 64
      });
    }

    if (interaction.customId === "radio_request") {
      return interaction.reply({
        content:
          "🎶 To request a song, use **/request** and enter the song title and artist.",
        flags: 64
      });
    }
  } catch (error) {
    console.error(
      "[Interaction error] " + interactionLabel + " • elapsedMs=" + (Date.now() - interactionStartedAt) + " • acknowledged=" + (interaction.replied || interaction.deferred),
      error?.stack || error
    );

    const response = {
      content:
        "❌ Something went wrong while processing that command.",
      ephemeral: true
    };

    if (
      interaction.replied ||
      interaction.deferred
    ) {
      await interaction
        .followUp(response)
        .catch(() => {});
    } else {
      await interaction
        .reply(response)
        .catch(() => {});
    }
  }
});

process.on(
  "unhandledRejection",
  error => {
    console.error(
      "Unhandled rejection:",
      error
    );
    deploymentAnnouncements.announceFailure("Unhandled promise rejection", error).catch(() => {});
  }
);

process.on(
  "uncaughtException",
  error => {
    console.error(
      "Uncaught exception:",
      error
    );

    // Node.js cannot safely continue after an uncaught exception. Give the
    // Discord alert a short window to send, then let the host restart the bot.
    const shutdownTimer = setTimeout(() => process.exit(1), 5000);
    Promise.resolve(deploymentAnnouncements.announceFailure("Uncaught exception", error))
      .catch(alertError => {
        console.error("[Deployment announcements] Could not send uncaught-exception alert:", alertError.message);
      })
      .finally(() => {
        clearTimeout(shutdownTimer);
        process.exit(1);
      });
  }
);

client.login(config.token).then(() => {
  console.log("[Discord gateway] Login handshake started; waiting for READY event.");
}).catch(error => {
  console.error("[Discord gateway] Login failed:", error?.stack || error);
  // Invalid credentials/configuration are not recoverable by gateway reconnect logic.
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 1000).unref?.();
});
