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

  await updates.permissionOverwrites.edit(guild.roles.everyone, {
    ViewChannel: true,
    SendMessages: false,
    SendMessagesInThreads: false
  }, { reason: "Make radio updates public and read-only for members" });

  await updates.permissionOverwrites.edit(role, {
    ViewChannel: true,
    SendMessages: true,
    SendMessagesInThreads: true
  }, { reason: "Allow Radio Staff to publish radio updates" });

  if (guild.members.me) {
    await updates.permissionOverwrites.edit(guild.members.me, {
      ViewChannel: true,
      SendMessages: true,
      SendMessagesInThreads: true,
      EmbedLinks: true,
      AttachFiles: true,
      MentionEveryone: true
    }, { reason: "Allow Tribulation Radio bot to publish updates and role pings" });
  }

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
  const voice = await voiceChannel("Tribulation Radio");

  config.categoryId = category.id;
  config.announcementChannelId = announcements.id;
  config.updatesChannelId = updates.id;
  config.statusChannelId = nowPlaying.id;
  config.requestChannelId = requests.id;
  config.chatChannelId = chat.id;
  config.voiceChannelId = voice.id;
  config.staffRoleId = role.id;
  config.save();

  await publishSetupPanel(interaction.client, config);

  return interaction.editReply(
    "Tribulation Radio channels, public read-only radio-updates channel, voice channel, Radio Staff role, and station panel are ready."
  );
}

module.exports = { data, execute };
