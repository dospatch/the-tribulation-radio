const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static");

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"]);

class StationEngine {
  constructor({ musicDir, stationIdDir, announcementDir, volume = 80 }) {
    this.musicDir = musicDir;
    this.stationIdDir = stationIdDir;
    this.announcementDir = announcementDir;
    this.volume = Math.min(100, Math.max(0, Number(volume) || 0));
    this.running = false;
    this.everStarted = false;
    this.ffmpeg = null;
    this.currentTrack = null;
    this.startedAt = null;
    this.trackStartedAt = null;
    this.listeners = new Set();
    this.musicPlaylist = [];
    this.index = 0;
    this.mode = "shuffle";
    this.priorityQueue = [];
    this.nextTimer = null;
    this.libraryRefreshTimer = null;
    this.watchers = [];
    this.onTrackStart = null;
    this.onLibraryChange = null;
    this.onTrackEnd = null;
    this.ensureDirectories();
    this.watchAudioDirectories();
  }

  ensureDirectories() {
    for (const dir of [this.musicDir, this.stationIdDir, this.announcementDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  watchAudioDirectories() {
    for (const dir of [this.musicDir, this.stationIdDir, this.announcementDir]) {
      try {
        this.watchers.push(fs.watch(dir, { persistent: true }, () => this.scheduleLibraryRefresh()));
      } catch (error) {
        console.error("Station directory watch error:", error.message);
      }
    }
  }

  closeWatchers() {
    for (const watcher of this.watchers) {
      try { watcher.close(); } catch {}
    }
    this.watchers = [];
    if (this.libraryRefreshTimer) clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = null;
    this.clearNextTimer();
  }

  scanDirectory(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.join(dir, entry.name))
      .filter(file => AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase()));
  }

  refreshPlaylist() {
    this.musicPlaylist = this.scanDirectory(this.musicDir).map(file => ({ file, type: "music" }));
    return this.musicPlaylist;
  }

  scheduleLibraryRefresh() {
    if (this.libraryRefreshTimer) clearTimeout(this.libraryRefreshTimer);
    this.libraryRefreshTimer = setTimeout(() => {
      this.libraryRefreshTimer = null;
      const previousMusicCount = this.musicPlaylist.length;
      this.refreshPlaylist();
      const status = this.getStatus();
      console.log("Station library changed:", status.tracks + " music, " +
        status.stationIds + " station IDs, " + status.announcements + " announcements");
      if (typeof this.onLibraryChange === "function") {
        Promise.resolve(this.onLibraryChange({
          previousMusicCount, musicCount: status.tracks,
          stationIds: status.stationIds, announcements: status.announcements,
          running: status.running
        })).catch(error => console.error("Station library-change hook error:", error.message));
      }
      if (this.running && !this.ffmpeg && !this.nextTimer) this.scheduleNext(100);
    }, 750);
  }

  getTrackName(file) {
    return path.basename(file, path.extname(file));
  }

  chooseNext() {
    if (this.priorityQueue.length) return this.priorityQueue.shift();
    if (!this.musicPlaylist.length) return null;
    if (this.mode === "sequential") {
      const item = this.musicPlaylist[this.index % this.musicPlaylist.length];
      this.index = (this.index + 1) % this.musicPlaylist.length;
      return item;
    }
    const next = Math.floor(Math.random() * this.musicPlaylist.length);
    this.index = next;
    return this.musicPlaylist[next];
  }

  async start() {
    if (this.running) return this.getStatus();
    this.refreshPlaylist();
    this.running = true;
    this.everStarted = true;
    this.startedAt = new Date();
    this.playNext();
    return this.getStatus();
  }

  clearNextTimer() {
    if (this.nextTimer) clearTimeout(this.nextTimer);
    this.nextTimer = null;
  }

  stop() {
    this.running = false;
    this.clearNextTimer();
    this.currentTrack = null;
    this.trackStartedAt = null;
    const child = this.ffmpeg;
    this.ffmpeg = null;
    if (child) {
      child.removeAllListeners("close");
      child.kill("SIGKILL");
    }
    for (const response of this.listeners) {
      try { response.end(); } catch {}
    }
    this.listeners.clear();
  }

  async restart() {
    this.stop();
    return this.start();
  }

  playNext() {
    if (!this.running || this.ffmpeg) return;
    this.clearNextTimer();
    this.refreshPlaylist();
    const item = this.chooseNext();
    if (!item) {
      this.currentTrack = null;
      this.trackStartedAt = null;
      this.scheduleNext(5000);
      return;
    }
    if (!fs.existsSync(item.file)) {
      this.scheduleNext(250);
      return;
    }

    this.currentTrack = {
      title: this.getTrackName(item.file),
      type: item.type,
      file: item.file
    };
    this.trackStartedAt = new Date();
    if (typeof this.onTrackStart === "function") {
      Promise.resolve(this.onTrackStart(this.currentTrack))
        .catch(error => console.error("Station track-start hook error:", error.message));
    }

    const args = [
      "-hide_banner", "-loglevel", "error", "-re", "-i", item.file,
      "-vn", "-af", `volume=${this.volume / 100}`,
      "-ac", "2", "-ar", "48000", "-b:a", "128k", "-f", "mp3", "pipe:1"
    ];
    console.log("Tribulation Radio playing:", this.currentTrack.title);
    let child;
    try {
      child = spawn(ffmpegPath, args, {
        windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (error) {
      console.error("Station FFmpeg spawn error:", error.message);
      this.scheduleNext();
      return;
    }
    this.ffmpeg = child;
    child.stdout.on("data", chunk => {
      for (const response of this.listeners) {
        try { response.write(chunk); }
        catch { this.listeners.delete(response); }
      }
    });
    child.stderr.on("data", data => {
      const message = data.toString().trim();
      if (message) console.error("Station FFmpeg:", message);
    });
    child.on("error", error => {
      console.error("Station FFmpeg error:", error.message);
      if (this.ffmpeg !== child) return;
      this.ffmpeg = null;
      const failedTrack = this.currentTrack;
      this.currentTrack = null;
      this.trackStartedAt = null;
      if (this.onTrackEnd && failedTrack) {
        Promise.resolve(this.onTrackEnd(failedTrack))
          .catch(hookError => console.error("Station track-end hook error:", hookError.message));
      }
      if (this.running) this.scheduleNext();
    });
    child.on("close", code => {
      if (this.ffmpeg !== child) return;
      this.ffmpeg = null;
      const finishedTrack = this.currentTrack;
      this.currentTrack = null;
      this.trackStartedAt = null;
      if (this.onTrackEnd && finishedTrack) {
        Promise.resolve(this.onTrackEnd(finishedTrack))
          .catch(error => console.error("Station track-end hook error:", error.message));
      }
      if (this.running) {
        console.log("Station track finished with code:", code);
        this.scheduleNext();
      }
    });
  }

  scheduleNext(delay = 750) {
    if (!this.running || this.nextTimer) return;
    this.nextTimer = setTimeout(() => {
      this.nextTimer = null;
      this.playNext();
    }, delay);
  }

  addListener(response) {
    response.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Pragma": "no-cache",
      "Connection": "keep-alive",
      "Transfer-Encoding": "chunked",
      "Access-Control-Allow-Origin": "*"
    });
    this.listeners.add(response);
    const remove = () => this.listeners.delete(response);
    response.on("close", remove);
    response.on("error", remove);
    if (!this.running) {
      try { response.end(); } catch {}
      this.listeners.delete(response);
    }
  }

  hasStationIds() { return this.scanDirectory(this.stationIdDir).length > 0; }
  hasAnnouncements() { return this.scanDirectory(this.announcementDir).length > 0; }

  queueStationId() {
    const files = this.scanDirectory(this.stationIdDir);
    if (!files.length) return false;
    const file = files[Math.floor(Math.random() * files.length)];
    this.priorityQueue.push({ file, type: "station-id" });
    return true;
  }

  queueAnnouncement() {
    const files = this.scanDirectory(this.announcementDir);
    if (!files.length) return false;
    const file = files[Math.floor(Math.random() * files.length)];
    this.priorityQueue.push({ file, type: "announcement" });
    return true;
  }

  queueFile(file, type = "request") {
    if (!file || !fs.existsSync(file)) return false;
    this.priorityQueue.push({ file, type });
    return true;
  }

  setVolume(value) {
    this.volume = Math.min(100, Math.max(0, Number(value) || 0));
    if (this.running) return this.restart();
  }

  getStatus() {
    return {
      running: this.running,
      currentTrack: this.currentTrack ? {
        title: this.currentTrack.title,
        type: this.currentTrack.type,
        startedAt: this.trackStartedAt?.toISOString() || null
      } : null,
      tracks: this.musicPlaylist.length,
      stationIds: this.scanDirectory(this.stationIdDir).length,
      announcements: this.scanDirectory(this.announcementDir).length,
      queuedPriority: this.priorityQueue.length,
      listeners: this.listeners.size,
      volume: this.volume,
      mode: this.mode,
      startedAt: this.startedAt?.toISOString() || null
    };
  }
}

module.exports = StationEngine;
