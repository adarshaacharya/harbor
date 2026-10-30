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
