const dns = require("node:dns/promises");
const net = require("node:net");

// Keep member-submitted playback on explicitly supported public media hosts.
// Add a provider only after confirming it is intended to be reachable by the bot.
const ALLOWED_HOSTS = [
  "youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
  "radiomast.io",
  "soundcloud.com",
  "mixcloud.com",
  "twitch.tv",
  "vimeo.com",
  // Apple Music/iTunes public 30-second preview audio used as a fallback source.
  "itunes.apple.com"
];

function hostAllowed(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return ALLOWED_HOSTS.some(domain => host === domain || host.endsWith("." + domain));
}

function isPublicIPv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0));
}

function isPublicIPv6(address) {
  const value = address.toLowerCase().split("%")[0];
  if (value === "::" || value === "::1") return false;
  if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("ff")) return false;
  if (value.startsWith("fe8") || value.startsWith("fe9") ||
      value.startsWith("fea") || value.startsWith("feb") || value.startsWith("fec")) return false;
  if (value.startsWith("::ffff:")) {
    const mapped = value.slice(7);
    if (net.isIPv4(mapped)) return isPublicIPv4(mapped);
    const hex = mapped.split(":");
    if (hex.length === 2) {
      const first = parseInt(hex[0], 16);
      const second = parseInt(hex[1], 16);
      const ipv4 = [
        (first >> 8) & 255, first & 255,
        (second >> 8) & 255, second & 255
      ].join(".");
      return isPublicIPv4(ipv4);
    }
    return false;
  }

  // Only global-unicast IPv6 (2000::/3) is accepted; exclude documentation space.
  if (!(value.startsWith("2") || value.startsWith("3"))) return false;
  if (value.startsWith("2001:db8")) return false;
  return true;
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isPublicIPv4(address);
  if (family === 6) return isPublicIPv6(address);
  return false;
}

async function validatePlaybackUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("That link is not a valid URL.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Playback links must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Links containing embedded credentials are not allowed.");
  }
  if (!hostAllowed(parsed.hostname)) {
    throw new Error("That media provider is not approved for listener links. Use YouTube, Radiomast, SoundCloud, Mixcloud, Twitch, or Vimeo.");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (net.isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw new Error("Private or local network addresses are not allowed.");
    throw new Error("Direct IP media URLs are not approved. Use the provider's hostname.");
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("The media host could not be resolved.");
  }
  if (!records.length || records.some(record => !isPublicAddress(record.address))) {
    throw new Error("The media host resolves to a private or non-public network address.");
  }

  return parsed.toString();
}

module.exports = { validatePlaybackUrl };
