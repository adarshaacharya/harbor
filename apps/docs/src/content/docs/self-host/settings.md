---

title: Settings reference
description: Every setting in .env, what it does and whether you need it.
---

These live in `.env` (or your host’s variables) and apply to the whole install. The app checks them when it starts and says exactly what is missing. Anything one shop sets up (AI keys, channels, payments) is entered in that shop’s Settings instead, never here.

:::note
This page is generated from `.env.example`. Run `pnpm --filter @omni/docs gen:settings` after changing that file.
:::

## Required

| Setting              | What it does                                                                                                                        | Example or default                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `DATABASE_URL`       | The Postgres database (with the pgvector extension).                                                                                | `postgres://omni:omni@localhost:5432/omni` |
| `PUBLIC_URL`         | The address people open, e.g. https://inbox.example.com                                                                             | `http://localhost:3000`                    |
| `BETTER_AUTH_SECRET` | Signs sign-in sessions. Make one with: openssl rand -base64 32                                                                      | —                                          |
| `ENCRYPTION_KEY`     | Encrypts saved keys and tokens. Keep it safe: without it, saved keys cannot be read. Make one with: openssl rand -base64 32         | —                                          |
| `SANDBOX_TOKEN`      | Lets the app run jobs in its sandbox (spreadsheets, charts, PDFs for the owner's assistant). Make one with: openssl rand -base64 32 | —                                          |
| `SANDBOX_URL`        | Only outside Docker Compose, e.g. on Railway: http://sandbox.railway.internal:8000                                                  |                                            |

## File storage (optional)

| Setting                | What it does                                                                                                                                                                               | Example or default |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| `S3_ENDPOINT`          | Any S3-compatible service: Cloudflare R2, AWS S3, Backblaze B2, MinIO. Set all four, or none to keep files on disk. The service's address, e.g. https://<account>.r2.cloudflarestorage.com | —                  |
| `S3_BUCKET`            | The bucket's name.                                                                                                                                                                         | —                  |
| `S3_ACCESS_KEY_ID`     | The access key's id.                                                                                                                                                                       | —                  |
| `S3_SECRET_ACCESS_KEY` | The access key's secret.                                                                                                                                                                   | —                  |
| `S3_REGION`            | The bucket's region; R2 uses auto.                                                                                                                                                         | `auto`             |
| `UPLOAD_DIR`           | Without a bucket: the folder for files on disk (default data/uploads); the server and worker must share it.                                                                                |                    |

## Email (optional)

| Setting      | What it does                                                                                                | Example or default |
| ------------ | ----------------------------------------------------------------------------------------------------------- | ------------------ |
| `SMTP_URL`   | Password resets and teammate invites. Any SMTP server. Resend: smtps://resend:<api key>@smtp.resend.com:465 | —                  |
| `EMAIL_FROM` | e.g. Kurta House <inbox@kurtahouse.com>                                                                     | —                  |

## Owner (optional)

| Setting       | What it does                                                     | Example or default |
| ------------- | ---------------------------------------------------------------- | ------------------ |
| `OWNER_EMAIL` | Only this email can create the owner account on a fresh install. | —                  |

## Meta: WhatsApp, Messenger, Instagram (optional)

| Setting             | What it does                                                                              | Example or default |
| ------------------- | ----------------------------------------------------------------------------------------- | ------------------ |
| `META_APP_SECRET`   | Your Meta app's secret, shared by every shop: checks that webhooks really come from Meta. | —                  |
| `META_VERIFY_TOKEN` | Any string you choose; enter the same one in the Meta app's webhook settings.             | —                  |

## Server (optional)

| Setting        | What it does                                                                            | Example or default |
| -------------- | --------------------------------------------------------------------------------------- | ------------------ |
| `PORT`         | The port the server listens on.                                                         | `3000`             |
| `TRUST_PROXY`  | true behind a reverse proxy or Cloudflare Tunnel, so rate limits use the real client IP | `false`            |
| `ALLOW_SIGNUP` | true lets anyone sign up and start their own shop (a hosted install)                    | `false`            |
| `DB_PASSWORD`  | Docker Compose only: the database password                                              | `omni`             |

## Advanced

| Setting               | What it does                                                                                                                | Example or default |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `PUSH_CONTACT`        | Contact address push services may use (default: first admin)                                                                |                    |
| `ENCRYPTION_KEYS_OLD` | Changing ENCRYPTION_KEY: put the old one here (comma-separated), run pnpm --filter @omni/db secrets:rotate, then remove it. |                    |
| `META_GRAPH_VERSION`  | The Meta Graph API version the channels call.                                                                               | `v25.0`            |
