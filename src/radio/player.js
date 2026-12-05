const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  entersState
} = require("@discordjs/voice");
const { Readable, Transform } = require("node:stream");

class RadioPlayer {
  constructor(client, config) {
    this.client = client;
    this.config = config;
    this.connection = null;
    this.running = false;
    this.restarting = false;
    this.fetchController = null;
    this.reconnectDelay = 5000;
    this.maxReconnectDelay = 60000;

    this.player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Play }
    });

    this.player.on(AudioPlayerStatus.Idle, () => {
      console.log("[Radio player] Idle");
      if (this.running && !this.restarting) this.restartSoon();
    });

    this.player.on("error", error => {
      console.error("Radio player error:", error.message);
      if (this.running) this.restartSoon();
    });
  }

  async start() {
    if (!this.config.streamUrl) throw new Error("No radio stream URL is configured.");
    if (!this.config.voiceChannelId) throw new Error("No radio voice channel is configured.");

    const channel = await this.client.channels.fetch(this.config.voiceChannelId);
    if (!channel || !channel.isVoiceBased()) throw new Error("Configured radio channel is not a voice channel.");

    this.running = true;

    if (!this.connection || [VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(this.connection.state.status)) {
      this.connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: channel.guild.id,
        adapterCreator: channel.guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false
      });

      this.connection.on("error", error => console.error("Voice connection error:", error.message));
      this.connection.on("stateChange", (oldState, newState) => {
        console.log("[Radio voice]", oldState.status, "->", newState.status);
        if (newState.status === VoiceConnectionStatus.Disconnected && this.running) this.restartSoon();
      });

      try {
        await entersState(this.connection, VoiceConnectionStatus.Ready, 20000);
      } catch (error) {
        this.connection.destroy();
        this.connection = null;
        throw new Error("Voice connection failed: " + error.message);
      }
    }

    this.connection.subscribe(this.player);
    await this.startStream();
    return channel;
  }

  async startStream() {
    if (!this.running || !this.config.streamUrl) return;

    try {
      this.fetchController?.abort();
      this.fetchController = new AbortController();
      console.log("Fetching radio stream:", this.config.streamUrl);

      const response = await fetch(this.config.streamUrl, {
        headers: { "User-Agent": "TribulationRadio/1.0", "Icy-MetaData": "1" },
        redirect: "follow",
        signal: this.fetchController.signal
      });

      if (!response.ok || !response.body) {
        throw new Error("Stream HTTP response: " + response.status + " " + response.statusText);
      }

      // A successful stream connection resets the recovery backoff.
      this.reconnectDelay = 5000;
      console.log("[Radio stream] HTTP", response.status, "content-type:", response.headers.get("content-type") || "unknown");

      const source = Readable.fromWeb(response.body);
      const metaInt = Number(response.headers.get("icy-metaint") || 0);
      let audioBytesRemaining = metaInt;
      let metadataBytesRemaining = 0;
      let metadataBuffer = Buffer.alloc(0);
      let pending = Buffer.alloc(0);
      const metadataStripper = new Transform({
        transform(chunk, encoding, callback) {
          if (!metaInt) { this.push(chunk); callback(); return; }
          pending = Buffer.concat([pending, chunk]);
          try {
            while (pending.length) {
              if (audioBytesRemaining > 0) {
                const take = Math.min(audioBytesRemaining, pending.length);
                this.push(pending.subarray(0, take));
                pending = pending.subarray(take);
                audioBytesRemaining -= take;
                if (audioBytesRemaining > 0) break;
              }
              if (metadataBytesRemaining === 0) {
                if (pending.length < 1) break;
                metadataBytesRemaining = pending[0] * 16;
                pending = pending.subarray(1);
                if (metadataBytesRemaining === 0) {
                  audioBytesRemaining = metaInt;
                  continue;
                }
              }
              if (pending.length < metadataBytesRemaining) break;
              metadataBuffer = pending.subarray(0, metadataBytesRemaining);
              pending = pending.subarray(metadataBytesRemaining);
              metadataBytesRemaining = 0;
              const raw = metadataBuffer.toString("utf8").replace(/\\0+$/g, "");
              const match = raw.match(/StreamTitle='([^']*)'/i);
              const title = match?.[1]?.trim();
              if (title && title !== " - " && typeof this.onTrackChange === "function") {
                this.onTrackChange(title);
              }
              audioBytesRemaining = metaInt;
            }
            callback();
          } catch (error) { callback(error); }
        }
      });
      metadataStripper.onTrackChange = title => {
        console.log("[Radio metadata] Now playing:", title);
        this.onTrackChange?.(title);
      };
      source.pipe(metadataStripper);
      const nodeStream = metadataStripper;
      const resource = createAudioResource(nodeStream, {
        inputType: StreamType.Arbitrary,
        inlineVolume: true
      });

      if (resource.volume) resource.volume.setVolume(Number(this.config.volume || 100) / 100);
      this.player.play(resource);
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error("[Radio stream] Fetch/playback failed:", error.message);
        if (this.running) this.restartSoon();
      }
    }
  }

  stop() {
    this.running = false;
    this.restarting = false;
    this.reconnectDelay = 5000;
    this.fetchController?.abort();
    this.fetchController = null;
    this.player.stop(true);
    if (this.connection) {
      this.connection.destroy();
      this.connection = null;
    }
  }

  async restart() {
    this.stop();
    this.running = true;
    return this.start();
  }

  restartSoon() {
    if (this.restarting || !this.running) return;
    this.restarting = true;

    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
    console.warn("[Radio recovery] Retry scheduled in", Math.round(delay / 1000), "seconds.");

    setTimeout(async () => {
      this.restarting = false;
      if (!this.running) return;
      try {
        if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
          try { this.connection?.destroy(); } catch {}
          this.connection = null;
          await this.start();
        } else {
          await this.startStream();
        }
      } catch (error) {
        console.error("Radio reconnect failed:", error.message);
        this.restartSoon();
      }
    }, delay);
  }

  setVolume(value) {
    this.config.volume = Math.min(100, Math.max(0, Number(value)));
    this.config.save();
  }

  getStatus() {
    return {
      running: this.running,
      connected: Boolean(this.connection && this.connection.state.status === VoiceConnectionStatus.Ready),
      streamConfigured: Boolean(this.config.streamUrl),
      volume: this.config.volume,
      connectionState: this.connection?.state?.status || "not connected",
      playerState: this.player?.state?.status || "idle",
      reconnectDelay: this.reconnectDelay
    };
  }
}

module.exports = RadioPlayer;
