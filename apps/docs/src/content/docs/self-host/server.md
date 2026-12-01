---
title: Put it on a server
description: Run it on a small rented server (a VPS) from any provider, with your own domain and HTTPS.
sidebar:
  order: 2
---

A small rented server is the cheapest way to keep it running day and night. Any provider works: DigitalOcean, Hetzner, AWS (Lightsail or EC2), Hostinger, Vultr, Linode and others. The steps are the same everywhere.

## What you need

- **A server with 2 GB of memory**, running Ubuntu 24.04. These cost about $5 to $12 a month, depending on the provider. With nothing happening the whole app uses about 600 MB, so 1 GB is too tight once the AI is working.
- **A domain name**, like `shop.example.com`. WhatsApp, Instagram and Messenger only talk to an HTTPS address, and HTTPS needs a domain. A subdomain of one you already own is fine.

## 1. Create the server

In your provider's dashboard, create the smallest server with 2 GB of memory and Ubuntu 24.04. Note its IP address (four numbers, like `203.0.113.5`).

Open ports **22**, **80** and **443** in the provider's firewall. On most providers they are open already. On AWS they are not:

- **Lightsail:** the instance's **Networking** tab → add HTTP and HTTPS.
- **EC2:** the instance's **security group** → inbound rules for 22, 80 and 443.

## 2. Point your domain at it

Where you manage your domain, add an **A record**: the name you want (`shop`) pointing to the server's IP address. It can take a few minutes to start working.

## 3. Install Docker

Connect to the server (`ssh root@203.0.113.5`, or your provider's browser console) and run Docker's own install script:

```bash
curl -fsSL https://get.docker.com | sh
```

## 4. Install the app

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Use your own domain and your own email. The installer downloads the newest version, makes the settings and secrets, gets the HTTPS certificate and starts everything. It takes a couple of minutes.

When it finishes, open `https://shop.example.com` and create your account with that email. Only that email can become the owner.

## 5. Keep it safe

- **Copy `~/omnichannel/.env` to your own computer.** It holds the key that unlocks your saved AI keys and channel tokens. Without it, a backup can't be read.
- **Back up regularly**, and copy the `backups` folder off the server:

  ```bash
  curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --backup
  ```

- **Restore** a backup with the same command and `--restore`. See [Upgrade and back up](/self-host/upgrade-and-backup/).
- **Upgrade** now and then, to get fixes (it backs up first):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --upgrade
  ```

## If something isn't working

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --doctor
```

It lists each part of the install and what to do about the ones that aren't working. Common causes:

- **The page doesn't open:** the domain doesn't point to the server yet, or ports 80 and 443 are closed in the provider's firewall.
- **"Not HTTPS" on the address:** the install was given an IP address instead of a domain. Run the install command again with `--url` set to your domain; it keeps your data and settings.

## Without a domain, to try it

Give the server's address instead of a domain:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/omnichannel/main/scripts/install.sh | sh -s -- --url http://203.0.113.5:3000 --email you@example.com
```

Open port 3000 in the provider's firewall. The inbox, website chat and email work this way, but the connection isn't encrypted and WhatsApp, Instagram and Messenger can't connect, so use it only to look around.

## What runs on the server

Everything it needs comes with it; there is nothing else to sign up for.

| Part | What it does |
| --- | --- |
| App | The inbox and its API |
| Worker | Receives and sends messages, runs the AI and routines |
| Postgres | The database. Only the server itself can reach it. |
| Sandbox | Where the assistant makes spreadsheets, charts and PDFs. No internet, no keys. |
| Caddy | HTTPS for your domain. Gets and renews the certificate by itself. |

Optional, when you want them: an S3-compatible bucket for files and any SMTP server for email ([Files and email](/self-host/files-and-email/)).
