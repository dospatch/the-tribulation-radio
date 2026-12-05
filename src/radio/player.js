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

const { spawn } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static");

class RadioPlayer {
  constructor(client, config) {
    this.client = client;
    this.config = config;
    this.connection = null;
    this.ffmpeg = null;
    this.running = false;
    this.restarting = false;

    this.player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Play }
    });

    // Idle can fire briefly while FFmpeg is opening a live stream. Do not
    // kill/relaunch FFmpeg from this event; its close/error handlers below
    // already own recovery and prevent a startup restart loop.
    this.player.on(AudioPlayerStatus.Idle, () => {
      console.log("[Radio player] Idle (waiting for stream audio)");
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
    if (!channel || !channel.isVoiceBased()) {
      throw new Error("Configured radio channel is not a voice channel.");
    }

    this.running = true;

    if (!this.connection || [VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(this.connection.state.status)) {
      this.connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: channel.guild.id,
        adapterCreator: channel.guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false
      });

      this.connection.on("error", error => {
        console.error("Voice connection error:", error.message);
      });

      this.connection.on("stateChange", (oldState, newState) => {
        console.log("[Radio voice]", oldState.status, "->", newState.status);
        if (newState.status === VoiceConnectionStatus.Disconnected && this.running) {
          this.restartSoon();
        }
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

    if (this.ffmpeg) {
      this.ffmpeg.kill("SIGKILL");
      this.ffmpeg = null;
    }

    const args = [
      "-hide_banner",
      "-loglevel", "error",
      "-reconnect", "1",
      "-reconnect_streamed", "1",
      "-reconnect_delay_max", "5",
      "-i", this.config.streamUrl,
      "-vn",
      "-ac", "2",
      "-ar", "48000",
      "-f", "s16le",
      "pipe:1"
    ];

    console.log("Starting radio stream:", this.config.streamUrl);

    this.ffmpeg = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });

    const resource = createAudioResource(this.ffmpeg.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: true
    });

    if (resource.volume) resource.volume.setVolume(this.config.volume / 100);

    this.ffmpeg.stderr.on("data", data => {
      const message = data.toString().trim();
      if (message) console.error("FFmpeg:", message);
    });

    this.ffmpeg.on("error", error => {
      console.error("FFmpeg error:", error.message);
      if (this.running) this.restartSoon();
    });

    this.ffmpeg.on("close", code => {
      console.log("FFmpeg exited with code:", code);
      if (this.running) this.restartSoon();
    });

    this.player.play(resource);
  }

  stop() {
    this.running = false;
    this.restarting = false;

    if (this.ffmpeg) {
      this.ffmpeg.kill("SIGKILL");
      this.ffmpeg = null;
    }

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
    }, 3000);
  }

  setVolume(value) {
    this.config.volume = Math.min(100, Math.max(0, Number(value)));
    this.config.save();
  }

  getStatus() {
    return {
      running: this.running,
      connected: Boolean(
        this.connection &&
        this.connection.state.status === VoiceConnectionStatus.Ready
      ),
      streamConfigured: Boolean(this.config.streamUrl),
      volume: this.config.volume,
      connectionState: this.connection?.state?.status || "not connected",
      playerState: this.player?.state?.status || "idle"
    };
  }
}

module.exports = RadioPlayer;
