# Tribulation Radio Website

This folder contains the static website intended for Cloudflare Pages.

## Cloudflare Pages settings

Connect the GitHub repository `dospatch/the-tribulation-radio` and configure:

- **Production branch:** `main`
- **Framework preset:** `None`
- **Build command:** leave empty (or use `exit 0` if the dashboard requires a command)
- **Build output directory:** `website`
- **Root directory:** leave blank / repository root

The site entry file is `website/index.html`.

## Items to connect before launch

- Replace the Discord community invite placeholder with the official invite URL.
- Connect a real public radio stream URL to the web player. The current page is a polished landing page and does not stream audio yet.
- Add station status integration once the persistent bot host and its status endpoint are configured.

## Discord voice bot hosting

Cloudflare Pages hosts the static site. Cloudflare Workers/Pages Functions are not a drop-in persistent Node.js host for a Discord voice bot, which requires Discord voice networking and a persistent runtime. Keep the bot on a compatible always-on Node host and connect the website to its public status/stream endpoints.
