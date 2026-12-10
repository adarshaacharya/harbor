---
title: Deployment
sidebar:
  label: Overview
description: Run Harbor on your own server or a hosted platform, from picking a host to a working shop with HTTPS, email and backups.
---

Harbor is one Docker app with its own database. It runs anywhere Docker does, and nothing else is required: no paid service, no outside account.

Just want to try it? [Run it locally](/deploy/local/) with one command.

## Pick where to run it

| Where | Cost a month | Effort | Good for |
| --- | --- | --- | --- |
| **[Run locally](/deploy/local/)** (your own computer) | Free | One command | Trying it out. Turn the computer off and the shop goes quiet. |
| **[Your own server](/deploy/server/)** (a VPS) | About $5 to $12 | One command after the server is made | Most shops. Cheapest, and everything works, including the assistant's files. |
| **[Hosted platform](/deploy/hosted/)** (Render, Railway, Fly.io) | More than a server | Clicks, no server to look after | Shops that don't want a server. The assistant can't make files there. |

Step-by-step guides for popular servers: **[Hetzner](/deploy/hetzner/)**, **[DigitalOcean](/deploy/digitalocean/)** and **[AWS](/deploy/aws/)**. Any other provider follows [the general guide](/deploy/server/). Already use a server dashboard? See [Dokploy](/deploy/dokploy/) or [Coolify](/deploy/coolify/).

Cloudflare can't run Harbor itself, but it can handle your domain and reach a server at home. See [Domain and HTTPS](/deploy/domain-and-https/).

## What you need

- **A server with 2 GB of memory**, running Ubuntu 24.04 or another Linux with Docker. Intel and ARM both work.
- **A domain**, like `shop.example.com`. WhatsApp, Instagram and Messenger only reach HTTPS addresses, and HTTPS needs a domain.
- **An AI key** from any provider, pasted into the app after install. See [AI models and costs](/team/ai-models/).

## From start to finish

1. **[Get a server](/deploy/server/)** and point your domain at it.
2. **[Install](/deploy/install/)** with one command. HTTPS is set up by itself.
3. **Open your address** and create the owner account.
4. **[Set up email](/deploy/email/)** so invites and password resets go out. Optional, but you'll want it.
5. **[Move files to storage](/deploy/storage/)** if your disk is small or your host wipes it. Optional.
6. **[Back up](/deploy/upgrade-and-backup/)** on a schedule, and copy backups off the server.
7. **[Lock it down](/deploy/security/)**: firewall, SSH keys, updates.

Then connect your channels from the app. Start with [Channels](/channels/overview/).
