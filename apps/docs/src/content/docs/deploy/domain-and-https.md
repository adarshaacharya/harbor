---
title: Domain and HTTPS
description: Point a domain at your server, use Cloudflare in front of it, run behind your own proxy, or reach a server at home with a tunnel.
---

WhatsApp, Instagram and Messenger only talk to HTTPS addresses, and HTTPS needs a domain. A subdomain of one you already own is fine: `shop.example.com`.

## Point the domain at the server

Wherever you manage the domain (your registrar, Cloudflare, Route 53), add one record:

| Type | Name | Value |
| --- | --- | --- |
| A | `shop` | The server's IPv4 address |

Check it from your computer. When it prints the server's address, it works:

```bash
dig +short shop.example.com
```

That usually takes minutes, sometimes an hour.

## HTTPS

Install with `--url shop.example.com` and HTTPS is set up for you: Caddy gets a free Let's Encrypt certificate the first time someone opens the address, and renews it on its own. It needs:

- the domain pointing at the server,
- ports 80 and 443 open in the provider's firewall.

Changing the domain later: run the install again with the new `--url`. Then reconnect your channels and store in the app, so their webhooks use the new address.

## Cloudflare

Cloudflare can manage your domain and sit in front of the server. It can't run Harbor itself: Harbor needs a server that stays on with a database disk, which Cloudflare's containers don't offer.

1. Add the A record with **Proxy status: DNS only** (the grey cloud). Caddy gets its certificate directly.
2. Open the address once and check HTTPS works.
3. To use Cloudflare's proxy (the orange cloud), switch it on, then set **SSL/TLS → Overview** to **Full (strict)**.

:::caution
Never use **Flexible**. Caddy redirects to HTTPS, Flexible talks to it over HTTP, and the page loops forever.
:::

With the proxy on, certificate renewals can fail, since Cloudflare answers in front of Caddy. If **Settings → System** or the browser starts showing certificate errors, switch back to **DNS only** for a few minutes so Caddy can renew. DNS only is the simplest choice if you don't need Cloudflare's extras.

Through the proxy, uploads over 100 MB and requests over about two minutes are cut off on the free plan. Harbor stays well under both, and its live updates work through it.

## Cloudflare Tunnel

A tunnel reaches a server with no public address or open ports: a computer at home or in the shop, or a server behind a strict network. Cloudflare gives it the HTTPS address.

1. Install without HTTPS, on the local address:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url http://localhost:3000 --email you@example.com
   ```

2. In the Cloudflare dashboard, **Networking → Tunnels → Create a tunnel**. Name it, pick your system, and run the command it shows on the server.
3. In the tunnel's **Routes** tab, **Add route → Published application**: your subdomain, your domain, and **Service URL** `http://localhost:3000`.
4. In `~/harbor/.env`, set `PUBLIC_URL=https://shop.example.com` and `TRUST_PROXY=true`, then `cd ~/harbor && docker compose up -d`.

If you run `cloudflared` in Docker instead, `localhost` means its own container: use `--network host`, or point the route at the server's own IP.

For a quick test without a domain, `cloudflared tunnel --url http://localhost:3000` prints a temporary address. See [On your own computer](/deploy/install/#on-your-own-computer).

## Behind your own proxy

Already running nginx, Traefik or another proxy on ports 80 and 443? Leave out Caddy and send traffic to the app on the server itself.

1. Install with an `http://` address so Caddy stays off, then in `~/harbor/.env` set:

   ```bash
   PUBLIC_URL=https://shop.example.com
   APP_BIND=127.0.0.1
   TRUST_PROXY=true
   ```

2. Apply with `cd ~/harbor && docker compose up -d`.
3. Proxy to `http://127.0.0.1:3000`, passing WebSocket upgrades for live updates. For nginx:

```nginx
server {
  server_name shop.example.com;
  client_max_body_size 50m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
  }
  # Your certificate lines, e.g. from certbot
}
```

Without the WebSocket lines the app works, but new messages only appear after a reload.

On Dokploy or Coolify, their own proxy does this: see [Dokploy](/deploy/dokploy/) and [Coolify](/deploy/coolify/).

