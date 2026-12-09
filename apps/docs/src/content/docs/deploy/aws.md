---
title: AWS
description: Harbor on Amazon Lightsail or EC2, from sign-up to HTTPS, step by step.
---

AWS has two ways to rent a server. **Lightsail** is the simple one, at a fixed price: use it unless you already run things on EC2.

| | Lightsail | EC2 |
| --- | --- | --- |
| 2 GB server | $12 a month, everything included | About $17 to $21 a month: the server, its IPv4 address and its disk, each billed apart |
| Set up in | One screen | Several |

Prices for US East, December 2026.

## Lightsail

### 1. Create the instance

In the [Lightsail console](https://lightsail.aws.amazon.com), **Create instance**:

| Section | Choose |
| --- | --- |
| Location | **Change AWS Region and Availability Zone**, closest to your customers |
| Platform and blueprint | Linux, **OS Only** → **Ubuntu 24.04 LTS** |
| Network type | **Dual-stack**. IPv6-only is cheaper, but your domain needs an IPv4 address. |
| Plan | 2 GB |

Name it and click **Create instance**.

### 2. Give it a fixed address

The address changes whenever the instance stops, which would break your domain. **Networking → Create static IP**, choose your instance, then **Create**. It's free while attached.

### 3. Open HTTPS

SSH and HTTP are open already. On the instance's **Networking** tab, under **IPv4 Firewall**, **Add rule** → **HTTPS** → **Create**.

### 4. Point your domain at it

Add an **A record** for your domain (`shop`) with the static IP. See [Domain and HTTPS](/deploy/domain-and-https/).

### 5. Install

Connect with the instance's **Connect using SSH** button, which opens a terminal in your browser. Then:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && newgrp docker
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url shop.example.com --email you@example.com
```

Open `https://shop.example.com` and create your account with that email.

## EC2

### 1. Launch the instance

In the EC2 console, **Launch instance**:

| Section | Choose |
| --- | --- |
| **Application and OS Images** | **Quick Start → Ubuntu → Ubuntu Server 24.04 LTS**. Pick the 64-bit (Arm) build for `t4g` types. |
| **Instance type** | `t4g.small` (Arm) or `t3.small`, both 2 GB |
| **Key pair (login)** | **Create new key pair**, and keep the file |
| **Network settings** | Create a security group. Allow SSH, and tick **Allow HTTPS traffic from the internet** and **Allow HTTP traffic from the internet**. |
| **Configure storage** | 20 GB or more |

Click **Launch instance**.

### 2. Give it a fixed address

**Elastic IPs → Allocate Elastic IP address**, then **Actions → Associate Elastic IP address** with your instance. AWS charges for every public IPv4 address, about $3.65 a month.

### 3. Point your domain and install

Add an **A record** with the Elastic IP, then connect (`ssh -i your-key.pem ubuntu@<Elastic IP>`) and run the same three install lines as on Lightsail.

## Finish

- [Set up email](/deploy/email/). Amazon SES is cheap if you're already on AWS.
- [Schedule backups](/deploy/upgrade-and-backup/#every-night), and turn on Lightsail snapshots or EBS snapshots as a second copy.
- For photos, an [S3 bucket](/deploy/storage/).
- [Lock it down](/deploy/security/).
