# Discord release notifications

The workflow `.github/workflows/discord-github-updates.yml` validates JavaScript files, publishes a versioned GitHub release, and posts the release summary to Discord.

## Recommended GitHub Actions secrets

Create these under **GitHub → dospatch/the-tribulation-radio → Settings → Secrets and variables → Actions**:

- `DISCORD_ANNOUNCEMENTS_WEBHOOK_URL` — webhook URL created in the Discord announcements channel (channel ID configured as `1555821146925178971`).
- `DISCORD_UPDATES_WEBHOOK_URL` — webhook URL created in the Discord updates channel (channel ID configured as `1578642625852874752`).
- `DISCORD_ROLE_ID` — optional role ID to mention in release announcements. Current configured role: `998604126004977775`.

The old `DISCORD_WEBHOOK_URL` secret remains supported as a fallback if neither channel-specific webhook is configured. Do not paste webhook URLs or bot tokens into source files, commits, issues, or chat.

## Create each Discord webhook

For each target channel, open **Edit Channel → Integrations → Webhooks → New Webhook**, choose the correct channel, copy its webhook URL, and save that URL only as the matching GitHub Actions secret above. A webhook URL is a credential; anyone who obtains it can post to that channel.

If the two channel-specific secrets are set, the workflow posts to both channels. If only the legacy secret is set, it posts to that one configured webhook.

## What is reported

- A successful JavaScript syntax validation and GitHub release, including version, commit, branch, author, and release notes.
- A failed validation/release/announcement workflow, including a link to the GitHub Actions run.
- Manual workflow runs are available from the repository's **Actions** tab.

## Important deployment distinction

A GitHub push or release is not proof that Bot-Hosting.net has finished deploying or that the Discord bot is online. This workflow reports source-release automation accurately. True hosting deployment success/failure notifications require a supported deployment webhook or API from the hosting provider; do not label a GitHub release as a confirmed live deployment.
