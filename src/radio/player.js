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

class RadioPlayer {
  constructor(client, config) {
    this.client = client;
    this.config = config;
    this.connection = null;
    this.running = false;
    this.restarting = false;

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
    this.startStream();
    return channel;
  }

  startStream() {
    if (!this.running || !this.config.streamUrl) return;

    console.log("Starting direct radio stream resource:", this.config.streamUrl);

    // Let discord.js voice create its own FFmpeg/transcoding pipeline for the
    // HTTP(S) stream. Avoid the ffmpeg-static subprocess, which was exiting
    // immediately before producing audio on the Render host.
    const resource = createAudioResource(this.config.streamUrl, {
      inputType: StreamType.Arbitrary,
      inlineVolume: true
    });

    if (resource.volume) resource.volume.setVolume(Number(this.config.volume || 100) / 100);
    this.player.play(resource);
  }

  stop() {
    this.running = false;
    this.restarting = false;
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

    setTimeout(async () => {
      this.restarting = false;
      if (!this.running) return;
      try {
        if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
          try { this.connection?.destroy(); } catch {}
          this.connection = null;
          await this.start();
        } else {
          this.startStream();
        }
      } catch (error) {
        console.error("Radio reconnect failed:", error.message);
        this.restartSoon();
      }
    }, 5000);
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
      playerState: this.player?.state?.status || "idle"
    };
  }
}

module.exports = RadioPlayer;
