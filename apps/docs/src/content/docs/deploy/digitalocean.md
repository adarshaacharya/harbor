---
title: DigitalOcean
description: Harbor on a DigitalOcean Droplet, from sign-up to HTTPS, step by step.
---

A 2 GB Droplet costs $12 a month (December 2026), with data centres in North America, Europe, India, Singapore and Australia.

## 1. Create the Droplet

In the [DigitalOcean control panel](https://cloud.digitalocean.com), **Create → Droplets**:

| Section | Choose |
| --- | --- |
| **Choose a datacenter region** | Closest to your customers |
| **Choose an image** | **OS** tab → **Ubuntu 24.04 (LTS) x64**. Skip the Docker one-click image: the plain one is newer, and Docker installs in one line. |
| **Choose a Droplet Plan** | **Basic → Regular**, 2 GB / 1 CPU |
| **Authentication** | **SSH Keys**, and add yours |

Click **Create Droplet**. Copy its IPv4 address from the **Droplets** list.

## 2. Add a firewall

Without one, every port is open. **Networking → Firewalls → Create Firewall**. It starts with SSH; add **HTTP** and **HTTPS** to **Inbound Rules**. Under **Apply to Droplets**, pick yours, then **Create Firewall**.

## 3. Point your domain at it

Add an **A record** for your domain (`shop`) with the Droplet's IPv4 address. See [Domain and HTTPS](/deploy/domain-and-https/).

## 4. Install

Connect and install Docker:

```bash
ssh root@<Droplet IP>
curl -fsSL https://get.docker.com | sh
```

Then Harbor:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Open `https://shop.example.com` and create your account with that email.

## 5. Finish

- [Set up email](/deploy/email/) for invites and password resets.
- Turn on **Backups** on the Droplet's page as a second copy, and [schedule Harbor's own](/deploy/upgrade-and-backup/#every-night).
- For photos, [DigitalOcean Spaces](/deploy/storage/) works as the bucket.
- [Lock it down](/deploy/security/).
