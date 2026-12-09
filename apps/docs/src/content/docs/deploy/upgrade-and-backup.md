---
title: Upgrade and back up
description: Moving to a new version, backups on a schedule and off the server, restoring, moving servers and changing the encryption key.
---

## Upgrade

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --upgrade
```

It backs up first, downloads the newest version and restarts. The shop is offline for under a minute. Database changes apply as the app starts. If a new version needs a setting you don't have, the app refuses to start and names it.

To go back to an earlier version, add `--version` with its commit id from GitHub: `--upgrade --version 2c143bb`.

Installed from the code:

```bash
git pull && docker compose up -d --build
```

On Render, Railway and Fly.io, redeploy from the platform (on Fly, `fly deploy`).

## Back up

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --backup
```

It saves two files to `~/harbor/backups`, readable only by you:

| File | Holds |
| --- | --- |
| `database-<date>.sql.gz` | The whole database: customers, chats, orders, settings |
| `files-<date>.tar.gz` | Uploaded photos and files, and `.env` |

Files kept in a [storage bucket](/deploy/storage/) aren't in it. Your bucket provider keeps those.

### Every night

Nothing backs up on its own until you schedule it. Save the script once, then add a nightly job:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh -o ~/harbor/install.sh
crontab -e
```

Add this line, which backs up at 3:00 every night and keeps the last 14:

```
0 3 * * * sh ~/harbor/install.sh --backup >> ~/harbor/backups/cron.log 2>&1 && ls -t ~/harbor/backups/database-* | tail -n +15 | xargs -r rm && ls -t ~/harbor/backups/files-* | tail -n +15 | xargs -r rm
```

### Off the server

A backup on the same server is lost with the server. Copy the `backups` folder somewhere else. From your own computer:

```bash
scp -r root@203.0.113.5:harbor/backups ./harbor-backups
```

Or have the server copy it to a storage bucket every night with [rclone](https://rclone.org), which works with R2, S3, B2 and most others.

Many providers also take whole-server snapshots for a small fee (Hetzner Backups, DigitalOcean Backups, Lightsail snapshots). They're a good second copy.

## Restore

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --restore
```

It puts back the newest backup: the database as it was, and the uploaded files. Everything since that backup is lost, so it asks you to type `yes` first. For an older one, add `--from` with its date: `--restore --from 2026-12-01-151540`.

It doesn't change `.env`. When the backup came from another server, copy that server's `.env` first (below).

## Move to a new server

1. Install on the new server with the one command, using the same domain.
2. Copy the old `~/harbor/.env` over the new one, and the old `backups` folder into `~/harbor`.
3. Run `cd ~/harbor && docker compose up -d`.
4. Restore with `--restore`.
5. Point the domain's A record at the new server.

The old `.env` matters: it holds the key that unlocks the saved AI keys and channel tokens in the backup.

## Keep logs from filling the disk

Docker keeps every log line by default. Cap them once per server in `/etc/docker/daemon.json`:

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
```

Then restart Docker and the app:

```bash
sudo systemctl restart docker && cd ~/harbor && docker compose up -d --force-recreate
```

## Change the encryption key

The tool that re-encrypts saved keys isn't in the images, so run it from a copy of the code on the server (Node 24 and pnpm), with `DATABASE_URL` in its `.env` pointing at the database.

1. Put the current key in `ENCRYPTION_KEYS_OLD` and a new one in `ENCRYPTION_KEY` (`openssl rand -base64 32`), in both `.env` files.
2. Apply with `docker compose up -d`, then run `pnpm --filter @harbor/db secrets:rotate` from the code.
3. Remove the old key from `ENCRYPTION_KEYS_OLD` and apply again.
