---
title: WhatsApp
description: Connect your WhatsApp Business number through your own Meta app, step by step.
sidebar:
  order: 4
---

WhatsApp is where most chat shops live, and it takes the most setup. Allow half an hour. You do it once.

## Before you start

- **A public HTTPS address.** Meta can't reach `localhost` or a plain `http://` address. See [Put it on a server](/self-host/server/), or use a tunnel while testing.
- **A Meta developer app.** Create one free at `developers.facebook.com`. Each shop uses its own app.
- **A business phone number** that isn't already on the WhatsApp app on a phone.

## 1. Set up the number in Meta

In your Meta app at `developers.facebook.com`, add the **WhatsApp** product and add your business number.

## 2. Make a permanent token

In **Business Settings → System users**, create a permanent token with these two permissions:

- `whatsapp_business_messaging`
- `whatsapp_business_management`

A temporary token from the app dashboard stops working after a day. Use a system user.

## 3. Open the connect dialog

**Settings → Channels → WhatsApp → Connect**. It shows two values that belong to your shop, each with a **Copy** button:

| | |
| --- | --- |
| **Callback URL** | Your shop's own address for WhatsApp messages |
| **Verify token** | A code that proves the address is yours |

## 4. Give them to Meta

In your Meta app, open **Webhooks**. Paste the **Callback URL** and **Verify token**, then subscribe to:

- `messages`
- `message_template_status_update`

## 5. Fill in the dialog

| Field | Where to find it |
| --- | --- |
| **Phone number ID** | In the WhatsApp product's API setup. It's a long number, not your phone number. |
| **WhatsApp Business Account ID** | Same page. Needed for templates and broadcasts. |
| **Access token** | The permanent token from step 2. It's checked with Meta before it's saved. |
| **App secret** | In your Meta app under **App settings → Basic** |

The app secret is how the app knows a message really came from Meta. You enter it once; Instagram and Messenger then reuse it, shown as "Saved, ending 1234" with **Change**.

## 6. Test it

Send a message to your number from another phone. It appears in the inbox within seconds.

## What WhatsApp adds

- **Product cards.** A photo with a button, or a swipeable row of up to 10. The button opens the product page or asks to order.
- **Buttons and lists.** Up to 3 reply buttons, or a "Choose" list of up to 10.
- **Templates.** After 24 hours of silence, only a message Meta approved in advance can be sent. Manage them in **Settings → Replies → WhatsApp templates**.
- **Broadcasts.** See [Broadcasts](/grow/broadcasts/).

A healthy row reads like "Connected · quality High · 1,000 new chats a day · token …a1b2". Quality and the daily limit come from Meta and move with how customers react to your messages.

## If something's wrong

| Problem | Likely cause |
| --- | --- |
| Meta says the callback URL can't be verified | The address isn't public HTTPS, or the verify token was mistyped |
| "Checked with Meta" fails on the token | A temporary token, or a missing permission |
| Messages don't arrive | The `messages` field isn't subscribed, or the app secret is wrong |
| Replies fail after working for weeks | The token was revoked. **Update token**. |
