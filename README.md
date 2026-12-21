![The Tribulation Kidz — Tribulation Radio](website/tribulation-radio-logo.svg)

# 📻 Tribulation Radio Discord Bot

Tribulation Radio is a 24/7 Discord radio station built for Discord voice playback with FFmpeg, automatic reconnects, station automation, song requests, persistent configuration, and a secure web dashboard.

## Current Features

- 24/7 Discord voice playback
- Automatic playback of links posted in the configured radio chat
- FIFO queue: links submitted during playback are queued
- URL queue controls: `/radio queue`, `/radio skip`, `/radio clear`, `/radio pause`, `/radio resume`
- yt-dlp-based audio extraction for supported public URLs
- Server-deafened radio bot that can still transmit/play audio
- FFmpeg stream handling with automatic reconnects
- Built-in station music library
- Station IDs and announcement priority playback
- Song request queue and approval controls
- Persistent station configuration
- Editable Discord station panel
- Secure web dashboard for station settings
- Automatic station startup when music is available
- Health/status endpoints
- Node.js 22.12+ support

## Discord Commands

- `/setup-radio`
- `/radio start`
- `/radio stop`
- `/radio restart`
- `/radio status`
- `/radio volume`
- `/radio stream`
- `/radio announce`
- `/radio maintenance`
- `/radio panel`
- `/radio requests`
- `/radio history`
- `/radio queue`
- `/radio skip`
- `/radio clear`
- `/radio pause`
- `/radio resume`
- `/radio approve`
- `/radio reject`
- `/request`

## Music Library

Place station audio files in:

```
music/
```

Supported formats include MP3, WAV, OGG, M4A, FLAC, and AAC.

Station IDs belong in:

```
station-ids/
```

Station announcements belong in:

```
announcements/
```

The station watches these folders for changes and refreshes the library automatically.

See [music/README.md](music/README.md) for the recommended audio workflow.

## Radio Playback

The Discord voice connection uses server deafening so the bot does not listen to Discord voice audio while it continues broadcasting the radio station.

The radio player also reconnects automatically when FFmpeg, the stream, or the Discord voice connection drops.

## Live Station Status

- **Website status dashboard:** [Open live status](https://the-tribulation-radio.vercel.app/status.html)
- **Render status service:** [Open dashboard directly](https://tribulation-radio-status-w5wu.onrender.com/)

The dashboard reports host availability, broadcast status, Discord voice connection, library track count, volume, pending requests, listeners, and last host check. It refreshes every 30 seconds and distinguishes fresh status from cached/last-known status.

## Dashboard

The web dashboard can manage:

- Station name
- Station panel title and message
- Announcement channel
- Now Playing channel
- Song request channel
- Radio chat channel
- Voice channel
- Radio Staff role
- Volume

Set the dashboard password through the hosting provider's environment variables. Never commit the dashboard password or Discord token to GitHub.

## Environment Variables

Required:

- `DISCORD_TOKEN`
- `CLIENT_ID`
- `GUILD_ID`
- `RADIO_NAME`
- `RADIO_VOLUME`
- `RADIO_STREAM_URL`

Optional station/channel configuration can also be supplied through environment variables.

### Deployment and release announcements

- `DEPLOYMENT_ANNOUNCEMENTS_ENABLED=true` posts an automated startup/deployment report to `RADIO_UPDATES_CHANNEL_ID`.
- `DEPLOYMENT_FAILURE_ALERTS_ENABLED=true` reports startup and runtime failures to the updates channel when the bot is connected to Discord.
- `RELEASE_ANNOUNCEMENTS_ENABLED=true` enables one-time release announcements. Set `RELEASE_VERSION` and `RELEASE_NOTES`; a version is posted to the community announcement channel once and is remembered in `data/config.json`.
- `MAINTENANCE_ANNOUNCEMENTS_ENABLED=true` enables the staff-only `/radio maintenance` command, which posts a service notice to the community announcement channel.
- `PROJECT_NAME` controls the project label used in automated reports.

The bot's automated startup report confirms that the Discord bot has connected; it does not guarantee that the external hosting provider has completed every deployment step. Host-side build failures that prevent the process from starting must be monitored by the hosting provider or its deployment integration.

## Local Development

Requires Node.js 22.12 or newer.

```bash
npm install
npm run deploy
npm run check
npm test
npm start
```

The real Discord token must be entered only through environment variables and must never be committed to GitHub.

## URL Requests

Members can post supported HTTP/HTTPS music or media URLs in the configured `#radio-chat` channel (or the configured request channel if radio chat is unset). The bot starts the first link and adds later links to a FIFO queue. Links are processed with yt-dlp; provider restrictions, region locks, age restrictions, DRM, and unsupported websites may prevent playback. Use only links you have permission to play/rebroadcast.

**Discord Developer Portal requirement:** enable the privileged **Message Content Intent** for the bot under Bot → Privileged Gateway Intents. The bot needs permission to read messages and send replies in the configured link-request channel, and connect/speak in the configured voice channel.

Queue controls are staff-protected: `/radio skip`, `/radio clear`, `/radio pause`, and `/radio resume`. Upcoming URL requests are saved and restored after restart when the host preserves the `data/` directory.


## Recently Played History

The bot records the latest 50 tracks across the local station, live stream metadata, and listener/DJ URL playback. Use `/radio history` to view the 10 most recent entries. History is stored in `data/play-history.json`, written atomically, and excluded from Git.

## Persistent Now Playing Panels

The configured status channel and voice-channel text chat each keep one editable Now Playing message. Local station tracks, live stream metadata, and listener/DJ URL queue tracks update the saved message instead of posting a new message every time. If a saved message is deleted, the bot creates a replacement and remembers its new message ID.

## Song Request Protection

- Each listener may submit one request per 60 seconds by default.
- Set `RADIO_REQUEST_COOLDOWN_SECONDS` to change the cooldown (0 disables it).
- Duplicate pending requests from the same listener are blocked.
- Staff approval and rejection remain in place.
- Runtime request records are stored in `data/requests.json` and are ignored by Git so member request history and IDs are not committed.

## Persistent Playback Queue

Upcoming URL/link requests are saved in `data/playback-queue.json` and restored after a bot process restart. The currently playing track is not resumed; the bot starts with the next pending item. Saved links are rechecked by the URL safety validator before playback, and invalid or unsupported entries are discarded. The queue is capped at 250 restored items.

**Hosting requirement:** this feature needs the `data/` directory to survive normal restarts and deployments. Bot-Hosting's documentation says files written by the app on the server, including JSON stores, remain in place on every normal deploy, and deployment files are included in its backups. Avoid reinstalling the deployment or switching its service type without backing up first, because a reinstall can delete its files. Other hosts must provide persistent filesystem storage. See [Bot-Hosting deployment files](https://bot-hosting.net/docs/developer/cli) and [backup documentation](https://bot-hosting.net/docs/infrastructure/backups-and-data-safety).
