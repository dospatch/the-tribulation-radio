const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits
} = require("discord.js");

const config = require("../config");
const { publishSetupPanel } = require("../radio/setup-panel");

const data = new SlashCommandBuilder()
  .setName("setup-radio")
  .setDescription("Create and configure the complete Tribulation Radio station.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const guild = interaction.guild;
  const warnings = [];

  try {
    // Verify permissions
    const botMember = guild.members.me;

    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return interaction.editReply(
        "❌ I need the Manage Channels permission to set up Tribulation Radio."
      );
    }

    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return interaction.editReply(
        "❌ I need the Manage Roles permission to create Radio Staff."
      );
    }

    // Create or reuse Radio Staff
    let staffRole = guild.roles.cache.find(
      role => role.name === "Radio Staff"
    );

    if (!staffRole) {
      staffRole = await guild.roles.create({
        name: "Radio Staff",
        color: 0x8B0000,
        hoist: true,
        mentionable: false,
        reason: "Tribulation Radio station setup"
      });
    }

    // Create or reuse category
    let category = guild.channels.cache.find(
      channel =>
        channel. type === ChannelType.GuildCategory &&
        channel. name === "TRIBULATION RADIO"
    );

    if (!category) {
      category = await guild.channels.create({
        name: "TRIBULATION RADIO",
        type: ChannelType.GuildCategory,
        reason: "Tribulation Radio station setup"
      });
    }

    // Permission helpers
    const everyone = guild.roles.everyone;

    const publicPermissions = [
      {
        id: everyone.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory
        ]
      },
      {
        id: staffRole.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageMessages
        ]
      }
    ];

    const readOnlyPermissions = [
      {
        id: everyone.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory
        ],
        deny: [
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads
        ]
      },
      {
        id: staffRole.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageMessages
        ]
      },
      {
        id: botMember.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.SendMessagesInThreads
        ]
      }
    ];

    // Create or reuse text channels
    async function createTextChannel(name, topic, permissions) {
      let channel = guild.channels.cache.find(
        c =>
          c.type === ChannelType.GuildText &&
          c.parentId === category.id &&
          c.name === name
      );

      if (!channel) {
        channel = await guild.channels.create({
          name,
          type: ChannelType.GuildText,
          parent: category.id,
          topic,
          permissionOverwrites: permissions,
          reason: "Tribulation Radio station setup"
        });
      } else {
        await channel.setTopic(topic).catch(() => {});
        await channel.permissionOverwrites.set(
          permissions,
          "Tribulation Radio permission configuration"
        );
      }

      return channel;
    }

    // Create or reuse voice channel
    async function createVoiceChannel(name) {
      let channel = guild.channels.cache.find(
        c =>
          c.type === ChannelType.GuildVoice &&
          c.parentId === category.id &&
          c.name === name
      );

      if (!channel) {
        channel = await guild.channels.create({
          name,
          type: ChannelType.GuildVoice,
          parent: category.id,
          permissionOverwrites: [
            {
              id: everyone.id,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak
              ]
            },
            {
              id: staffRole.id,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
                PermissionFlagsBits.MoveMembers,
                PermissionFlagsBits.MuteMembers
              ]
            }
          ],
          reason: "Tribulation Radio station setup"
        });
      }

      return channel;
    }

    // Create station channels
    const announcements = await createTextChannel(
      "radio-announcements",
      "Official Tribulation Radio announcements.",
      readOnlyPermissions
    );

    const updates = await createTextChannel(
      "radio-updates",
      "Official Tribulation Radio changelog and station updates.",
      readOnlyPermissions
    );

    const nowPlaying = await createTextChannel(
      "now-playing",
      "Live Tribulation Radio status and now-playing information.",
      readOnlyPermissions
    );

    const requests = await createTextChannel(
      "song-requests",
      "Request songs and music for Tribulation Radio.",
      publicPermissions
    );

    const chat = await createTextChannel(
      "radio-chat",
      "Community chat for Tribulation Radio listeners.",
      publicPermissions
    );

    const panel = await createTextChannel(
      "radio-panel",
      "Official Tribulation Radio station control panel.",
      readOnlyPermissions
    );

    const voice = await createVoiceChannel("Tribulation Radio");

    // Save station configuration
    config.categoryId = category.id;
    config.announcementChannelId = announcements.id;
    config.updatesChannelId = updates.id;
    config.statusChannelId = nowPlaying.id;
    config.requestChannelId = requests.id;
    config.chatChannelId = chat.id;
    config.panelChannelId = panel.id;
    config.voiceChannelId = voice.id;
    config.staffRoleId = staffRole.id;

    config.save();

    // Publish station panel
    try {
      await publishSetupPanel(interaction.client, config);
    } catch (error) {
      console.error("[setup-radio] Panel publishing failed:", error);
      warnings.push("The station panel could not be published.");
    }

    // Success summary
    const summary = [
      "📻 **TRIBULATION RADIO SETUP COMPLETE**",
      "",
      `📂 Category: ${category}`,
      `🛡️ Staff Role: ${staffRole}`,
      "",
      "**TEXT CHANNELS**",
      `${announcements} — Announcements`,
      `${updates} — Official Updates`,
      `${nowPlaying} — Now Playing`,
      `${requests} — Song Requests`,
      `${chat} — Radio Chat`,
      `${panel} — Station Panel`,
      "",
      `🔊 **VOICE CHANNEL**`,
      `${voice}`,
      "",
      "✅ Channels created or reused.",
      "✅ Permissions configured.",
      "✅ Station configuration saved."
    ];

    if (warnings.length) {
      summary. push(
        "",
        "⚠️ **Warnings**",
        ...warnings
      );
    }

    return interaction.editReply(summary.join("\n"));

  } catch (error) {
    console.error("[setup-radio] Setup failed:", error);

    return interaction.editReply(
      `❌ **Radio setup failed.**\n\`\`\`\n${error.message}\n\`\`\`\nCheck the bot's Manage Channels and Manage Roles permissions.`
    );
  }
}

module.exports = {
  data,
  execute
};
