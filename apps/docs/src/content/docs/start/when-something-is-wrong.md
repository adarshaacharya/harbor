---
title: When something's wrong
description: What to check when the AI goes quiet, a channel stops sending or a sync fails.
sidebar:
  order: 6
---

Most problems show up as a red dot in the left bar or a line in the chat. Start there.

## The AI stopped answering a chat

Look at **Status** in the chat's details.

| You see | Why | Do |
| --- | --- | --- |
| **Handed over** | The AI passed it to a person. The bell says why. | Reply, or open the handler button and pick the agent to hand it back. |
| **{Agent} back at 14:30** | A teammate replied, so the AI waits a while. | **Resume now** |
| **Blocked** on the customer | You blocked them. Their messages are kept, but the AI doesn't answer. | **Unblock** on the customer panel |

The AI hands a chat over when:

- The shop or the agent reached its **monthly limit**, and the limit is set to hand chats to the team.
- The chat used its **daily budget** ($1 by default).
- The model didn't answer, or the key ran out of credit.
- The customer asked for a person, tried to trick the AI, or the AI got stuck.

Raise limits in **Settings → Models, keys & usage → Usage**. See [Limits](/team/ai-models/#limits).

## The AI doesn't answer anyone

| Check | Where |
| --- | --- |
| **AI is paused everywhere** | The switch at the top of **Settings → Channels** |
| A channel is set to **Off** or **Drafts** | The channel's row in **Settings → Channels** |
| **Writing** says "Not set up, so the AI can’t answer" | **Settings → Models, keys & usage** |
| **Worker** is red | **Settings → System** (self-hosted) |

Team hours don't stop the AI. They only decide when the away message goes out.

When replies keep failing, owners and admins get an alert: "3 replies failed in the last 30 minutes, so people are answering." Check the model's key and credit with your provider.

## A channel can't send

The **Inbox** gets a red dot. Its row in **Settings → Channels** says why:

| Row says | Do |
| --- | --- |
| **Can’t send** | **Update token** |
| **No access token** | **Add access token** |
| **Disconnected · not checking mail** | **Reconnect** |
| **Low quality** | Send fewer WhatsApp broadcasts for a while |

The warning clears after the next message goes out. See [When a channel breaks](/channels/overview/#when-a-channel-breaks).

## "The 24-hour reply window has closed"

WhatsApp, Instagram and Messenger only allow replies within 24 hours of the customer's last message. On WhatsApp, **Send a template** to reach them. On Instagram and Messenger, wait until they write again. See [The 24-hour rule](/channels/overview/#the-24-hour-rule).

## Products stopped syncing

**Products** gets a red dot. Hover it to see the error, then open **Settings → Connectors**. See [When something's wrong](/connect/store-or-sheet/#when-somethings-wrong) for each message.

## A payment screenshot doesn't match

The AI leaves a note, like "Order #12 asks for $48, the receipt says $40", or warns that a transaction ID was sent before. Check your account before you mark the order paid. See [Payment screenshots](/sell/payments/#payment-screenshots).

## Invites and password emails don't arrive

Your server has no email set up. Add teammates with a **Temporary password** instead, or ask whoever runs the server to set up email. See [Files and email](/self-host/files-and-email/).

## Still stuck

Self-hosted: **Settings → System** checks each part and says what to do. Otherwise, write to [contact@getharbor.fyi](mailto:contact@getharbor.fyi).
