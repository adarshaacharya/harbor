---
title: Your data and privacy
description: What Harbor keeps, where it goes, and how to take it out or delete it.
sidebar:
  order: 7
---

Your shop's data lives in your own database, on your own server. Harbor, the project, never sees it.

## What's kept

| What | Includes |
| --- | --- |
| **Customers** | Name, phone, email, labels, and their account on each channel |
| **Chats** | Every message, photo and voice note |
| **Remembered** | What the AI learned about each customer, like their size or city, with where and when they said it |
| **Private fields** | Fields you mark **Private**. Your team sees them; the AI never does. |
| **Orders and money** | Orders, payments, refunds and expenses |

## Where it goes

Messages, photos and voice notes go only to the AI providers you set up in **Settings → Models, keys & usage**, under your own keys. Nothing is sent to Harbor, and there are no analytics or tracking.

Photos and files stay on your server's disk, or in your own storage bucket. See [Files and email](/self-host/files-and-email/).

## Shops are walled off

On an install with several shops, each shop's data is kept apart by the database itself, not only by the app. A shop can't read another shop's customers, chats or orders.

## Keys and passwords

AI keys, channel tokens and passwords are stored encrypted. Settings show only their last 4 characters.

Owners and admins can show a saved key after confirming their password. It hides again after 30 seconds, and **Settings → Audit log** records who looked and when.

## Taking data out

| What | Where |
| --- | --- |
| Customers | **Customers → More → Export CSV** |
| Orders | **Orders → Export**: this month, last month or all |
| Money | **Money → For your accountant** |
| Anything else | Ask: "Export orders to Excel for my accountant". See [Ask your shop](/run/ask/). |

For a full copy of everything, including chats, back up the database. See [Upgrade and back up](/self-host/upgrade-and-backup/).

## Deleting a customer

Owners and admins: open the customer, then **Delete customer**. Their chats, messages and what the AI remembered about them are deleted too. It can't be undone.

Customers with orders are kept for your records.

A customer who replies STOP stops getting broadcasts. **Block** stops the AI answering them while keeping their messages.

## What's cleared on its own

| What | After |
| --- | --- |
| AI logs, which show how each reply was made | 14 days. Self-hosters can change it with `AI_LOG_DAYS`. |
| Undo for price, stock and product changes | 7 days |
| Webhook deliveries | 30 days |

Chats, customers and orders are kept until you delete them.

## Who changed what

**Settings → Changes** lists what you, your team and the AI changed, with **Undo**. Changes to agents, skills, knowledge, routines and settings are kept as versions for good.
