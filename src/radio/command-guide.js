const { ChannelType, PermissionFlagsBits } = require("discord.js");

async function publishCommandGuide(guild, staffRole, botMember) {
  let informationCategory = guild.channels.cache.find(channel =>
    channel.type === ChannelType.GuildCategory &&
    channel.name.toLowerCase().replace(/[^a-z]/g, "").includes("information")
  );

  if (!informationCategory) {
    informationCategory = await guild.channels.create({
      name: "INFORMATION",
      type: ChannelType.GuildCategory,
      reason: "Create Tribulation Radio command guide category"
    });
  }

  let channel = guild.channels.cache.find(item =>
    item.parentId === informationCategory.id &&
    item.type === ChannelType.GuildText &&
    item.name === "how-to-use-the-commands"
  );

  if (!channel) {
    channel = await guild.channels.create({
      name: "how-to-use-the-commands",
      type: ChannelType.GuildText,
      parent: informationCategory.id,
      topic: "Simple step-by-step instructions for using Tribulation Radio commands.",
      permissionOverwrites: [
        { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads] },
        { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
        { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads] }
      ],
      reason: "Create Tribulation Radio command guide"
    });
  } else {
    await channel.setTopic("Simple step-by-step instructions for using Tribulation Radio commands.").catch(() => {});
    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      ViewChannel: true, SendMessages: false, SendMessagesInThreads: false
    }, { reason: "Keep command guide read-only for listeners" }).catch(() => {});
    await channel.permissionOverwrites.edit(staffRole, {
      ViewChannel: true, SendMessages: true
    }, { reason: "Allow Radio Staff to maintain command guide" }).catch(() => {});
    await channel.permissionOverwrites.edit(botMember, {
      ViewChannel: true, SendMessages: true, SendMessagesInThreads: true
    }, { reason: "Allow bot to publish command guide" }).catch(() => {});
  }

  const guideEmbed = {
    color: 0x7C3AED,
    title: "📘 TRIBULATION RADIO • HOW TO USE THE COMMANDS",
    description: "Welcome to Tribulation Radio! This guide explains the commands in plain, simple steps. Members can use listener commands; station controls are for Radio Staff and server managers.",
    fields: [
      { name: "🎶 1) REQUEST A SONG — /request song", value: "Type /request in Discord. In the song box, enter the song title and artist, or paste a supported direct audio link. Press Enter/Send. Your request appears in #song-requests with a yellow Pending Approval status. You do not need to post it a second time. Radio Staff will review it using the buttons on the request.", inline: false },
      { name: "📻 2) CHECK THE RADIO — /radio status", value: "Use /radio status to see whether the station is live, whether Discord voice is connected, whether the stream is configured, and the current volume. This command is safe for listeners.", inline: false },
      { name: "📥 3) VIEW REQUESTS — /radio requests and /radio queue", value: "Use /radio requests to see recent requests and their status (pending, approved, rejected, or played). Use /radio queue to see URL-based audio currently playing and what is waiting next.", inline: false },
      { name: "🩺 4) CHECK HEALTH — /radio diagnose", value: "Use /radio diagnose to check the bot, voice connection, audio player, station engine, stream, local music library, playback queue, and pending/approved song requests. If something looks offline, tell Radio Staff.", inline: false },
      { name: "🛡️ 5) STAFF: APPROVE OR REJECT REQUESTS", value: "Open #song-requests and find a request marked Pending Approval. Click Approve to approve it or Reject to decline it. Only Radio Staff, people with Manage Server, or Administrators can use these buttons. If the request is a supported audio URL, the bot validates it before adding it to playback. If it is a song title, the station needs a matching audio file in its music library to add it to rotation. The requester is notified when staff makes a decision.", inline: false },
      { name: "🎛️ 6) STAFF: STATION CONTROLS", value: "/radio start starts broadcasting. /radio stop stops it. /radio restart restarts it. /radio volume level changes volume from 0–100. /radio push song plays a station library file or supported link. /radio skip skips the current URL track. /radio pause and /radio resume pause/resume URL playback. /radio clear clears upcoming URL tracks. These controls require Radio Staff, Manage Server, or Administrator. Staff can also use /radio stream url to save a direct station stream link, then /radio start.", inline: false },
      { name: "📢 7) STAFF: ANNOUNCEMENTS AND SETUP", value: "/radio announce title message posts a station announcement. /radio update title message posts an official station update. /radio panel posts the station panel. /radio approve id and /radio reject id can moderate requests by their ID if button moderation is unavailable. /setup-radio creates or reuses station channels and sets up the station (server managers only). /help shows a quick command summary.", inline: false },
      { name: "🔊 8) LISTEN LIVE", value: "Join the Tribulation Radio voice channel to hear the station. Use #radio-chat for community conversation. Please keep song requests in #song-requests and wait for staff approval.", inline: false }
    ],
    footer: { text: "Tribulation Radio • Clear instructions for listeners and Radio Staff" },
    timestamp: new Date().toISOString()
  };

  const history = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const existing = history?.find(message =>
    message.author.id === botMember.id &&
    message.embeds?.some(embed => embed.title === guideEmbed.title)
  );
  if (existing) {
    await existing.edit({ embeds: [guideEmbed] });
  } else {
    const posted = await channel.send({ embeds: [guideEmbed] });
    await posted.pin().catch(() => {});
  }

  return channel;
}

module.exports = { publishCommandGuide };
