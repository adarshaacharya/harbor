---
title: Install
description: Run it with Docker Compose on your own server.
sidebar:
  order: 1
---

You need a server with Docker (2 GB of memory is enough to start) and, for WhatsApp and the other channels, a public HTTPS address.

```bash
git clone <this repository> omnichannel && cd omnichannel
cp .env.example .env
# fill in the Required block: DATABASE_URL is set for Compose; make the three secrets with
#   openssl rand -base64 32
docker compose up -d --build
```

Compose starts five services: `db` (Postgres with pgvector), `app` (the web app and API on port 3000), `worker` (messages, AI replies, routines), and `sandbox` (the assistant's file jobs, on a private network). Database migrations run when the app starts.

## The first visit

Open `PUBLIC_URL`. A fresh install starts setup, and whoever creates the first account becomes the owner, so do it right after installing. To reserve the install for one person, set `OWNER_EMAIL` before the first visit. The server log also prints the setup address.

## Check it

**Settings → System** shows whether the database, worker, sandbox, file storage and email are working, and what to do when one isn't.

## Reach it from the internet while testing

Stores (WooCommerce webhooks) and channels (WhatsApp, Instagram, Messenger) call this app, so it needs a public address. To try that from your own computer without a server, use a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/):

```sh
brew install cloudflared            # or see Cloudflare's downloads page
cloudflared tunnel --url http://localhost:3000   # the server, where stores and channels call in
```

It prints an address like `https://random-words.trycloudflare.com`. In `.env`, set `PUBLIC_URL` to it and `TRUST_PROXY=true`, then restart. The address changes every time the tunnel starts, so reconnect your store afterwards to point its webhooks at the new one. For a lasting address, use a named Cloudflare Tunnel or a real server.
