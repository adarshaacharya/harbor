---
title: Install
description: Run it with Docker on your own server.
sidebar:
  order: 1
---

You need a server with Docker (2 GB of memory is enough to start) and, for WhatsApp and the other channels, a public HTTPS address.

## One command

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh
```

It downloads the newest version into `~/omnichannel`, makes `.env` with its secrets, asks for your address and your email, starts everything and prints the address to open. Give it a domain that points to the server (`--url shop.example.com`) and HTTPS is set up by itself. It is safe to run again, and you can read the script before running it. [Put it on a server](/self-host/server/) walks through renting a server and pointing a domain at it, and [Hosted platforms](/self-host/hosted/) covers Render, Railway and Fly.io.

## From the code

```bash
git clone <this repository> omnichannel && cd omnichannel
sh scripts/setup.sh    # makes .env with its secrets
docker compose up -d --build
```

Then set `PUBLIC_URL` in `.env` to the address people will open, and keep a copy of `.env` somewhere safe: without its `ENCRYPTION_KEY`, saved keys and tokens can't be read.

Compose starts five services: `db` (Postgres with pgvector), `app` (the web app and API on port 3000), `worker` (messages, AI replies, routines), and `sandbox` (the assistant's file jobs, on a private network). Database migrations run when the app starts.

## The first visit

Open `PUBLIC_URL`. A fresh install starts setup, and the first account becomes the owner. So a stranger can't take it first:

- With `OWNER_EMAIL` set (the installer asks for it), only that email can create the owner account.
- Without it, you need the setup link. The server prints it when it starts: `docker compose logs app`.

## Check it

**Settings → System** shows whether the database, worker, sandbox, file storage, email and your address are working, and what to do when one isn't. When the app itself won't open, the same list from the command line:

```bash
docker compose exec app node apps/server/dist/doctor.js
```

Hosts can watch `/ready`, which answers once the database is reachable.

## Reach it from the internet while testing

Stores (WooCommerce webhooks) and channels (WhatsApp, Instagram, Messenger) call this app, so it needs a public address. To try that from your own computer without a server, use a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/):

```sh
brew install cloudflared            # or see Cloudflare's downloads page
cloudflared tunnel --url http://localhost:3000   # the server, where stores and channels call in
```

It prints an address like `https://random-words.trycloudflare.com`. In `.env`, set `PUBLIC_URL` to it and `TRUST_PROXY=true`, then restart. The address changes every time the tunnel starts, so reconnect your store afterwards to point its webhooks at the new one. For a lasting address, use a named Cloudflare Tunnel or a real server.
