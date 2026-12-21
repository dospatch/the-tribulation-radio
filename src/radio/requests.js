const fs = require("node:fs");
const path = require("node:path");

class RequestQueue {
  constructor(file) {
    this.file = file;
    this.requests = [];
    this.load();
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.requests = Array.isArray(saved)
        ? saved.filter(request => request && typeof request.id === "string" && typeof request.userId === "string" && typeof request.song === "string")
        : [];
    } catch {
      this.requests = [];
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // Keep the request history bounded and replace the file atomically so an
    // interrupted write cannot leave the request queue half-written.
    this.requests = this.requests.slice(-1000);
    const temporaryFile = this.file + ".tmp";
    fs.writeFileSync(temporaryFile, JSON.stringify(this.requests, null, 2));
    fs.renameSync(temporaryFile, this.file);
  }

  checkEligibility(userId, song, cooldownMs = 60000) {
    const now = Date.now();
    const normalizedSong = String(song || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const duplicate = this.requests.find(request =>
      request.userId === userId &&
      request.status === "pending" &&
      String(request.song || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === normalizedSong
    );
    if (duplicate) return { allowed: false, reason: "duplicate", requestId: duplicate.id };

    const latest = this.requests
      .filter(request => request.userId === userId)
      .map(request => Date.parse(request.createdAt))
      .filter(Number.isFinite)
      .reduce((max, timestamp) => Math.max(max, timestamp), 0);
    const remainingMs = Math.max(0, latest + cooldownMs - now);
    if (remainingMs > 0) return { allowed: false, reason: "cooldown", remainingSeconds: Math.ceil(remainingMs / 1000) };
    return { allowed: true };
  }

  add({ userId, username, song }) {
    const request = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      userId,
      username,
      song,
      status: "pending",
      createdAt: new Date().toISOString(),
      approvedAt: null,
      playedAt: null
    };
    this.requests.push(request);
    this.save();
    return request;
  }

  approve(id) {
    const request = this.find(id);
    if (!request) return null;
    request.status = "approved";
    request.approvedAt = new Date().toISOString();
    this.save();
    return request;
  }

  reject(id) {
    const request = this.find(id);
    if (!request) return null;
    request.status = "rejected";
    this.save();
    return request;
  }

  markPlayed(id) {
    const request = this.find(id);
    if (!request) return null;
    request.status = "played";
    request.playedAt = new Date().toISOString();
    this.save();
    return request;
  }

  find(id) {
    return this.requests.find(r => r.id === id);
  }

  findApprovedBySong(song) {
    const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const wanted = normalize(song);
    return this.requests.find(r =>
      r.status === "approved" &&
      normalize(r.song) &&
      (normalize(r.song) === wanted ||
       normalize(r.song).includes(wanted) ||
       wanted.includes(normalize(r.song)))
    );
  }

  pending() {
    return this.requests.filter(r => r.status === "pending");
  }

  approved() {
    return this.requests.filter(r => r.status === "approved");
  }

  all(limit = 10) {
    return this.requests.slice(-limit).reverse();
  }
}

module.exports = RequestQueue;
