---
title: Quick start
description: From nothing to an AI answering a test customer, in about fifteen minutes.
sidebar:
  order: 2
---

By the end of this page the AI is answering a test customer from your own products. Nothing is sent to a real customer until you say so.

## 1. Install it

To try it on your own computer, with Docker Desktop open:

```bash
curl -fsSL https://raw.githubusercontent.com/adarshaacharya/harbor/main/scripts/install.sh | sh -s -- --url http://localhost:3000 --email you@example.com
```

More in [Run locally](/deploy/local/). On a server, leave out the options: it asks for your address and your email, then prints a link to open. No server yet? [Put it on a server](/deploy/server/) walks through renting one from about $5 a month. [Hosted platforms](/deploy/hosted/) covers Render, Railway and Fly.io.

## 2. Create your account

Open the link and sign up with the email you gave the installer. Only that email can become the owner.

## 3. Walk through setup

Setup opens by itself. It takes about ten minutes, and you can change everything later.

| Step | What you do |
| --- | --- |
| **Your shop** | Name, logo, currency, time zone |
| **How you sell** | Delivery and payment in your own words. The AI answers customers with them. |
| **Connect AI** | Paste one key. See [AI models and costs](/team/ai-models/). |
| **Products** | Add a few by hand, upload a spreadsheet, or connect [your store or sheet](/connect/store-or-sheet/). |
| **Channel** | Website chat takes a minute. WhatsApp, Instagram and Messenger can wait. |
| **Go live** | Turn on AI replies. |

[Onboarding](/start/onboarding/) covers each step.

## 4. Try it

On **Home**, the **Finish setup** card has **Try it**. Write to your shop the way a customer would: ask for a price, then ask for a discount. The AI answers from your products. Nothing leaves the app.

## 5. Start with drafts

Not ready to let it send by itself? Set a channel to **Drafts**: the AI writes each reply and a person sends it. Switch to **Auto** when you trust it. See [what wakes the Shop assistant](/team/agents/#what-wakes-an-agent).

## What next

- [How it works](/start/how-it-works/): who does what, and what waits for you.
- [Skills](/team/skills/): teach it how your shop handles returns, wholesale or late deliveries.
- [Ask your shop](/run/ask/): the assistant that answers from your numbers and makes changes you approve.
