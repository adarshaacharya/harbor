---
title: Instagram
description: Connect Instagram direct messages and comments through your own Meta app.
sidebar:
  order: 5
---

Direct messages and comments on your posts, all in the inbox.

## Before you start

- **A public HTTPS address.** Meta can't reach `localhost` or a plain `http://` address. See [Put it on a server](/self-host/server/), or use a tunnel while testing.
- **A Meta developer app.** Create one free at `developers.facebook.com`. Each shop uses its own app.
- **A professional Instagram account** (business or creator) linked to a Facebook Page.

## 1. Set up Instagram in Meta

In your Meta app, add **Instagram messaging** and generate a token with `instagram_manage_messages`.

## 2. Open the connect dialog

**Settings → Channels → Instagram → Connect**. Copy the **Callback URL** and **Verify token**.

## 3. Give them to Meta

In your Meta app's **Webhooks**, paste both, then subscribe to:

- `messages`
- `messaging_seen`
- `comments`

## 4. Fill in the dialog

| Field | |
| --- | --- |
| **Instagram account ID** | The account's number, not its @username |
| **Access token** | From step 1. Checked with Meta before it's saved. |
| **App secret** | In **App settings → Basic**. Asked once per shop; skip it if WhatsApp or Messenger is already connected. |

## What Instagram can do

- Text, photos and up to 13 quick-reply buttons.
- When a customer shares a post or reel, the AI reads it.
- **Comments.** Reply to a comment, hide it, or send the commenter one private message within 7 days. See [Posts](/grow/posts/) for comment rules.
- **The 24-hour window is strict.** After it closes nothing can be sent until the customer writes again. There are no templates.

Photos sent to Instagram need your install's address to be public.
