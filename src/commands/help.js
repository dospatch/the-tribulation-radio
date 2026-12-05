const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");

const data = new SlashCommandBuilder()
  .setName("help")
  .setDescription("Show Tribulation Radio commands and how to use the station.");

async function execute(interaction) {
  const embed = new EmbedBuilder()
    .setColor(0x7C3AED)
    .setTitle("📻 TRIBULATION RADIO • HELP")
    .setDescription("Here are the available station commands. Staff-only controls require Administrator, Manage Server, or the Radio Staff role. For a simple step-by-step walkthrough, read **#how-to-use-the-commands**.")
    .addFields(
      { name: "🎶 Listener commands", value: "`/request song` — submit a song request\n`/radio status` — view station status\n`/radio requests` — view request queue\n`/radio queue` — view URL playback queue\n`/radio diagnose` — inspect voice and playback health" },
      { name: "🎛️ Radio Staff controls", value: "`/radio start` — start broadcast\n`/radio stop` — stop broadcast\n`/radio restart` — restart station\n`/radio push song` — play a library file or supported HTTPS link\n`/radio skip` — skip current URL track\n`/radio pause` and `/radio resume` — control URL playback\n`/radio clear` — clear upcoming URL queue\n`/radio volume level` — set volume" },
      { name: "📢 Station management", value: "`/radio panel` — post station panel\n`/radio announce title message` — announce to listeners\n`/radio update title message` — post station update\n`/radio stream url` — configure stream URL\nApprove or reject pending songs with the buttons in **#song-requests**; `/radio approve id` / `/radio reject id` are also available\n`/setup-radio` — prepare radio channels and panel" }
    )
    .setFooter({ text: "Tribulation Radio • Broadcasting 24/7" });

  return interaction.reply({ embeds: [embed], ephemeral: true });
}

module.exports = { data, execute };
