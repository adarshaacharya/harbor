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

It backs up first, then moves to the newest release. Installed from the code:

```bash
git pull
docker compose up -d --build
```

Migrations run when the app starts. Read the release notes first for anything that needs a new setting; the app refuses to start and names it if one is missing.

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

## Change the encryption key

1. Put the current key in `ENCRYPTION_KEYS_OLD` and a new one in `ENCRYPTION_KEY`.
2. Restart, then run `pnpm --filter @omni/db secrets:rotate`.
3. Remove the old key from `ENCRYPTION_KEYS_OLD`.
