const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ffmpegPath = require("ffmpeg-static");
const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, NoSubscriberBehavior, StreamType, VoiceConnectionStatus, entersState } = require("@discordjs/voice");
const ytdlp = require("youtube-dl-exec");

class UrlMusicQueue {
  constructor(client, config) {
    this.client = client;
    this.config = config;
    this.queueFile = path.join(__dirname, "..", "..", "data", "playback-queue.json");
    this.items = this.loadPersistedQueue();
    this.current = null;
    this.connection = null;
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
    this.process = null;
    this.busy = false;

    this.stopped = false;
    this.onEmpty = null;
    this.onTrackStart = null;
    this.player.on(AudioPlayerStatus.Idle, () => {
      console.warn("[Radio player] Idle; advancing queue. Current item:", this.current?.url || "none");
      this.cleanupProcess();
      if (this.items.length) {
        this.playNext();
      } else if (!this.stopped && typeof this.onEmpty === "function") {
        Promise.resolve(this.onEmpty()).catch(error => console.error("[Radio queue] Empty-queue recovery failed:", error.message));
      }
    });
    this.player.on("error", error => {
      console.error("URL music playback error:", error.message, error.resource?.playStream?.readableLength);
      this.cleanupProcess();
      if (this.items.length) {
        Promise.resolve().then(() => this.playNext()).catch(nextError =>
          console.error("[Radio queue] Could not advance after playback error:", nextError.message)
        );
      } else if (!this.stopped && typeof this.onEmpty === "function") {
        Promise.resolve().then(() => this.onEmpty()).catch(recoveryError =>
          console.error("[Radio queue] Could not restore the station after playback error:", recoveryError.message)
        );
      }
    });
  }

  loadPersistedQueue() {
    try {
      if (!fs.existsSync(this.queueFile)) return [];
      const saved = JSON.parse(fs.readFileSync(this.queueFile, "utf8"));
      if (!Array.isArray(saved.items)) return [];
      const restored = saved.items
        .filter(item => item && typeof item.url === "string" && typeof item.requester === "string")
        .slice(0, 250)
        .map(item => ({ url: item.url, requester: item.requester, title: String(item.title || item.url).slice(0, 300) }));
      if (restored.length) console.log("[Radio queue] Restored", restored.length, "pending item(s) from disk.");
      return restored;
    } catch (error) {
      console.warn("[Radio queue] Could not read saved queue; leaving the file untouched:", error.message);
      return [];
    }
  }

  persistQueue() {
    try {
      fs.mkdirSync(path.dirname(this.queueFile), { recursive: true });
      const temporaryFile = this.queueFile + ".tmp";
      fs.writeFileSync(temporaryFile, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), items: this.items }, null, 2));
      fs.renameSync(temporaryFile, this.queueFile);
    } catch (error) {
      console.error("[Radio queue] Could not persist pending queue:", error.message);
    }
  }

  async resumePersistedQueue() {
    if (!this.items.length || this.current || this.busy || this.stopped) return 0;
    const { validatePlaybackUrl } = require("./url-safety");
    const restored = this.items.slice(0, 250);
    const validItems = [];
    for (const item of restored) {
      try {
        validItems.push({ ...item, url: await validatePlaybackUrl(item.url) });
      } catch (error) {
        console.warn("[Radio queue] Discarding saved item that failed URL safety validation:", error.message);
      }
    }
    this.items = validItems;
    this.persistQueue();
    const resumedCount = this.items.length;
    if (resumedCount) await this.playNext();
    return resumedCount;
  }

  async resolvePlaylist(url) {
    return new Promise((resolve, reject) => {
      const child = ytdlp.exec(url, {
        dumpSingleJson: true,
        flatPlaylist: true,
        skipDownload: true,
        quiet: true,
        noWarnings: true
      });
      let output = "";
      let errors = "";
      child.stdout?.on("data", chunk => { output += chunk.toString(); });
      child.stderr?.on("data", chunk => { errors += chunk.toString(); });
      child.on("error", reject);
      child.on("close", code => {
        if (code !== 0) return reject(new Error(errors.trim() || "Could not read playlist."));
        try {
          const info = JSON.parse(output);
          const entries = Array.isArray(info.entries) ? info.entries : [info];
          const extractor = String(info.extractor_key || info.extractor || "").toLowerCase();
          const tracks = entries.filter(entry => entry && (entry.id || entry.url || entry.webpage_url || entry.original_url)).map(entry => {
            const entryExtractor = String(entry.extractor_key || entry.extractor || extractor).toLowerCase();
            let videoUrl = entry.webpage_url || entry.original_url || entry.url;
            const isYouTube = entryExtractor.includes("youtube");
            if (isYouTube && entry.id && (!videoUrl || !(videoUrl.toLowerCase().startsWith("http://") || videoUrl.toLowerCase().startsWith("https://")))) {
              videoUrl = "https://www.youtube.com/watch?v=" + encodeURIComponent(entry.id);
            } else if (videoUrl && !(videoUrl.toLowerCase().startsWith("http://") || videoUrl.toLowerCase().startsWith("https://")) && entry.id && isYouTube) {
              videoUrl = "https://www.youtube.com/watch?v=" + encodeURIComponent(entry.id);
            }
            return { url: videoUrl, title: entry.title || entry.id || videoUrl };
          }).filter(entry => entry.url && (entry.url.toLowerCase().startsWith("http://") || entry.url.toLowerCase().startsWith("https://")));
          resolve(tracks);
        } catch (error) {
          reject(new Error("Playlist metadata could not be read: " + error.message));
        }
      });
    });
  }

  async resolveSongSearch(song) {
    const query = String(song || "").trim();
    if (!query) throw new Error("Please provide a song title and artist.");

    // YouTube search may be blocked by automated sign-in checks on hosted servers.
    // Try SoundCloud's public search as a second source without requiring account cookies.
    const searchPrefixes = ["scsearch1:", "ytsearch1:"];
    const errors = [];

    for (const prefix of searchPrefixes) {
      const result = await new Promise((resolve, reject) => {
        const child = ytdlp.exec(prefix + query, {
          dumpSingleJson: true, skipDownload: true, quiet: true, noWarnings: true,
          forceIpv4: true, socketTimeout: 30, retries: 2, jsRuntimes: "node"
        });
        let output = "";
        let stderr = "";
        child.stdout?.on("data", chunk => { output += chunk.toString(); });
        child.stderr?.on("data", chunk => { stderr += chunk.toString(); });
        child.on("error", reject);
        child.on("close", code => {
          if (code !== 0) return reject(new Error(stderr.trim() || "Search source did not return a playable result."));
          try {
            const info = JSON.parse(output);
            const entry = (Array.isArray(info.entries) ? info.entries : [info]).find(item =>
              item && (item.webpage_url || item.original_url || item.url || item.id)
            );
            if (!entry) return reject(new Error("No playable result was found."));
            let url = entry.webpage_url || entry.original_url || entry.url;
            const extractor = String(entry.extractor_key || entry.extractor || info.extractor_key || "").toLowerCase();
            if (extractor.includes("youtube") && entry.id &&
                (!url || (!url.toLowerCase().startsWith("http://") && !url.toLowerCase().startsWith("https://")))) {
              url = "https://www.youtube.com/watch?v=" + encodeURIComponent(entry.id);
            }
            if (!url || (!url.toLowerCase().startsWith("http://") && !url.toLowerCase().startsWith("https://"))) {
              return reject(new Error("Search result did not provide a supported URL."));
            }
            resolve({ url, title: entry.title || query, source: prefix.slice(0, -1) });
          } catch (error) {
            reject(new Error("Search result could not be parsed: " + error.message));
          }
        });
      }).catch(error => {
        errors.push(prefix.replace(/1:$/, "") + ": " + error.message);
        return null;
      });

      if (result) {
        console.log("[Radio song search] Resolved", query, "via", result.source, ":", result.title);
        return result;
      }
    }

    // Last-resort title matching via Apple's public iTunes Search API.
    // This returns legal 30-second preview clips (not full tracks), which are
    // playable even when SoundCloud DRM or YouTube bot checks block yt-dlp.
    try {
      const response = await fetch("https://itunes.apple.com/search?term=" + encodeURIComponent(query) + "&media=music&entity=song&limit=10");
      if (!response.ok) throw new Error("iTunes Search returned HTTP " + response.status);
      const data = await response.json();
      const tracks = Array.isArray(data.results) ? data.results.filter(track => track && track.previewUrl && track.trackName && track.artistName) : [];
      const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const wanted = normalize(query);
      const ranked = tracks.map(track => {
        const titleArtist = normalize(track.trackName + " " + track.artistName);
        const title = normalize(track.trackName);
        const artist = normalize(track.artistName);
        const titleMatches = Boolean(title && (wanted.includes(title) || title.includes(wanted)));
        const score = (titleMatches ? 3 : 0) + (wanted.includes(artist) ? 2 : 0);
        return { track, score, titleMatches, titleArtist };
      }).sort((a, b) => b.score - a.score);
      // Do not pick an unrelated result merely because the iTunes API returned tracks.
      // A matching artist alone is not enough; the requested song title must match.
      const best = ranked.find(candidate => candidate.titleMatches)?.track;
      if (best) {
        const result = {
          url: best.previewUrl,
          title: best.trackName + " — " + best.artistName + " (30-second preview)",
          source: "iTunes preview"
        };
        console.log("[Radio song search] Resolved", query, "via iTunes preview:", result.title);
        return result;
      }
      errors.push("iTunes Search: no confident title/artist match or preview clip found.");
    } catch (error) {
      errors.push("iTunes Search: " + error.message);
    }

    throw new Error("No playable source found. " + errors.join(" | ").slice(0, 700));
  }
  async enqueueSearch(song, requester) {
    const result = await this.resolveSongSearch(song);
    const queued = await this.enqueue(result.url, requester);
    queued.item.title = result.title || queued.item.title;
    this.persistQueue();
    return { ...queued, item: queued.item, searchedTitle: result.title };
  }

  async enqueue(url, requester) {
    const { validatePlaybackUrl } = require("./url-safety");
    const safeUrl = await validatePlaybackUrl(url);

    let tracks = [{ url: safeUrl, title: new URL(safeUrl).hostname + new URL(safeUrl).pathname }];
    const parsed = new URL(safeUrl);
    if ((parsed.hostname === "youtube.com" || parsed.hostname.endsWith(".youtube.com") ||
         parsed.hostname === "youtu.be") && parsed.searchParams.has("list")) {
      tracks = await this.resolvePlaylist(safeUrl);
      if (!tracks.length) throw new Error("That playlist is empty or its tracks are unavailable.");
      tracks = tracks.slice(0, 100);

      // Validate every resolved playlist entry before adding any of them.
      tracks = await Promise.all(tracks.map(async track => ({
        ...track,
        url: await validatePlaybackUrl(track.url)
      })));
    }

    this.stopped = false;
    // Capture the queue state before playNext() claims the first item. It assigns
    // current synchronously, so checking current afterward falsely labels a new
    // request as "queued" (often at position 0) instead of "starting now".
    const alreadyPlaying = Boolean(this.current || this.busy);
    const priorQueuedCount = this.items.length;
    const added = tracks.map(track => ({ url: track.url, requester, title: track.title }));
    this.items.push(...added);
    this.persistQueue();
    if (!this.current && !this.busy) this.playNext().catch(error => console.error("URL queue start error:", error.message));

    const addedNames = added.slice(0, 5).map((item, index) =>
      (added.length > 1 ? (index + 1) + ". " : "") + "**" + String(item.title || item.url).slice(0, 180) + "**"
    ).join("\n");
    const more = added.length > 5 ? "\n…and " + (added.length - 5) + " more playlist tracks." : "";
    const nowPlaying = this.current
      ? "**Now playing:** " + String(this.current.title || this.current.url).slice(0, 180)
      : "**Playback:** Starting the next queued item.";
    const upcoming = this.items.length
      ? "**Up next:** " + this.items.slice(0, 5).map(item => String(item.title || item.url).slice(0, 120)).join(" • ")
      : "**Up next:** Queue is clear.";
    await this.announce("📥 **ADDED TO TRIBULATION RADIO QUEUE**\n" + addedNames + more +
      "\n👤 Requested by <@" + requester + ">\n" + nowPlaying + "\n" + upcoming);
    return { item: added[0], itemsAdded: added.length, position: alreadyPlaying ? priorQueuedCount + 1 : 0, queued: alreadyPlaying };
  }

  async ensureConnection() {
    const id = this.config.voiceChannelId;
    if (!id) throw new Error("Radio voice channel is not configured. Use the dashboard to set it.");
    const channel = await this.client.channels.fetch(id);
    if (!channel || !channel.isVoiceBased()) throw new Error("Configured channel is not a voice channel.");

    // The live RadioPlayer and URL queue use separate voice connections. During
    // a handoff Discord can briefly keep the old connection's voice session
    // alive, causing the new connection to remain in Signalling. Retry once
    // after fully destroying the failed connection and allowing Discord a short
    // cooldown, rather than immediately skipping an otherwise playable request.
    const maxAttempts = 2;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const status = this.connection?.state?.status;
      const needsFreshConnection = !this.connection ||
        status === VoiceConnectionStatus.Destroyed ||
        status === VoiceConnectionStatus.Disconnected;

      if (needsFreshConnection) {
        if (this.connection) {
          try { this.connection.destroy(); } catch {}
        }
        this.connection = joinVoiceChannel({
          channelId: channel.id,
          guildId: channel.guild.id,
          adapterCreator: channel.guild.voiceAdapterCreator,
          selfDeaf: false,
          selfMute: false,
          group: this.client.user.id,
          debug: true
        });
        this.connection.on("debug", message => {
          console.log("[Radio voice debug]", message);
        });
        this.connection.on("error", error => {
          console.error("Radio voice connection error:", error.message);
        });
        this.connection.on("stateChange", (oldState, newState) => {
          console.log("[Radio voice connection state]", oldState.status, "->", newState.status);
        });
      }

      // Subscribe before waiting so the player is attached during negotiation.
      this.connection.subscribe(this.player);
      try {
        await entersState(this.connection, VoiceConnectionStatus.Ready, 20000);
        console.log("[Radio voice] URL queue connection Ready (attempt", attempt, "of", maxAttempts + ").");
        return;
      } catch (error) {
        lastError = error;
        const failedStatus = this.connection?.state?.status || "unknown";
        console.error("[Radio voice] Ready timeout on attempt", attempt, "of", maxAttempts, ":", failedStatus, error.message);
        try { this.connection?.destroy(); } catch {}
        this.connection = null;

        if (attempt < maxAttempts) {
          await new Promise(resolve => setTimeout(resolve, 2500));
        }
      }
    }

    throw new Error(
      "Discord voice connection did not become ready after " + maxAttempts +
      " attempts (" + (lastError?.message || "unknown error") +
      "). Verify the bot has Connect and Speak permissions and that the voice channel is available."
    );
  }

  async playNext() {
    if (this.busy || !this.items.length) {
      if (!this.items.length) this.current = null;
      return;
    }
    this.busy = true;
    this.current = this.items.shift();
    this.persistQueue();
    try {
      await this.ensureConnection();
      // Radio Mast preroll sample endpoints may return only the short preroll clip. Use the continuous live sample stream instead.
      let playbackUrl = this.current.url;
      try {
        const parsedStream = new URL(playbackUrl);
        if (parsedStream.hostname.toLowerCase() === "streams.radiomast.io" && parsedStream.pathname.endsWith("-preroll")) {
          parsedStream.pathname = parsedStream.pathname.replace(/-preroll$/, "");
          playbackUrl = parsedStream.toString();
          console.log("Converted Radio Mast preroll URL to continuous stream:", playbackUrl);
        }
      } catch {}
      const host = new URL(playbackUrl).hostname.toLowerCase();
      const isYoutube = host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be" || host.endsWith(".youtu.be");
      const isSoundCloud = host === "soundcloud.com" || host.endsWith(".soundcloud.com");
      const useYtDlp = isYoutube || isSoundCloud;
      // For direct stream URLs, let discord.js voice build its standard FFmpeg pipeline
      // (using the system FFmpeg), instead of spawning ffmpeg-static manually. The
      // bundled static binary was crashing with SIGSEGV before emitting any audio.
      const child = useYtDlp
        ? ytdlp.exec(playbackUrl, {
            format: "bestaudio/best", output: "-", quiet: true, noWarnings: true, forceIpv4: true,
            socketTimeout: 30, retries: 3, fragmentRetries: 3, noPlaylist: true,
            // Use yt-dlp's maintained default YouTube clients instead of pinning
            // the bot to Android, which can stop returning usable audio formats.
            // Node is already installed by this project's Node 22+ runtime and
            // supplies yt-dlp's JavaScript challenge-solving runtime.
            jsRuntimes: "node"
          })
        : null;
      this.process = child;
      const resource = createAudioResource(useYtDlp ? child.stdout : playbackUrl, {
        inputType: StreamType.Arbitrary
      });
      this.player.play(resource);
      console.log("Tribulation Radio URL playback:", playbackUrl);
      if (typeof this.onTrackStart === "function") {
        Promise.resolve(this.onTrackStart(this.current)).catch(error =>
          console.error("[Radio queue] Now Playing update failed:", error.message)
        );
      }
      if (child) {
        let outputBytes = 0;
        child.stdout?.on("data", chunk => { outputBytes += chunk.length; });
        child.stdout?.on("end", () => console.warn("[Radio yt-dlp] stdout ended; total bytes:", outputBytes));
        child.stderr?.on("data", chunk => console.error("[Radio yt-dlp stderr]", chunk.toString().trim()));
        child.on("error", error => console.error("[Radio yt-dlp process error]", error.message));
        child.on("close", (code, signal) => {
          console.warn("[Radio yt-dlp] process closed:", { code, signal, outputBytes, url: playbackUrl });
        });
      }
    } catch (error) {
      console.error("Unable to play submitted URL:", error.message);
      const failed = this.current;
      this.announce("⚠️ Skipping an unavailable/restricted item and continuing the queue.").catch(() => {});
      this.cleanupProcess();
      this.current = null;
      this.busy = false;
      // Do not recurse through a long run of broken playlist entries. Advance one
      // item per event-loop turn so a playlist of failures cannot exhaust the stack.
      if (this.items.length) {
        Promise.resolve().then(() => this.playNext()).catch(nextError =>
          console.error("[Radio queue] Could not advance after failed item:", nextError.message)
        );
      } else if (!this.stopped && typeof this.onEmpty === "function") {
        Promise.resolve().then(() => this.onEmpty()).catch(recoveryError =>
          console.error("[Radio queue] Empty-queue recovery failed after item:", recoveryError.message)
        );
      }
    }
    this.busy = false;
  }

  cleanupProcess() {
    if (this.process) {
      try { this.process.kill("SIGKILL"); } catch {}
      this.process = null;
    }
    this.current = null;
    this.busy = false;
  }

  async announce(message) {
    const id = this.config.statusChannelId || this.config.chatChannelId;
    if (!id) return;
    const channel = await this.client.channels.fetch(id).catch(() => null);
    if (channel?.isTextBased()) await channel.send({ content: message, allowedMentions: { parse: [] } }).catch(() => {});
  }

  getQueue() {
    return { current: this.current, upcoming: this.items.slice(0, 10), count: this.items.length };
  }

  skip() {
    if (this.current) this.player.stop(true);
  }

  pause() {
    return this.player.pause();
  }

  resume() {
    return this.player.unpause();
  }

  clear() {
    this.items = [];
    this.persistQueue();
  }

  stop() {
    this.stopped = true;
    this.items = [];
    this.persistQueue();
    this.player.stop(true);
    this.cleanupProcess();
    if (this.connection) {
      try { this.connection.destroy(); } catch {}
      this.connection = null;
    }
  }
}

module.exports = UrlMusicQueue;
