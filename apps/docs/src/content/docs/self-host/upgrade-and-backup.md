---
title: Upgrade and back up
description: Updating to a new version, backups, and changing the encryption key.
sidebar:
  order: 5
---

## Upgrade

Installed with the one command:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --upgrade
```

It backs up first, then moves to the newest version. To go back to an earlier one, add `--version` with its commit id from GitHub, e.g. `--upgrade --version 2c143bb`. Installed from the code:

```bash
git pull
docker compose up -d --build
```

Migrations run when the app starts. If a new version needs a new setting, the app refuses to start and names it.

## Back up

Two things hold everything: the database and the files.

```bash
sh scripts/install.sh --backup --dir .    # the database, the files and .env, into backups/
```

Or only the database, by hand:

```bash
docker compose exec db pg_dump -U omni omni > backup.sql
```

Files are in `data/uploads` (or your bucket). Keep `.env` somewhere safe too: without `ENCRYPTION_KEY`, the saved AI keys and channel tokens in a backup can't be read.

## Restore

Installed with the one command:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --restore
```

It puts the newest backup back: the database as it was, and the uploaded files. Everything added since that backup is lost, so it asks first. For an older backup, add `--from` with its date, e.g. `--from 2026-12-01-151540`.

**Moving to a new server:** install there first with the one command, copy your old `.env` over the new one and your `backups` folder into `~/omnichannel`, run `docker compose up -d`, then restore. The old `.env` matters: it holds the key that unlocks the saved keys and tokens in the backup.

## Change the encryption key

1. Put the current key in `ENCRYPTION_KEYS_OLD` and a new one in `ENCRYPTION_KEY`.
2. Restart, then run `pnpm --filter @omni/db secrets:rotate`.
3. Remove the old key from `ENCRYPTION_KEYS_OLD`.
