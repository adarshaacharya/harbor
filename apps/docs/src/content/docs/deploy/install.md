---
title: Install
description: The one-command install, every option it takes, installing from the code, and running it on your own computer.
---

You need Docker with Compose. On a fresh Ubuntu server, Docker's own script installs both:

```bash
curl -fsSL https://get.docker.com | sh
```

## One command

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Use your own domain and email. Point the domain at the server first ([how](/deploy/domain-and-https/)). In a couple of minutes it:

1. Downloads the newest version into `~/harbor`.
2. Makes `~/harbor/.env` with fresh secrets, readable only by you.
3. Turns on HTTPS for your domain, with a certificate that renews itself.
4. Pulls the images and starts everything.
5. Prints the address to open.

Leave out `--url` or `--email` and it asks. It's safe to run again: your settings and secrets are kept.

Read the script first if you like: it's [scripts/install.sh](https://github.com/adarshaacharya/harbor/blob/main/scripts/install.sh) in the repository.

### Options

Add them after `sh -s --`.

| Option | Does |
| --- | --- |
| `--url shop.example.com` | Your address. A domain turns on HTTPS. An `http://` address skips it, for trying things out. |
| `--email you@example.com` | Only this email can create the owner account |
| `--dir /path` | Install somewhere other than `~/harbor` |
| `--version 2c143bb` | Install a particular version (a commit id) instead of the newest |
| `--no-start` | Prepare everything but don't start it |
| `--upgrade` | Back up, then move to the newest version. See [Upgrade and back up](/deploy/upgrade-and-backup/). |
| `--backup` | Save the database, files and `.env` to `~/harbor/backups` |
| `--restore` | Put the newest backup back. `--from <date>` for an older one, `--yes` to skip the question. |
| `--doctor` | Check each part and say what's wrong |

## The first visit

Open your address. A fresh install starts setup, and the first account becomes the owner.

So a stranger can't take it first, only the email given with `--email` can create that account. Without one, you need the setup link the installer prints. Lost it? It's in the logs:

```bash
cd ~/harbor && docker compose logs app | grep setup
```

Then paste an AI key in **Connect your AI**, and follow [Quick start](/start/quick-start/).

## What's in ~/harbor

| Path | What |
| --- | --- |
| `.env` | Your settings and secrets. **Copy it somewhere safe**: without its `ENCRYPTION_KEY`, saved AI keys and channel tokens can't be read. |
| `docker-compose.yml` | The services. Don't edit it; upgrades replace it. |
| `data/postgres` | The database |
| `data/uploads` | Photos and files, unless you [use a bucket](/deploy/storage/) |
| `data/caddy` | The HTTPS certificate |
| `backups` | What `--backup` saves |

| Service | Does |
| --- | --- |
| `app` | The web app and API, on port 3000 |
| `worker` | Receives and sends messages, runs the AI and routines |
| `db` | Postgres 17 with pgvector. Only the server itself can reach it. |
| `sandbox` | The assistant's spreadsheets, charts and PDFs. No internet, no keys. |
| `caddy` | HTTPS for your domain |

## Change a setting

Edit `~/harbor/.env`, then apply it:

```bash
cd ~/harbor && docker compose up -d
```

`docker compose restart` doesn't read `.env` again; `up -d` does. Every setting is in the [settings reference](/deploy/settings/). The app checks them when it starts and names anything missing.

## From the code

For changing Harbor, or building the images yourself:

```bash
git clone https://github.com/adarshaacharya/harbor.git && cd harbor
sh scripts/setup.sh           # makes .env with its secrets
docker compose up -d --build
```

Then set `PUBLIC_URL` in `.env` to the address people will open. For HTTPS, also set `DOMAIN`, `COMPOSE_PROFILES=https`, `APP_BIND=127.0.0.1` and `TRUST_PROXY=true`, as the installer does.

## On your own computer

The same one command works on a Mac, Windows (with WSL) or Linux computer with [Docker Desktop](https://docs.docker.com/desktop/). Use a local address:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url http://localhost:3000
```

The inbox, website chat and email work. WhatsApp, Instagram, Messenger and store webhooks need a public HTTPS address. A free Cloudflare quick tunnel gives your computer one for testing:

```bash
cloudflared tunnel --url http://localhost:3000
```

It prints an address like `https://random-words.trycloudflare.com`. Set `PUBLIC_URL` to it and `TRUST_PROXY=true` in `.env`, and apply. The address changes every time the tunnel starts; for a lasting one, see [Cloudflare Tunnel](/deploy/domain-and-https/#cloudflare-tunnel).

## Check it

**Settings → System** shows whether each part works and what to do when one doesn't. If the app won't open at all:

```bash
cd ~/harbor && docker compose ps                 # is everything running?
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --doctor
```

More in [Troubleshooting](/deploy/troubleshooting/).
