---
title: Messenger
description: Connect your Facebook Page's messages and comments through your own Meta app.
sidebar:
  order: 6
---

Messages to your Facebook Page and comments on its posts.

## Before you start

- **A public HTTPS address.** Meta can't reach `localhost` or a plain `http://` address. See [Put it on a server](/self-host/server/), or use a tunnel while testing.
- **A Meta developer app.** Create one free at `developers.facebook.com`. Each shop uses its own app.
- **A Facebook Page** you manage.

## 1. Set up Messenger in Meta

In your Meta app, add the **Messenger** product and connect your Page. Generate a Page access token with `pages_messaging`.

## 2. Open the connect dialog

**Settings → Channels → Messenger → Connect**. Copy the **Callback URL** and **Verify token**.

## 3. Give them to Meta

In your Meta app's **Webhooks**, paste both, then subscribe to:

- `messages`
- `message_deliveries`
- `message_reads`
- `feed`

## 4. Fill in the dialog

| Field | |
| --- | --- |
| **Facebook Page ID** | The Page's number, not its name |
| **Access token** | The Page token from step 1. Checked with Meta before it's saved. |
| **App secret** | In **App settings → Basic**. Asked once per shop; skip it if WhatsApp or Instagram is already connected. |

## What Messenger can do

- Text, photos and up to 13 quick-reply buttons.
- Comments on your Page's posts arrive too. See [Posts](/grow/posts/).
- **The 24-hour window is strict.** After it closes nothing can be sent until the customer writes again.
