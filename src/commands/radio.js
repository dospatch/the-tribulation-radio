const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");
const config = require("../config");
const { canControlRadio } = require("../permissions");
const { validatePlaybackUrl } = require("../radio/url-safety");
const {
  announcementEmbed,
  panelEmbed,
  liveEmbed,
  liveButtons,
  offlineEmbed
} = require("../radio/embeds");

const data = new SlashCommandBuilder()
  .setName("radio")
  .setDescription("Control Tribulation Radio.")
  .addSubcommand(s =>
    s
      .setName("start")
      .setDescription("Start the radio.")
  )
  .addSubcommand(s =>
    s
      .setName("stop")
      .setDescription("Stop the radio.")
  )
  .addSubcommand(s =>
    s
      .setName("restart")
      .setDescription("Restart the radio.")
  )
  .addSubcommand(s =>
    s
      .setName("status")
      .setDescription("Show radio status.")
  )
  .addSubcommand(s =>
    s
      .setName("volume")
      .setDescription("Set radio volume.")
      .addIntegerOption(o =>
        o
          .setName("level")
          .setDescription("Volume from 0 to 100.")
          .setRequired(true)
          .setMinValue(0)
          .setMaxValue(100)
      )
  )
  .addSubcommand(s =>
    s
      .setName("stream")
      .setDescription("Set the radio stream URL.")
      .addStringOption(o =>
        o
          .setName("url")
          .setDescription("Direct radio stream URL.")
          .setRequired(true)
      )
  )
  .addSubcommand(s =>
    s
      .setName("announce")
      .setDescription("Post a radio announcement embed.")
      .addStringOption(o =>
        o
          .setName("title")
          .setDescription("Announcement title.")
          .setRequired(true)
      )
      .addStringOption(o =>
        o
          .setName("message")
          .setDescription("Announcement message.")
          .setRequired(true)
      )
  )
  .addSubcommand(s =>
    s
      .setName("update")
      .setDescription("Post a radio changelog/update and ping the update role.")
      .addStringOption(o => o.setName("title").setDescription("Update title.").setRequired(true))
      .addStringOption(o => o.setName("message").setDescription("Update details.").setRequired(true))
  )
  .addSubcommand(s =>
    s
      .setName("maintenance")
      .setDescription("Post a scheduled maintenance or service notice.")
      .addStringOption(o => o.setName("title").setDescription("Maintenance notice title.").setRequired(true))
      .addStringOption(o => o.setName("message").setDescription("Maintenance details and expected impact.").setRequired(true))
  )
  .addSubcommand(s =>
    s
      .setName("panel")
      .setDescription("Post the Tribulation Radio information panel.")
  )
  .addSubcommand(s =>
    s
      .setName("requests")
      .setDescription("View the current song request queue.")
  )
  .addSubcommand(s =>
    s
      .setName("history")
      .setDescription("View recently played Tribulation Radio tracks.")
  )
  .addSubcommand(s =>
    s
      .setName("push")
      .setDescription("Push a local music file to the voice channel and play it.")
      .addStringOption(o =>
        o.setName("song")
          .setDescription("Music filename or song title from the station library.")
          .setRequired(true)
      )
  )
  .addSubcommand(s => s.setName("skip").setDescription("Skip the currently playing URL song."))
  .addSubcommand(s => s.setName("queue").setDescription("Show current URL playback and upcoming links."))
  .addSubcommand(s => s.setName("diagnose").setDescription("Check radio voice, playback, station, and queue health."))
  .addSubcommand(s => s.setName("clear").setDescription("Clear the upcoming URL queue."))
  .addSubcommand(s => s.setName("pause").setDescription("Pause URL music playback."))
  .addSubcommand(s => s.setName("resume").setDescription("Resume URL music playback."))
  .addSubcommand(s =>
    s
      .setName("approve")
      .setDescription("Approve a song request.")
      .addStringOption(o => o.setName("id").setDescription("Request ID.").setRequired(true))
  )
  .addSubcommand(s =>
    s
      .setName("reject")
      .setDescription("Reject a song request.")
      .addStringOption(o => o.setName("id").setDescription("Request ID.").setRequired(true))
  );

async function execute(interaction, radio, station, webPort, requestQueue, urlMusicQueue, playHistory) {
  const subcommand = interaction.options.getSubcommand();

  if (
    !["status", "requests", "history", "queue", "diagnose"].includes(subcommand) &&
    !canControlRadio(interaction, config)
  ) {
    return interaction.reply({
      content:
        "You need Administrator, Manage Server, or the Radio Staff role.",
      ephemeral: true
    });
  }

  const announcementChannel = (config.announcementChannelId
    ? interaction.guild.channels.cache.get(config.announcementChannelId)
    : null) || interaction.guild.channels.cache.find(
    ch => ch.name === "radio-announcements" && ch.isTextBased()
  );
  const updatesChannel = (config.updatesChannelId
    ? interaction.guild.channels.cache.get(config.updatesChannelId)
    : null) || interaction.guild.channels.cache.find(
    ch => ch.name === "radio-updates" && ch.isTextBased()
  );

  if (subcommand === "start") {
    urlMusicQueue?.stop();
    await interaction.deferReply({ ephemeral: true });

    try {
      // Broadcast the configured external stream directly. Do not replace it
      // with the local station endpoint, which requires files in music/.
      // Replace stale localhost stream URLs (the empty local station endpoint)
      // with the station's configured public live stream.
      if (!config.streamUrl || /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?\/stream/i.test(config.streamUrl)) {
        config.streamUrl = "https://streams.radiomast.io/ref-128k-mp3-stereo";
        config.save();
      }

      await radio.start();

      if (announcementChannel) {
        await announcementChannel
          .send({
            embeds: [liveEmbed()],
            components: [liveButtons()]
          })
          .catch(() => {});
      }

      return interaction.editReply(
        "📻 Tribulation Radio is now LIVE."
      );
    } catch (error) {
      console.error("Radio start error:", error);

      return interaction.editReply(
        "❌ Error: " + error.message
      );
    }
  }

  if (subcommand === "push") {
    const requested = interaction.options.getString("song", true).trim();

    // Accept direct YouTube/HTTP(S) URLs as well as station-library filenames.
    let parsedUrl = null;
    try {
      parsedUrl = new URL(requested);
      if (!["http:", "https:"].includes(parsedUrl.protocol)) parsedUrl = null;
    } catch {}

    if (parsedUrl) {
      await interaction.deferReply({ ephemeral: true });
      const previousRadioRunning = radio?.getStatus?.().running;
      const previousStationRunning = station?.getStatus?.().running;
      const previousStreamUrl = config.streamUrl;

      try {
        // Validate before taking the current broadcast offline.
        const safeUrl = await validatePlaybackUrl(parsedUrl.toString());
        radio?.stop();
        station?.stop();
        const result = await urlMusicQueue.enqueue(safeUrl, interaction.user.id);
        const detail = result.queued
          ? "Added to the playback queue."
          : "Starting playback now.";
        return interaction.editReply(
          "📤 **Pushed to Tribulation Radio!**\n🎶 " + safeUrl +
          "\n" + detail + " The bot will join the configured voice channel."
        );
      } catch (error) {
        console.error("Radio URL push failed:", error.stack || error);

        // A rejected playlist or extraction setup must not leave a live station stopped.
        const queue = urlMusicQueue?.getQueue?.();
        if (previousRadioRunning && !queue?.current && !queue?.upcoming?.length) {
          try {
            if (previousStationRunning && station?.getStatus?.().tracks > 0) {
              await station.start();
              config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
            } else {
              config.streamUrl = previousStreamUrl || "https://streams.radiomast.io/ref-128k-mp3-stereo";
            }
            config.save();
            await radio.start();
          } catch (restoreError) {
            console.error("Radio restore after rejected push failed:", restoreError.message);
          }
        }
        return interaction.editReply("❌ Push failed: " + error.message);
      }
    }

    const musicDir = path.join(__dirname, "..", "..", "music");
    const files = fs.existsSync(musicDir)
      ? fs.readdirSync(musicDir, { withFileTypes: true })
          .filter(entry => entry.isFile())
          .map(entry => path.join(musicDir, entry.name))
      : [];
    const normalize = value => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const wanted = normalize(requested);
    const match = files.find(file => {
      const name = normalize(path.basename(file, path.extname(file)));
      return name && (name === wanted || name.includes(wanted) || wanted.includes(name));
    });

    if (!match) {
      const available = files.map(file => path.basename(file)).slice(0, 20);
      return interaction.reply({
        content: "❌ I couldn't find **" + requested + "** in the station music library." +
          (available.length ? "\\nFiles available: " + available.map(name => "`" + name + "`").join(", ") : "\\nThe music library is empty. Upload audio files to the `music/` folder first."),
        ephemeral: true
      });
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      // Local one-off playback also takes over the voice channel; avoid concurrent players.
      radio?.stop();
      station.queueFile(match, "push");
      const queueNotice = (config.statusChannelId && interaction.guild.channels.cache.get(config.statusChannelId)) ||
        (config.chatChannelId && interaction.guild.channels.cache.get(config.chatChannelId));
      if (queueNotice?.isTextBased()) {
        await queueNotice.send("📥 **Added to Tribulation Radio rotation:** 🎵 **" +
          path.basename(match, path.extname(match)) + "** • Requested by <@" + interaction.user.id + ">").catch(() => {});
      }
      if (!station.getStatus().running) await station.start();
      config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
      config.save();
      await radio.start();
      return interaction.editReply("📤 **Pushed to Tribulation Radio!** Playing **" + path.basename(match, path.extname(match)) + "** in the configured voice channel.");
    } catch (error) {
      console.error("Radio push command failed:", error.stack || error);
      return interaction.editReply("❌ Push failed: " + error.message);
    }
  }

  if (subcommand === "stop") {
    urlMusicQueue?.stop();
    radio.stop();
    station.stop();

    if (announcementChannel) {
      await announcementChannel
        .send({
          embeds: [offlineEmbed()]
        })
        .catch(() => {});
    }

    return interaction.reply({
      content: "🔴 Tribulation Radio has been stopped.",
      ephemeral: true
    });
  }

  if (subcommand === "restart") {
    urlMusicQueue?.stop();
    await interaction.deferReply({ ephemeral: true });

    try {
      // Restart the configured external live stream directly; the local station engine needs uploaded files.
      if (!config.streamUrl || /^(https?:\/\/)?(127\.0\.0\.1|localhost)(:\d+)?\/stream/i.test(config.streamUrl)) {
        config.streamUrl = "https://streams.radiomast.io/ref-128k-mp3-stereo";
      }
      config.save();

      await radio.restart();

      return interaction.editReply(
        "🔄 Tribulation Radio has restarted."
      );
    } catch (error) {
      console.error("Radio restart error:", error);

      return interaction.editReply(
        "❌ Error: " + error.message
      );
    }
  }

  if (subcommand === "volume") {
    const level = interaction.options.getInteger(
      "level",
      true
    );

    radio.setVolume(level);
    station.setVolume(level);
    config.volume = level;
    config.save();

    return interaction.reply({
      content:
        "🔊 Radio volume set to **" +
        level +
        "%**.",
      ephemeral: true
    });
  }

  if (subcommand === "stream") {
    const url = interaction.options
      .getString("url", true)
      .trim();

    try {
      // Apply the same HTTPS, approved-provider, DNS, and public-IP checks used
      // for listener-submitted links before saving a broadcast source.
      const safeUrl = await validatePlaybackUrl(url);
      config.streamUrl = safeUrl;
      config.save();

      return interaction.reply({
        content:
          "✅ Approved radio stream URL saved.\n\n" +
          "Use **/radio start** to begin playback.",
        ephemeral: true
      });
    } catch (error) {
      return interaction.reply({
        content: "❌ Stream URL rejected: " + error.message,
        ephemeral: true
      });
    }
  }

  if (subcommand === "announce") {
    if (!announcementChannel) {
      return interaction.reply({
        content:
          "❌ I could not find **#radio-announcements**.",
        ephemeral: true
      });
    }

    const title = interaction.options.getString(
      "title",
      true
    );

    const message = interaction.options.getString(
      "message",
      true
    );

    await announcementChannel.send({
      embeds: [
        announcementEmbed(title, message)
      ]
    });

    return interaction.reply({
      content:
        "📢 Your radio announcement was posted.",
      ephemeral: true
    });
  }

  if (subcommand === "maintenance") {
    if (!config.maintenanceAnnouncementsEnabled) {
      return interaction.reply({ content: "⚠️ Maintenance announcements are disabled in the bot environment.", ephemeral: true });
    }
    const title = interaction.options.getString("title", true);
    const message = interaction.options.getString("message", true);
    const DeploymentAnnouncements = require("../radio/deployment-announcements");
    const announcements = new DeploymentAnnouncements(interaction.client, config);
    const posted = await announcements.announceMaintenance(title, message);
    if (!posted) {
      return interaction.reply({ content: "❌ The configured announcement channel is unavailable.", ephemeral: true });
    }
    return interaction.reply({ content: "🛠️ Maintenance notice posted to the community announcement channel.", ephemeral: true });
  }

  if (subcommand === "update") {
    if (!updatesChannel || !updatesChannel.isTextBased()) {
      return interaction.reply({ content: "❌ I could not find the configured #radio-updates channel.", ephemeral: true });
    }
    const title = interaction.options.getString("title", true);
    const message = interaction.options.getString("message", true);
    const rolePing = config.updateRoleId ? "<@&" + config.updateRoleId + ">" : "";
    await updatesChannel.send({
      content: rolePing,
      embeds: [announcementEmbed("📢 " + title, message)],
      allowedMentions: { roles: config.updateRoleId ? [config.updateRoleId] : [] }
    });
    return interaction.reply({ content: "📢 Radio update posted to #radio-updates.", ephemeral: true });
  }

  if (subcommand === "history") {
    const entries = playHistory?.recent?.(10) || [];
    const lines = entries.map((entry, index) => {
      const timestamp = Math.floor(Date.parse(entry.playedAt) / 1000);
      const requester = entry.requesterId ? " • Requested by <@" + entry.requesterId + ">" : "";
      return (index + 1) + ". **" + String(entry.title || "Unknown track").replace(/\*/g, "\\*").slice(0, 180) + "**\n   " + String(entry.source || "Radio") + requester + (Number.isFinite(timestamp) ? " • <t:" + timestamp + ":R>" : "");
    });
    return interaction.reply({
      content: entries.length
        ? "📻 **TRIBULATION RADIO • RECENTLY PLAYED**\n\n" + lines.join("\n")
        : "📻 No recently played tracks have been recorded yet.",
      ephemeral: true,
      allowedMentions: { parse: [] }
    });
  }

  if (subcommand === "queue") {
    const q = urlMusicQueue ? urlMusicQueue.getQueue() : { current: null, upcoming: [], count: 0 };
    const stationTrack = station?.getStatus?.().currentTrack;
    const liveStatus = radio?.getStatus?.();
    const current = q.current
      ? "**🎵 NOW PLAYING:** " + String(q.current.title || q.current.url).slice(0, 180) + " • <@" + q.current.requester + ">"
      : stationTrack
        ? "**🎵 NOW PLAYING:** **" + String(stationTrack.title).slice(0, 180) + "** • Station rotation"
        : liveStatus?.running
          ? "**🎵 NOW PLAYING:** Tribulation Radio live stream (track metadata unavailable)"
          : "**🎵 NOW PLAYING:** Nothing right now.";
    const next = q.upcoming.length
      ? q.upcoming.slice(0, 10).map((item, i) =>
          (i + 1) + ". **" + String(item.title || item.url).slice(0, 180) + "** • <@" + item.requester + ">"
        ).join("\n")
      : "Queue is empty.";
    return interaction.reply({
      content: "🎶 **TRIBULATION RADIO • PLAYBACK QUEUE**\n" + current +
        "\n\n**📥 UP NEXT (" + q.upcoming.length + "):**\n" + next,
      ephemeral: true
    });
  }
  if (subcommand === "skip") {
    urlMusicQueue?.skip();
    return interaction.reply({ content: "⏭️ Skipping the current URL track.", ephemeral: true });
  }
  if (subcommand === "clear") {
    urlMusicQueue?.clear();
    return interaction.reply({ content: "🧹 Upcoming URL queue cleared.", ephemeral: true });
  }
  if (subcommand === "pause") {
    urlMusicQueue?.pause();
    return interaction.reply({ content: "⏸️ URL playback paused.", ephemeral: true });
  }
  if (subcommand === "resume") {
    urlMusicQueue?.resume();
    return interaction.reply({ content: "▶️ URL playback resumed.", ephemeral: true });
  }

  if (subcommand === "diagnose") {
    const voice = radio.getStatus();
    const stationStatus = station.getStatus();
    const urlQueue = urlMusicQueue?.getQueue() || { current: null, upcoming: [], count: 0 };
    const pending = requestQueue?.pending().length || 0;
    const approved = requestQueue?.approved().length || 0;
    const streamHost = (() => { try { return new URL(config.streamUrl).host; } catch { return "not configured"; } })();
    const lines = [
      "**Discord bot:** " + (interaction.client.isReady() ? "🟢 Online" : "🔴 Not ready"),
      "**Voice connection:** " + voice.connectionState + (voice.connected ? " 🟢" : " 🔴"),
      "**Audio player:** " + voice.playerState,
      "**Voice channel:** " + (config.voiceChannelId ? "<#" + config.voiceChannelId + ">" : "not configured"),
      "**Radio stream:** " + streamHost,
      "**Station engine:** " + (stationStatus.running ? "🟢 Running" : "🔴 Stopped"),
      "**Local music library:** " + stationStatus.tracks + " tracks • " + stationStatus.listeners + " stream listeners",
      "**URL queue:** " + (urlQueue.current ? "playing" : "idle") + " • " + urlQueue.upcoming.length + " upcoming",
      "**Song requests:** " + pending + " pending • " + approved + " approved",
      "**Volume:** " + voice.volume + "%"
    ];
    return interaction.reply({ content: "🩺 **TRIBULATION RADIO • DIAGNOSTICS**\\n\\n" + lines.join("\\n"), ephemeral: true });
  }

  if (subcommand === "requests") {
    const requests = requestQueue ? requestQueue.all(15) : [];
    const lines = requests.length
      ? requests.map(r => "`" + r.id + "` • " + r.status.toUpperCase() + " • " + r.song + " • <@" + r.userId + ">").join("\\n")
      : "No song requests yet.";

    return interaction.reply({
      content: "🎶 **Tribulation Radio Request Queue**\\n\\n" + lines,
      ephemeral: true
    });
  }

  if (subcommand === "approve" || subcommand === "reject") {
    const id = interaction.options.getString("id", true);

    if (!requestQueue) return interaction.reply({ content: "❌ Request queue is unavailable.", ephemeral: true });

    const request = subcommand === "approve" ? requestQueue.approve(id) : requestQueue.reject(id);
    if (!request) return interaction.reply({ content: "❌ Request ID not found.", ephemeral: true });

    if (subcommand === "approve") {
      // Listener requests may be direct YouTube/SoundCloud/audio URLs.
      // Approval should enqueue the submitted link, not search for a local file.
      let submittedUrl = null;
      try {
        const parsed = new URL(String(request.song || "").trim());
        if (["http:", "https:"].includes(parsed.protocol)) submittedUrl = parsed.toString();
      } catch {}

      if (submittedUrl) {
        await interaction.deferReply({ ephemeral: true });
        const requestLogChannelForUrl = (config.requestChannelId ? interaction.guild.channels.cache.get(config.requestChannelId) : null) ||
          interaction.guild.channels.cache.find(ch => ch.name.toLowerCase().replace(/[^a-z0-9]/g, "") === "songrequests" && ch.isTextBased());
        const previousRadioRunning = radio?.getStatus?.().running;
        const previousStationRunning = station?.getStatus?.().running;
        const previousStreamUrl = config.streamUrl;
        try {
          const safeUrl = await validatePlaybackUrl(submittedUrl);
          radio?.stop();
          station?.stop();
          const result = await urlMusicQueue.enqueue(safeUrl, request.userId);
          const queuePosition = result.queued ? "Queue position: **" + result.position + "**." : "Playback is starting now.";
          if (requestLogChannelForUrl?.isTextBased()) {
            await requestLogChannelForUrl.send({
              content: "✅ **SONG REQUEST APPROVED • LINK ADDED TO PLAYBACK QUEUE**\\n🎵 " + safeUrl +
                "\\n👤 Requested by <@" + request.userId + ">\\n🛡️ Approved by <@" + interaction.user.id + ">" +
                "\\n📥 Status: " + (result.queued ? "Queued (position " + result.position + ")." : "Starting playback now.") +
                "\\n🆔 Request ID: `" + id + "`",
              allowedMentions: { parse: [] }
            }).catch(() => {});
          }
          return interaction.editReply("✅ **Request approved and added to Tribulation Radio playback queue!**\\n🎵 " + safeUrl + "\\n" + queuePosition);
        } catch (error) {
          console.error("[Song request link approval] Playback enqueue failed:", error.stack || error);
          const queue = urlMusicQueue?.getQueue?.();
          if (previousRadioRunning && !queue?.current && !queue?.upcoming?.length) {
            try {
              if (previousStationRunning && station?.getStatus?.().tracks > 0) {
                await station.start();
                config.streamUrl = "http://127.0.0.1:" + webPort + "/stream";
              } else {
                config.streamUrl = previousStreamUrl || "https://streams.radiomast.io/ref-128k-mp3-stereo";
              }
              config.save();
              await radio.start();
            } catch (restoreError) {
              console.error("[Song request link approval] Broadcast restore failed:", restoreError.message);
            }
          }
          if (requestLogChannelForUrl?.isTextBased()) {
            await requestLogChannelForUrl.send({
              content: "⚠️ **APPROVED REQUEST • LINK COULD NOT BE QUEUED**\\n🎵 " + submittedUrl +
                "\\n🆔 Request ID: `" + id + "`\\nDetails: " + String(error.message).slice(0, 500),
              allowedMentions: { parse: [] }
            }).catch(() => {});
          }
          return interaction.editReply("⚠️ Request was approved, but the submitted link could not be queued: " + error.message);
        }
      }

      const musicDir = path.join(__dirname, "..", "..", "music");
      const files = fs.existsSync(musicDir) ? fs.readdirSync(musicDir, { withFileTypes: true })
        .filter(entry => entry.isFile()).map(entry => path.join(musicDir, entry.name)) : [];
      const normalize = value => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const wanted = normalize(request.song);
      const match = files.find(file => {
        const name = normalize(path.basename(file, path.extname(file)));
        return name && (name.includes(wanted) || wanted.includes(name));
      });

      if (match) {
        station.queueFile(match, "request");
        const queueNotice = (config.statusChannelId && interaction.guild.channels.cache.get(config.statusChannelId)) ||
          (config.chatChannelId && interaction.guild.channels.cache.get(config.chatChannelId));
        if (queueNotice?.isTextBased()) {
          await queueNotice.send({
            content: "📥 **Song request added to Tribulation Radio station queue/rotation:** 🎵 **" +
              request.song + "** • Requested by <@" + request.userId + ">",
            allowedMentions: { parse: [], users: [] }
          }).catch(() => {});
        }
        const requestLogChannel = (config.requestChannelId ? interaction.guild.channels.cache.get(config.requestChannelId) : null) ||
          interaction.guild.channels.cache.find(ch => ch.name.toLowerCase().replace(/[^a-z0-9]/g, "") === "songrequests" && ch.isTextBased());
        if (requestLogChannel?.isTextBased()) await requestLogChannel.send({ content: "✅ **SONG REQUEST APPROVED • ADDED TO STATION QUEUE**\\n🎵 **" + request.song + "**\\n👤 Requested by <@" + request.userId + ">\\n🛡️ Approved by <@" + interaction.user.id + ">\\n📥 Status: Queued for station rotation.\\n🆔 Request ID: `" + id + "`", allowedMentions: { parse: [] } }).catch(() => {});
        return interaction.reply({ content: "✅ Request approved and added to the station queue/rotation.\\n🎵 **" + request.song + "**", ephemeral: true });
      }

      const requestLogChannel = (config.requestChannelId ? interaction.guild.channels.cache.get(config.requestChannelId) : null) ||
        interaction.guild.channels.cache.find(ch => ch.name.toLowerCase().replace(/[^a-z0-9]/g, "") === "songrequests" && ch.isTextBased());
      if (requestLogChannel?.isTextBased()) await requestLogChannel.send({ content: "🟡 **SONG REQUEST APPROVED • NOT YET QUEUED**\\n🎵 **" + request.song + "**\\n👤 Requested by <@" + request.userId + ">\\n🛡️ Approved by <@" + interaction.user.id + ">\\n⏳ Status: Approved, but not queued because the audio file is not in the station music library.\\n🆔 Request ID: `" + id + "`", allowedMentions: { parse: [] } }).catch(() => {});
      return interaction.reply({ content: "✅ Request approved.\\n⏳ **Not added to the playback queue yet:** no matching audio file was found in the station music library.", ephemeral: true });
    }

    const requestLogChannel = (config.requestChannelId ? interaction.guild.channels.cache.get(config.requestChannelId) : null) ||
      interaction.guild.channels.cache.find(ch => ch.name.toLowerCase().replace(/[^a-z0-9]/g, "") === "songrequests" && ch.isTextBased());
    if (requestLogChannel?.isTextBased()) await requestLogChannel.send({ content: "❌ **SONG REQUEST REJECTED**\\n🎵 **" + request.song + "**\\n👤 Requested by <@" + request.userId + ">\\n🛡️ Rejected by <@" + interaction.user.id + ">\\n🆔 Request ID: `" + id + "`", allowedMentions: { parse: [] } }).catch(() => {});
    return interaction.reply({ content: "❌ Request rejected: **" + request.song + "**", ephemeral: true });
  }
  if (subcommand === "panel") {
    const channel = (config.panelChannelId
      ? interaction.guild.channels.cache.get(config.panelChannelId)
      : null) || interaction.guild.channels.cache.find(
      ch => ch.name === "radio-panel" && ch.isTextBased()
    );

    if (!channel) {
      return interaction.reply({
        content:
          "❌ I could not find **#radio-panel**. Run **/setup-radio** to create it.",
        ephemeral: true
      });
    }

    await channel.send({
      embeds: [panelEmbed()],
      components: [liveButtons()]
    });

    return interaction.reply({
      content:
        "📻 The Tribulation Radio LIVE station panel was posted.",
      ephemeral: true
    });
  }

  const status = radio.getStatus();

  const embed = new EmbedBuilder()
    .setTitle("📻 TRIBULATION RADIO • STATUS")
    .setDescription(
      status.running
        ? "🟢 **Tribulation Radio is currently LIVE.**"
        : "🔴 **Tribulation Radio is currently stopped.**"
    )
    .addFields(
      {
        name: "📻 VOICE",
        value: status.connected
          ? "🟢 Connected"
          : "🔴 Disconnected",
        inline: true
      },
      {
        name: "🎵 STREAM",
        value: station.getStatus().running
          ? "🟢 Tribulation Radio Engine"
          : (status.streamConfigured
            ? "🟢 Configured"
            : "🟡 Waiting for station audio"),
        inline: true
      },
      {
        name: "🎶 NOW PLAYING",
        value: station.getStatus().currentTrack
          ? station.getStatus().currentTrack.title.slice(0, 1024)
          : "Nothing playing",
        inline: false
      },
      {
        name: "🔊 VOLUME",
        value: status.volume + "%",
        inline: true
      }
    )
    .setFooter({
      text:
        "📻 Tribulation Radio • Broadcasting 24/7"
    })
    .setTimestamp();

  return interaction.reply({
    embeds: [embed],
    ephemeral: true
  });
}

module.exports = {
  data,
  execute
};
