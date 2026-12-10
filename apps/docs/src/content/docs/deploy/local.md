---
title: Run locally
description: Try Harbor on your own Mac, Windows or Linux computer with Docker Desktop.
---

The quickest way to try it. It costs nothing but the AI you use, and the shop goes quiet when the computer is off or asleep. To keep it running for real customers, [put it on a server](/deploy/server/).

Want to change the code instead? See [Run it locally](/developers/run-locally/) for developers.

## What you need

- **[Docker Desktop](https://docs.docker.com/desktop/)** on a Mac, Windows or Linux. On Windows, turn on WSL 2 when Docker asks, and run the commands below in an Ubuntu (WSL) terminal.
- **About 2 GB of free memory.**
- **An AI key** from any provider. See [AI models and costs](/team/ai-models/).

## 1. Start Docker

Open Docker Desktop and wait until it says it's running. Check it from a terminal:

```bash
docker compose version
```

## 2. Install

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url http://localhost:3000 --email you@example.com
```

Use your own email. It installs into `~/harbor`, makes the secrets, downloads the app and starts it. The first time takes a few minutes. An `http://` address skips HTTPS, which a computer doesn't need.

## 3. Open it

Go to `http://localhost:3000` and create the owner account with the same email. Then paste your AI key in **Connect your AI**, and follow [Quick start](/start/quick-start/).

The inbox, website chat and email work straight away.

## Stop and start

```bash
cd ~/harbor && docker compose stop     # stop it
cd ~/harbor && docker compose up -d    # start it again
```

Left running, it starts again by itself whenever Docker Desktop does. Your shop's data stays in `~/harbor` either way.

## Reach it from the internet

WhatsApp, Instagram, Messenger and store webhooks need a public HTTPS address. A free Cloudflare quick tunnel gives your computer one for testing.

1. Install `cloudflared`. On a Mac: `brew install cloudflared`. Elsewhere, from [its releases](https://github.com/cloudflare/cloudflared/releases).
2. Start the tunnel and leave it running:

   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```

3. It prints an address like `https://random-words.trycloudflare.com`. In `~/harbor/.env`, set `PUBLIC_URL` to it and `TRUST_PROXY=true`.
4. Apply it: `cd ~/harbor && docker compose up -d`, then open the new address.

The address changes every time the tunnel starts, so channels need connecting again. For one that lasts, see [Cloudflare Tunnel](/deploy/domain-and-https/#cloudflare-tunnel).

## Upgrade and back up

The same as on a server: `--upgrade`, `--backup` and `--restore`. See [Upgrade and back up](/deploy/upgrade-and-backup/).

## Remove it

This deletes the shop and everything in it:

```bash
cd ~/harbor && docker compose down && cd ~ && rm -rf ~/harbor
```

## Something wrong?

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --doctor
```

It checks each part and says what to fix. More in [Troubleshooting](/deploy/troubleshooting/).
