const fs = require("node:fs");
const path = require("node:path");

class PlayHistory {
  constructor(file, limit = 50) {
    this.file = file;
    this.limit = limit;
    this.entries = [];
    this.load();
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.entries = Array.isArray(saved)
        ? saved.filter(entry => entry && typeof entry.title === "string" && typeof entry.playedAt === "string")
            .slice(0, this.limit)
        : [];
    } catch {
      this.entries = [];
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporaryFile = this.file + ".tmp";
    fs.writeFileSync(temporaryFile, JSON.stringify(this.entries.slice(0, this.limit), null, 2));
    fs.renameSync(temporaryFile, this.file);
  }

  add({ title, source, requesterId = null }) {
    const cleanTitle = String(title || "").trim().slice(0, 240);
    if (!cleanTitle) return null;
    const entry = {
      title: cleanTitle,
      source: String(source || "Radio").slice(0, 80),
      requesterId: requesterId ? String(requesterId) : null,
      playedAt: new Date().toISOString()
    };
    const latest = this.entries[0];
    if (latest && latest.title === entry.title && latest.source === entry.source && Date.now() - Date.parse(latest.playedAt) < 30000) {
      return latest;
    }
    this.entries.unshift(entry);
    this.entries = this.entries.slice(0, this.limit);
    this.save();
    return entry;
  }

  recent(limit = 10) {
    return this.entries.slice(0, Math.min(this.limit, Math.max(1, limit)));
  }
}

module.exports = PlayHistory;
