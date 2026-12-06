---
title: Email
description: Connect your shop's mailbox so emails arrive in the inbox and the AI can answer them.
sidebar:
  order: 3
---

Works with Gmail and Google Workspace, Zoho Mail, Yahoo Mail, iCloud Mail, or a mailbox on your own domain.

## Connect it

1. **Settings → Channels → Email → Connect**.
2. Fill in:

   | Field | |
   | --- | --- |
   | **Email address** | The shop's mailbox |
   | **Provider** | Pick yours; the server details fill themselves |
   | **App password** | A password made for this app, not your normal one |
   | **Sender name** | What customers see as the sender of your replies |

3. The mailbox is tested before it's saved. When it passes: "Connected. New emails show up within a minute."

### Getting an app password

Most providers won't accept your normal password here. For Gmail: turn on 2-Step Verification, then create an app password at `myaccount.google.com/apppasswords`. Zoho, Yahoo and iCloud have the same thing in their security settings.

### Your own domain

Choose the custom provider and open **Advanced** for the **IMAP server**, **SMTP server**, ports and **Login name**. Your email host's help page lists them.

## How it behaves

- New mail is checked every minute.
- Replies go out as one threaded "Re:" email, so the customer sees a normal conversation.
- Attachments come through: up to 10 files of 10 MB each per email.
- There is no 24-hour window.

## When it stops

If the mailbox can't sign in, the row shows the error, or "Disconnected · not checking mail" with **Reconnect**. The usual cause is a changed password or a revoked app password.
