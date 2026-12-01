---
title: Hosted platforms
description: Run it on Render, Railway or Fly.io instead of your own server.
sidebar:
  order: 3
---

On these platforms the web app and the worker run together as one service, with a database and a small disk for uploaded files. The assistant's sandbox (spreadsheets, charts, PDFs) isn't included; everything else works. A [rented server](/self-host/server/) costs less and includes the sandbox.

Each platform gives the service an HTTPS address, and the app uses it by itself, so there is no `PUBLIC_URL` to set unless you add your own domain.

## Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/adarshaacharya/omnichannel)

1. Click the button and sign in to Render.
2. Type your email for `OWNER_EMAIL`. Only that email can create the owner account.
3. Click **Apply**. Render builds the app, creates the database and makes the secrets.
4. Open the service's address and create your account with that email.

It uses Render's smallest paid plans for the service and the database, plus a 1 GB disk: uploaded files need a disk, which the free plan doesn't have, and Render deletes a free database after 30 days.

## Railway

Railway has no deploy file to click from; set it up once in its dashboard:

1. **New project** → **Deploy a template** → search **pgvector** and deploy it. This is Postgres with the search extension the app needs; Railway's standard Postgres doesn't have it.
2. In the same project, **New** → **GitHub repo** → this repository.
3. In the new service's **Settings**:
   - Dockerfile path: `docker/Dockerfile`
   - Start command: `node apps/standalone/dist/index.js`
   - Healthcheck path: `/ready`
   - **Networking** → **Generate domain**
4. Right-click the service → **Attach volume**, mounted at `/app/data/uploads`.
5. In **Variables**, add:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | `${{pgvector.DATABASE_URL}}` |
   | `BETTER_AUTH_SECRET` | 32 random bytes in base64: `openssl rand -base64 32` |
   | `ENCRYPTION_KEY` | another one, made the same way |
   | `OWNER_EMAIL` | your email |
   | `TRUST_PROXY` | `true` |
   | `UPLOAD_DIR` | `/app/data/uploads` |

6. Deploy, open the generated domain and create your account with that email.

Keep a copy of `ENCRYPTION_KEY` somewhere safe: without it, saved AI keys and channel tokens can't be read.

## Fly.io

With the [Fly command line](https://fly.io/docs/flyctl/install/) installed:

```bash
fly launch --from https://github.com/adarshaacharya/omnichannel --copy-config --no-deploy
```

Pick a name for the app when asked. Then give it a database, the secrets and a first deploy:

```bash
fly mpg create                               # choose the Developer plan
fly mpg attach <cluster id> -a <app name>    # the id is in: fly mpg list
fly secrets set -a <app name> \
  BETTER_AUTH_SECRET="$(openssl rand -base64 32)" \
  ENCRYPTION_KEY="$(openssl rand -base64 32)" \
  OWNER_EMAIL=you@example.com
fly deploy
```

Before the first deploy, turn on the `vector` and `pg_trgm` extensions for the database on its **Extensions** page in the Fly dashboard.

Use the **Developer** database plan: it connects directly. The larger plans connect through a pooler, which the app's live updates and job queue haven't been tested with.

## After any of these

- **Settings → System** shows what is and isn't working.
- To use your own domain, add it in the platform's dashboard and set `PUBLIC_URL` to `https://your-domain`.
- To update, redeploy from the platform's dashboard (on Fly, `fly deploy`).
