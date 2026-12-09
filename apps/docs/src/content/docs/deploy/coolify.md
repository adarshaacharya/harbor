---
title: Coolify
description: Run Harbor on your server through Coolify, with its dashboard handling the domain, HTTPS, secrets and updates.
---

[Coolify](https://coolify.io) is a free, open-source dashboard for running apps on your own server. If you already use it, Harbor fits in as one Docker Compose resource, and Coolify makes the secrets for you. If you don't, [the one-command install](/deploy/server/) is simpler.

Like the [hosted platforms](/deploy/hosted/), this runs the app and worker as one service with a database. The assistant's sandbox isn't included, so it can't make spreadsheets, charts or PDFs; everything else works.

## 1. Install Coolify

On a fresh Ubuntu server with **4 GB of memory**: Coolify needs 2 GB itself, Harbor another 2. As root:

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
```

Open `http://<server IP>:8000` and create your Coolify admin account. Keep ports 80 and 443 open for HTTPS.

Point your domain at the server: an **A record** for `shop` with the server's IP. See [Domain and HTTPS](/deploy/domain-and-https/#point-the-domain-at-the-server).

## 2. Create the resource

Open a project, then **+ New → Docker Compose Empty**, and paste:

```yaml
services:
  harbor:
    image: ghcr.io/adarshaacharya/harbor:latest
    command: ["node", "apps/standalone/dist/index.js"]
    environment:
      - SERVICE_URL_HARBOR_3000
      - PUBLIC_URL=${PUBLIC_URL:?}
      - OWNER_EMAIL=${OWNER_EMAIL:?}
      - DATABASE_URL=postgres://harbor:${SERVICE_PASSWORD_POSTGRES}@db:5432/harbor
      - BETTER_AUTH_SECRET=${SERVICE_PASSWORD_64_AUTH}
      - ENCRYPTION_KEY=${SERVICE_REALBASE64_32_ENCRYPTION}
      - TRUST_PROXY=true
      - UPLOAD_DIR=/app/data/uploads
    volumes:
      - uploads:/app/data/uploads
    depends_on:
      db:
        condition: service_healthy

  db:
    image: pgvector/pgvector:pg17
    environment:
      - POSTGRES_USER=harbor
      - POSTGRES_PASSWORD=${SERVICE_PASSWORD_POSTGRES}
      - POSTGRES_DB=harbor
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

The `SERVICE_…` names are Coolify's: it fills each with a new random secret on the first deploy and keeps it after.

## 3. Add the domain

Under **Domains**, for the `harbor` service, enter `https://shop.example.com:3000`. The `:3000` tells Coolify which port inside the app to send traffic to; visitors use plain `https://shop.example.com`. Coolify gets the certificate itself.

## 4. Fill in two settings

In **Environment Variables**, Coolify asks for the two it can't make:

| Name | Value |
| --- | --- |
| `PUBLIC_URL` | `https://shop.example.com` |
| `OWNER_EMAIL` | Your email. Only it can create the owner account. |

Copy `SERVICE_REALBASE64_32_ENCRYPTION` from the same list and keep it somewhere safe: without it, saved AI keys and channel tokens can't be read.

## 5. Deploy

Click **Deploy**. When it's done, open `https://shop.example.com` and create your account with that email. **Settings → System** shows what's working.

## Keep it running

- **Update:** **Pull latest and restart** gets the newest version. Database changes apply as it starts.
- **Back up:** on the server, find Harbor's database container with `docker ps --filter ancestor=pgvector/pgvector:pg17`, then save it and copy the file off the server:

  ```bash
  docker exec <container name> pg_dump -U harbor harbor | gzip > harbor-$(date +%F).sql.gz
  ```
- **Email and files:** add the [email](/deploy/email/) and [storage](/deploy/storage/) settings to the `environment` list, like `- SMTP_URL=${SMTP_URL}`, fill them in under **Environment Variables**, and deploy.
