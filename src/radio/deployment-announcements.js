class DeploymentAnnouncements {
  constructor(client, config) {
    this.client = client;
    this.config = config;
  }

  async send(channelId, payload) {
    if (!channelId) return false;
    const channel = await this.client.channels.fetch(channelId).catch(error => {
      console.warn("[Deployment announcements] Could not fetch channel:", error.message);
      return null;
    });
    if (!channel?.isTextBased() || typeof channel.send !== "function") {
      console.warn("[Deployment announcements] Target channel is unavailable or not text-based.");
      return false;
    }
    await channel.send(payload);
    return true;
  }

  roleMention() {
    return this.config.updateRoleId ? "<@&" + this.config.updateRoleId + ">" : "";
  }

  roleMentions() {
    return { roles: this.config.updateRoleId ? [this.config.updateRoleId] : [] };
  }

  async announceStartup() {
    if (!this.config.deploymentAnnouncementsEnabled) return false;
    const uptime = Math.floor(process.uptime());
    const embed = {
      title: "🟢 " + this.config.projectName + " • Deployment Online",
      description: "Tribulation Radio has connected to Discord and completed its startup sequence.",
      color: 0x2ecc71,
      fields: [
        { name: "Bot", value: this.client.user?.tag || "Connected", inline: true },
        { name: "Runtime", value: "Node.js " + process.versions.node, inline: true },
        { name: "Radio", value: this.config.voiceChannelId ? "Voice channel configured" : "Voice channel not configured", inline: true },
        { name: "Startup uptime", value: uptime + " seconds", inline: true }
      ],
      footer: { text: "Tribulation Radio • Automated deployment report" },
      timestamp: new Date().toISOString()
    };
    return this.send(this.config.updatesChannelId, {
      content: this.roleMention(),
      embeds: [embed],
      allowedMentions: this.roleMentions()
    });
  }

  async announceReleaseIfNew() {
    const version = this.config.releaseVersion;
    const notes = this.config.releaseNotes;
    if (!this.config.releaseAnnouncementsEnabled || !version || !notes) return false;
    if (this.config.lastAnnouncedReleaseVersion === version) return false;

    const sent = await this.send(this.config.announcementChannelId, {
      embeds: [{
        title: "📢 Tribulation Radio • " + version + " Release",
        description: notes.slice(0, 4000),
        color: 0x5865f2,
        footer: { text: "Bringing you the latest from Tribulation Radio." },
        timestamp: new Date().toISOString()
      }]
    });
    if (sent) {
      this.config.lastAnnouncedReleaseVersion = version;
      this.config.save();
    }
    return sent;
  }

  async announceFailure(context, error) {
    if (!this.config.deploymentFailureAlertsEnabled || !this.client.isReady()) return false;
    const message = String(error?.message || error || "Unknown error").slice(0, 900);
    return this.send(this.config.updatesChannelId, {
      content: this.roleMention(),
      embeds: [{
        title: "⚠️ " + this.config.projectName + " • Runtime Alert",
        description: "**" + String(context || "Runtime failure").slice(0, 180) + "**\n" + message,
        color: 0xe67e22,
        footer: { text: "Automated alert • Check the hosting logs for the full diagnostic." },
        timestamp: new Date().toISOString()
      }],
      allowedMentions: this.roleMentions()
    }).catch(sendError => {
      console.error("[Deployment announcements] Could not send runtime alert:", sendError.message);
      return false;
    });
  }

  async announceMaintenance(title, message) {
    if (!this.config.maintenanceAnnouncementsEnabled) return false;
    return this.send(this.config.announcementChannelId, {
      embeds: [{
        title: "🛠️ Tribulation Radio • " + String(title || "Maintenance").slice(0, 200),
        description: String(message || "").slice(0, 4000),
        color: 0xe67e22,
        footer: { text: "Tribulation Radio • Service notice" },
        timestamp: new Date().toISOString()
      }]
    });
  }
}

module.exports = DeploymentAnnouncements;
