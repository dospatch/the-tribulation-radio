const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { requestEmbed } = require("../radio/embeds");

const data = new SlashCommandBuilder()
  .setName("request")
  .setDescription("Send a song request to Tribulation Radio.")
  .addStringOption(o => o.setName("song").setDescription("Song title and artist, or a supported direct audio link.")
    .setMinLength(3)
    .setMaxLength(300).setRequired(true));

async function execute(interaction, config, requestQueue) {
  const song = interaction.options.getString("song", true);
  if (requestQueue) {
    const eligibility = requestQueue.checkEligibility(interaction.user.id, song, Math.max(0, Number(config.requestCooldownSeconds ?? 60)) * 1000);
    if (!eligibility.allowed) {
      const message = eligibility.reason === "duplicate"
        ? "You already have this song waiting for staff approval. Request ID: `" + eligibility.requestId + "`."
        : "Please wait **" + eligibility.remainingSeconds + " seconds** before submitting another song request.";
      return interaction.reply({ content: "🎵 " + message, ephemeral: true });
    }
  }
  const request = requestQueue
    ? requestQueue.add({
        userId: interaction.user.id,
        username: interaction.user.username,
        song
      })
    : null;

  const embed = requestEmbed(interaction.user, song);

  const requestChannel = (config.requestChannelId
    ? interaction.guild.channels.cache.get(config.requestChannelId)
    : null) || interaction.guild.channels.cache.find(
    ch => ch.name === "song-requests" && ch.isTextBased()
  );

  if (requestChannel) {
    await requestChannel.send({
      embeds: [embed],
      content: request
        ? "**Request ID:** `" + request.id + "` • Status: 🟡 Pending staff approval"
        : undefined,
      components: request ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("radio_request_approve:" + request.id).setLabel("Approve").setEmoji("✅").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("radio_request_reject:" + request.id).setLabel("Reject").setEmoji("❌").setStyle(ButtonStyle.Danger)
      )] : []
    });
  }

  return interaction.reply({
    content: requestChannel ? "🎶 Your request has been submitted and is **pending approval**: " + song + (request ? "\nRequest ID: `" + request.id + "`" : "") : "Your request was received, but #song-requests could not be found.",
    ephemeral: true
  });
}

module.exports = { data, execute };
