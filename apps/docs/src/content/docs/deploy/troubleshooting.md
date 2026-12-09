---
title: Troubleshooting
description: What to check when the install fails, the page won't open, HTTPS won't work or messages stop.
---

Start with the doctor. It checks each part and says what to do:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --doctor
```

Then look at what's running and what it's saying:

```bash
cd ~/harbor
docker compose ps                       # every service should say "running" or "healthy"
docker compose logs --tail 100 app      # or worker, caddy, db
```

## The install stops

| It says | Do |
| --- | --- |
| **Docker is needed** or **Docker Compose v2 is needed** | `curl -fsSL https://get.docker.com \| sh` |
| **Docker isn't running, or this user can't use it** | Start it with `sudo systemctl start docker`. Or your user can't use Docker: run the install with `sudo`, or `sudo usermod -aG docker $USER` and sign in again. |
| **curl is needed** or **openssl is needed** | `sudo apt install -y curl openssl` |
| **Unknown option** | Options go after `sh -s --`, like `sh -s -- --url shop.example.com` |
| **doesn't point anywhere yet** | The A record isn't set or hasn't spread yet. Check with `dig +short shop.example.com`; it should print the server's IP. |

## The page doesn't open

1. **Is it running?** `docker compose ps`. Start it with `docker compose up -d`.
2. **Does the domain point here?** `dig +short shop.example.com` should print this server's IP.
3. **Are 80 and 443 open?** Check the provider's firewall: AWS and Google Cloud close them by default.
4. **Does the server answer?** On the server, `curl -I http://127.0.0.1:3000/ready` should say `200`.

## HTTPS doesn't work

Caddy gets the certificate the first time someone opens the address. It needs the domain pointing at this server and ports 80 and 443 open. Its log says what went wrong:

```bash
docker compose logs caddy | grep -i -E "error|challenge"
```

- **Behind Cloudflare's orange cloud:** see [Domain and HTTPS](/deploy/domain-and-https/#cloudflare).
- **Too many certificates:** Let's Encrypt limits retries. Fix the cause, wait an hour, then `docker compose restart caddy`.
- **"Not HTTPS" in Settings → System:** it was installed with an `http://` address. Run the install again with `--url` set to your domain; your data stays.

## The app won't start

The app checks its settings first and names what's wrong:

```bash
docker compose logs app | head -30
```

- **A missing or invalid setting:** fix it in `~/harbor/.env`, then `docker compose up -d`.
- **Can't reach the database:** `docker compose ps db`. A full disk stops Postgres; check with `df -h`.
- **Out of memory:** `free -h`. Harbor needs 2 GB; on 1 GB, add swap or a bigger server.

## Messages stop

| Settings → System | Do |
| --- | --- |
| **Worker** is red | `docker compose up -d worker`, then `docker compose logs worker` |
| **Address** says only this computer can open it | Set `PUBLIC_URL` to your HTTPS address |
| A channel says **Can't send** | Reconnect it in **Settings → Channels**. See [When a channel breaks](/channels/overview/#when-a-channel-breaks). |

WhatsApp, Instagram and Messenger stop calling a server they can't reach. After an outage, check **Settings → Channels**; most reconnect on their own.

## The disk fills up

```bash
df -h && du -sh ~/harbor/* && docker system df
```

- Old backups: delete the oldest in `~/harbor/backups`, after copying them off.
- Docker logs: [cap them](/deploy/upgrade-and-backup/#keep-logs-from-filling-the-disk).
- Old images after upgrades: `docker image prune -a`.
- Photos: move them to a [storage bucket](/deploy/storage/).

## Still stuck

Open an issue on [GitHub](https://github.com/adarshaacharya/harbor/issues) with what the doctor printed and the last lines of the log. Remove your domain and any keys first.
