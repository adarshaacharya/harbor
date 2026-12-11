---
title: Lock it down
description: A firewall, SSH keys, automatic security updates and the few settings that keep a self-hosted shop safe.
---

Harbor protects shop data itself: secrets are encrypted, each shop is walled off in the database, and the database and sandbox are never open to the internet. The server around it is yours to look after. Ten minutes covers the essentials.

## Open only three ports

| Port | For |
| --- | --- |
| 22 | SSH, so you can connect |
| 80 | HTTPS certificates, and sending visitors to HTTPS |
| 443 | The app |

Use your provider's firewall (Hetzner Firewall, DigitalOcean Cloud Firewall, AWS security group) and allow only these. Or Ubuntu's own:

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable
```

:::caution
Docker writes its own firewall rules, and ports it publishes skip `ufw`. The install keeps the app on `127.0.0.1` behind HTTPS and the database on `127.0.0.1`, so nothing else is published. If you installed with an `http://` address, port 3000 is open to everyone; switch to a domain before real customers arrive.
:::

## Sign in with a key, not a password

Add your SSH key when you create the server (every provider asks). Then turn passwords off:

```bash
sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh
```

Check you can still connect in a second window before you close the first.

## Install security updates on their own

Ubuntu can install security fixes every day by itself:

```bash
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
```

Harbor's own updates come with `--upgrade`. See [Upgrade and back up](/deploy/upgrade-and-backup/).

## Keep .env safe

`~/harbor/.env` holds the key that unlocks every saved AI key and channel token. The installer makes it readable only by you.

- Keep a copy off the server, in a password manager.
- Never commit it, paste it in a chat or a support ticket.
- If it leaks, [change the encryption key](/deploy/upgrade-and-backup/#change-the-encryption-key) and `BETTER_AUTH_SECRET`, which signs everyone out.

## Settings that matter

| Setting | Keep it |
| --- | --- |
| `OWNER_EMAIL` | Set, so only you can create the owner account on a fresh install |
| `ALLOW_SIGNUP` | `false`, unless you run Harbor for other shops. With `true`, anyone can make a shop on your server. |
| `TRUST_PROXY` | `true` only behind HTTPS or a tunnel, as the installer sets it. Otherwise visitors could fake their address. |

## Know when it's down

Point a free uptime monitor (UptimeRobot, Better Stack, Uptime Kuma) at:

```
https://shop.example.com/ready
```

It answers `200` while the app and database work, and `503` when the database doesn't. **Settings → System** shows the rest, like a stopped worker.

## Inside the app

- Give teammates the smallest role that does the job. See [Inbox and team](/sell/inbox/#your-team).
- **Settings → History → Keys viewed** shows who looked at saved keys.
- Money moves always wait for an owner or admin. See [Safety](/team/safety/).
- Saved reports' files are private: they're kept in a `private` folder inside `UPLOAD_DIR` (or under `private/` in your bucket), which `/uploads` never serves. Share links to them are signed with `BETTER_AUTH_SECRET` and expire after 30 days; changing the secret ends every link.
