---
title: Dokploy
description: Run Harbor on your server through Dokploy, with its dashboard handling the domain, HTTPS, updates and backups.
---

[Dokploy](https://dokploy.com) is a free, open-source dashboard for running apps on your own server. If you already use it, Harbor fits in as one Compose service. If you don't, [the one-command install](/deploy/server/) is simpler.

Like the [hosted platforms](/deploy/hosted/), this runs the app and worker as one service with a database. The assistant's sandbox isn't included, so it can't make spreadsheets, charts or PDFs; everything else works.

## 1. Install Dokploy

On a fresh Ubuntu server with **4 GB of memory**: Dokploy needs 2 GB itself, Harbor another 2. Ports 80, 443 and 3000 must be free.

```bash
curl -sSL https://dokploy.com/install.sh | sh
```

Open `http://<server IP>:3000` and create your Dokploy admin account.

Point your domain at the server: an **A record** for `shop` with the server's IP. See [Domain and HTTPS](/deploy/domain-and-https/#point-the-domain-at-the-server).

## 2. Create the service

**Create Project**, open it, then **Create Service → Compose**. Choose **Docker Compose**, and for the source choose **Raw**. Paste:

```yaml
services:
  harbor:
    image: ghcr.io/adarshaacharya/harbor:latest
    pull_policy: always
    command: ["node", "apps/standalone/dist/index.js"]
    restart: unless-stopped
    expose:
      - 3000
    environment:
      DATABASE_URL: postgres://harbor:${DB_PASSWORD}@db:5432/harbor
      PUBLIC_URL: ${PUBLIC_URL}
      BETTER_AUTH_SECRET: ${BETTER_AUTH_SECRET}
      ENCRYPTION_KEY: ${ENCRYPTION_KEY}
      OWNER_EMAIL: ${OWNER_EMAIL}
      TRUST_PROXY: "true"
      UPLOAD_DIR: /app/data/uploads
    volumes:
      - uploads:/app/data/uploads
    depends_on:
      db:
        condition: service_healthy

  db:
    image: pgvector/pgvector:pg17
    restart: unless-stopped
    environment:
      POSTGRES_USER: harbor
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_DB: harbor
    volumes:
      - db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U harbor -d harbor"]
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  uploads:
  db:
```

Turn on **Isolated Deployments** in the service's settings, so its `db` can't clash with another app's.

## 3. Add the settings

Make three secrets on your computer:

```bash
openssl rand -base64 32   # run it three times
```

In the **Environment** tab:

```bash
PUBLIC_URL=https://shop.example.com
OWNER_EMAIL=you@example.com
DB_PASSWORD=<first secret>
BETTER_AUTH_SECRET=<second secret>
ENCRYPTION_KEY=<third secret>
```

Only `OWNER_EMAIL` can create the owner account. Keep a copy of `ENCRYPTION_KEY` somewhere safe: without it, saved AI keys and channel tokens can't be read.

## 4. Add the domain

**Domains → Add Domain**: service `harbor`, host `shop.example.com`, container port `3000`, **HTTPS** on with **Let's Encrypt**.

## 5. Deploy

Click **Deploy**. When it's done, open `https://shop.example.com` and create your account with that email. **Settings → System** shows what's working.

## Keep it running

- **Update:** click **Deploy** again. It pulls the newest image, and database changes apply as it starts.
- **Back up:** **Volume Backups** saves the `db` and `uploads` volumes to a storage bucket on a schedule. Turn on **Turn off Container** for `db`, so Postgres is saved in a steady state.
- **Email and files:** add the [email](/deploy/email/) and [storage](/deploy/storage/) settings to the **Environment** tab, and add each to the `environment` list in the compose file as `SMTP_URL: ${SMTP_URL}`. Then deploy.
