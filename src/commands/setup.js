const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits
} = require("discord.js");

const config = require("../config");
const { publishSetupPanel } = require("../radio/setup-panel");
const { publishCommandGuide } = require("../radio/command-guide");

const data = new SlashCommandBuilder()
  .setName("setup-radio")
  .setDescription("Create and configure the complete Tribulation Radio station.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const guild = interaction.guild;
  const warnings = [];

  try {
    const botMember = guild.members.me;
    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return interaction.editReply("❌ I need Manage Channels to set up Tribulation Radio.");
    }
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return interaction.editReply("❌ I need Manage Roles to create Radio Staff.");
    }

    let staffRole = guild.roles.cache.find(role => role.name === "Radio Staff");
    if (!staffRole) {
      staffRole = await guild.roles.create({
        name: "Radio Staff",
        color: 0x8B0000,
        hoist: true,
        mentionable: false,
        reason: "Tribulation Radio station setup"
      });
    }

    let category = guild.channels.cache.find(
      channel => channel.type === ChannelType.GuildCategory &&
        channel.name === "TRIBULATION RADIO"
    );
    if (!category) {
      category = await guild.channels.create({
        name: "TRIBULATION RADIO",
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel] },
          { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel] },
          { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel] }
        ],
        reason: "Tribulation Radio station setup"
      });
    }

    async function setPostingPermission(channel, target, permission, reason) {
      try {
        await channel.permissionOverwrites.edit(target, permission, { reason });
      } catch (error) {
        const warning = channel.name + ": " + (error.message || "permission update failed");
        warnings.push(warning);
        console.warn("[setup-radio] " + warning);
      }
    }

    // Remove explicit posting grants from non-staff roles and members while
    // retaining their channel visibility and message-history permissions.
    async function normalizeReadOnlyPosting(channel) {
      for (const overwrite of channel.permissionOverwrites.cache.values()) {
        if (
          overwrite.id === guild.roles.everyone.id ||
          overwrite.id === staffRole.id ||
          overwrite.id === botMember.id
        ) continue;

        const grantsPosting =
          overwrite.allow.has(PermissionFlagsBits.SendMessages) ||
          overwrite.allow.has(PermissionFlagsBits.SendMessagesInThreads);
        if (!grantsPosting) continue;

        const member = await guild.members.fetch(overwrite.id).catch(() => null);
        const isStaffMember = Boolean(member?.roles.cache.has(staffRole.id));
        await setPostingPermission(
          channel,
          overwrite.id,
          isStaffMember
            ? { SendMessages: true, SendMessagesInThreads: true }
            : { SendMessages: false, SendMessagesInThreads: false },
          isStaffMember
            ? "Preserve staff member posting access"
            : "Remove non-staff posting bypass from read-only radio feed"
        );
      }
    }

    async function textChannel(name, topic, readOnly = false) {
      let channel = guild.channels.cache.find(
        c => c.parentId === category.id && c.name === name &&
          c.type === ChannelType.GuildText
      );

      if (!channel) {
        const permissionOverwrites = readOnly ? [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads]
          },
          { id: staffRole.id, allow: [PermissionFlagsBits.SendMessages] },
          { id: botMember.id, allow: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads] }
        ] : undefined;

        channel = await guild.channels.create({
          name,
          type: ChannelType.GuildText,
          parent: category.id,
          topic,
          permissionOverwrites,
          reason: "Tribulation Radio station setup"
        });
      } else {
        await channel.setTopic(topic).catch(error => {
          warnings.push(channel.name + ": could not update topic (" + error.message + ")");
        });

        if (readOnly) {
          await setPostingPermission(
            channel,
            guild.roles.everyone,
            { SendMessages: false, SendMessagesInThreads: false },
            "Keep radio feed read-only without changing channel visibility"
          );
          await setPostingPermission(
            channel,
            staffRole,
            { SendMessages: true },
            "Allow Radio Staff to post in radio feed"
          );
          await setPostingPermission(
            channel,
            botMember,
            { SendMessages: true, SendMessagesInThreads: true },
            "Allow Tribulation Radio bot to publish in radio feed"
          );
          await normalizeReadOnlyPosting(channel);
        }
      }

      return channel;
    }

    async function voiceChannel(name) {
      let channel = guild.channels.cache.find(
        c => c.parentId === category.id && c.name === name &&
          c.type === ChannelType.GuildVoice
      );
      if (!channel) {
        channel = await guild.channels.create({
          name,
          type: ChannelType.GuildVoice,
          parent: category.id,
          reason: "Tribulation Radio station setup"
        });
      }
      return channel;
    }

    const announcements = config.announcementChannelId
      ? guild.channels.cache.get(config.announcementChannelId)
      : null;
    const announcementsChannel = announcements?.type === ChannelType.GuildText
      ? announcements
      : await textChannel("radio-announcements", "Official Tribulation Radio announcements.", true);

    const updates = config.updatesChannelId
      ? guild.channels.cache.get(config.updatesChannelId)
      : null;
    const updatesChannel = updates?.type === ChannelType.GuildText
      ? updates
      : await textChannel("radio-updates", "Official Tribulation Radio changelog and station updates.", true);

    // Apply read-only posting rules to configured announcement/update channels
    // without granting or removing ViewChannel or ReadMessageHistory.
    for (const channel of [announcementsChannel, updatesChannel]) {
      await setPostingPermission(
        channel,
        guild.roles.everyone,
        { SendMessages: false, SendMessagesInThreads: false },
        "Keep public radio feed read-only"
      );
      await setPostingPermission(
        channel,
        staffRole,
        { SendMessages: true },
        "Allow Radio Staff to publish"
      );
      await setPostingPermission(
        channel,
        botMember,
        { SendMessages: true, SendMessagesInThreads: true },
        "Allow bot to publish radio updates"
      );
      await normalizeReadOnlyPosting(channel);
    }

    const nowPlaying = await textChannel("now-playing", "Live Tribulation Radio status and now-playing information.", true);
    const requests = await textChannel("song-requests", "Request songs for Tribulation Radio.");
    const chat = await textChannel("radio-chat", "Community chat for Tribulation Radio listeners.");
    const panel = await textChannel("radio-panel", "Official Tribulation Radio station information panel.", true);
    const commandGuide = await publishCommandGuide(guild, staffRole, botMember);
    const voice = await voiceChannel("Tribulation Radio");

    config.categoryId = category.id;
    config.announcementChannelId = announcementsChannel.id;
    config.updatesChannelId = updatesChannel.id;
    config.statusChannelId = nowPlaying.id;
    config.requestChannelId = requests.id;
    config.chatChannelId = chat.id;
    config.panelChannelId = panel.id;
    config.voiceChannelId = voice.id;
    config.staffRoleId = staffRole.id;
    config.save();

    try {
      await publishSetupPanel(interaction.client, config);
    } catch (error) {
      console.error("[setup-radio] Panel publishing failed:", error);
      warnings.push("The station panel could not be published.");
    }

    const summary = [
      "📻 **TRIBULATION RADIO SETUP COMPLETE**",
      "",
      "📂 Category: " + category,
      "🛡️ Staff Role: " + staffRole,
      "",
      "**TEXT CHANNELS**",
      announcementsChannel + " — Announcements",
      updatesChannel + " — Official Updates",
      nowPlaying + " — Now Playing",
      requests + " — Song Requests",
      chat + " — Radio Chat",
      panel + " — Station Panel",
      commandGuide + " — How to use the commands (under Information)",
      "",
      "🔊 **VOICE CHANNEL**",
      voice,
      "",
      "✅ Channels created or reused.",
      "✅ Existing channel visibility/history restrictions preserved.",
      "✅ Configuration saved."
    ];

    if (warnings.length) summary.push("", "⚠️ **Warnings**", ...warnings);
    return interaction.editReply(summary.join("\n"));
  } catch (error) {
    console.error("[setup-radio] Setup failed:", error);
    return interaction.editReply(
      "❌ **Radio setup failed.**\n```\n" + error.message +
      "\n```\nCheck the bot's Manage Channels and Manage Roles permissions."
    );
  }
}

module.exports = { data, execute };
