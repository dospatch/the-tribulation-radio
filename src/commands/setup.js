const {
  SlashCommandBuilder,
  ChannelType,
  PermissionFlagsBits
} = require("discord.js");

const config = require("../config");
const { publishSetupPanel } = require("../radio/setup-panel");

const data = new SlashCommandBuilder()
  .setName("setup-radio")
  .setDescription("Create the Tribulation Radio Discord channels and role.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

async function execute(interaction) {
  await interaction.deferReply({ ephemeral: true });

  const guild = interaction.guild;
  const setupWarnings = [];

  let role = guild.roles.cache.find(r => r.name === "Radio Staff");
  if (!role) {
    role = await guild.roles.create({
      name: "Radio Staff",
      reason: "Tribulation Radio setup"
    });
  }

  let category = guild.channels.cache.find(
    c => c.type === ChannelType.GuildCategory && c.name === "TRIBULATION RADIO"
  );

  if (!category) {
    category = await guild.channels.create({
      name: "TRIBULATION RADIO",
      type: ChannelType.GuildCategory,
      reason: "Tribulation Radio setup"
    });
  }

  async function textChannel(name, topic) {
    let channel = guild.channels.cache.find(
      c => c.parentId === category.id &&
           c.name === name &&
           c.type === ChannelType.GuildText
    );

    if (!channel) {
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: category.id,
        topic,
        reason: "Tribulation Radio setup"
      });
    }

    return channel;
  }

  async function voiceChannel(name) {
    let channel = guild.channels.cache.find(
      c => c.parentId === category.id &&
           c.name === name &&
           c.type === ChannelType.GuildVoice
    );

    if (!channel) {
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: category.id,
        reason: "Tribulation Radio setup"
      });
    }

    return channel;
  }

  const configuredAnnouncements = config.announcementChannelId
    ? guild.channels.cache.get(config.announcementChannelId)
    : null;
  const announcements = configuredAnnouncements?.type === ChannelType.GuildText
    ? configuredAnnouncements
    : await textChannel("radio-announcements", "Tribulation Radio announcements.");

  const configuredUpdates = config.updatesChannelId
    ? guild.channels.cache.get(config.updatesChannelId)
    : null;
  const updates = configuredUpdates?.type === ChannelType.GuildText
    ? configuredUpdates
    : await textChannel(
        "radio-updates",
        "Public Tribulation Radio changelog and update announcements. Readable by everyone; posting restricted to Radio Staff and the bot."
      );

  // Keep the updates channel's existing visibility intact. Only adjust message
  // posting permissions; explicit ViewChannel overwrites can conflict with the
  // category's permissions and are not required for a read-only announcement feed.
  async function safePermissionOverwrite(target, permissions, reason, label) {
    try {
      await updates.permissionOverwrites.edit(target, permissions, { reason });
      return true;
    } catch (error) {
      const code = error?.code || error?.rawError?.code || "unknown";
      const message = error?.message || "Permission overwrite failed";
      const warning = `${label}: ${message} (Discord code ${code})`;
      setupWarnings.push(warning);
      console.warn(`[setup-radio] ${warning}`);
      return false;
    }
  }

  await safePermissionOverwrite(
    guild.roles.everyone,
    {
      SendMessages: false,
      SendMessagesInThreads: false
    },
    "Make radio updates read-only for members",
    "@everyone overwrite"
  );

  await safePermissionOverwrite(
    role,
    {
      SendMessages: true
    },
    "Allow Radio Staff to publish radio updates",
    "Radio Staff overwrite"
  );

  // The bot already inherits its posting rights from its server role.
  // Avoid creating a member-specific overwrite for the bot itself.

  const nowPlaying = await textChannel(
    "now-playing",
    "Tribulation Radio status and now-playing information."
  );
  const requests = await textChannel(
    "song-requests",
    "Tribulation Radio song requests."
  );
  const chat = await textChannel(
    "radio-chat",
    "Tribulation Radio community chat."
  );
  const panel = await textChannel(
    "radio-panel",
    "Official Tribulation Radio station control and information panel. Keep this channel dedicated to the station panel."
  );
  const voice = await voiceChannel("Tribulation Radio");

  config.categoryId = category.id;
  config.announcementChannelId = announcements.id;
  config.updatesChannelId = updates.id;
  config.statusChannelId = nowPlaying.id;
  config.requestChannelId = requests.id;
  config.chatChannelId = chat.id;
  config.panelChannelId = panel.id;
  config.voiceChannelId = voice.id;
  config.staffRoleId = role.id;
  config.save();

  await publishSetupPanel(interaction.client, config);

  const successMessage =
    "Tribulation Radio channels, voice channel, Radio Staff role, and station panel are ready.";

  if (setupWarnings.length) {
    return interaction.editReply(
      `${successMessage}\n\n⚠️ Setup completed with permission warnings. The updates channel may not be fully read-only. Check the bot's Manage Channels/Manage Roles permissions and channel/category overwrites.\n\n${setupWarnings.join("\n")}`
    );
  }

  return interaction.editReply(
    `${successMessage} The updates channel posting permissions were configured successfully.`
  );
}

module.exports = { data, execute };
