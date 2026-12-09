---
title: Hetzner
description: Harbor on a Hetzner Cloud server, from sign-up to HTTPS, step by step.
---

Hetzner is the cheapest of the big providers, with data centres in Germany, Finland, the US and Singapore. A 4 GB server costs about €6 a month (December 2026, before VAT).

## 1. Create the server

In the [Hetzner Console](https://console.hetzner.com), open a project, then **Servers → Add server**:

| Section | Choose |
| --- | --- |
| **Type** | Any plan with at least 2 GB of memory. The cheapest Cost-Optimized plans (x86 or Arm) are plenty. |
| **Location** | Closest to your customers |
| **Image** | Ubuntu 24.04 |
| **Networking** | Keep **Public IPv4** on. Your domain needs it. |
| **SSH key** | Add yours now: it can't be added from the console later. |

Name it and click **Create & Buy now**. Copy its IPv4 address from the server's page.

Plan names and prices change, and some sell out. Any plan with 2 GB or more works; Intel/AMD and Arm (CAX) both do.

## 2. Add a firewall

Without one, every port is open. **Firewalls → Create Firewall**, with these **Inbound rules**:

| Protocol | Port |
| --- | --- |
| TCP | 22 |
| TCP | 80 |
| TCP | 443 |

Under **Apply to**, choose your server, then **Create Firewall**. Everything else coming in is blocked; going out stays open.

## 3. Point your domain at it

Add an **A record** for your domain (`shop`) with the server's IPv4 address. See [Domain and HTTPS](/deploy/domain-and-https/).

## 4. Install

Connect and install Docker:

```bash
ssh root@<server IP>
curl -fsSL https://get.docker.com | sh
```

Then Harbor:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Open `https://shop.example.com` and create your account with that email.

## 5. Finish

- [Set up email](/deploy/email/) for invites and password resets.
- Turn on **Backups** on the server's page (20% of its price) as a second copy, and [schedule Harbor's own](/deploy/upgrade-and-backup/#every-night).
- For photos, [Hetzner Object Storage](/deploy/storage/) works as the bucket.
- [Lock it down](/deploy/security/).
