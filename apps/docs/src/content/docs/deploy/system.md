---
title: Settings → System
description: Checking that each part of the install works.
sidebar:
  order: 6
---

Owners and admins see **Settings → System**: one line per part, green when it works, red with what to do when it doesn't, grey when an optional part isn't set up.

| Part         | What it checks                                                  |
| ------------ | --------------------------------------------------------------- |
| Database     | Answers a query                                                 |
| Worker       | Is connected (its database connections are named `harbor-worker`) |
| Sandbox      | Runs Python, and has all its packages                           |
| File storage | Writes and deletes a small file, on disk or in the bucket       |
| Email        | Signs in to the SMTP server, without sending                    |
| Address      | Is public and HTTPS, so WhatsApp and other channels can reach it |
| Google       | Is set up, so shops can connect Google Sheets                   |

When a required part is broken, **System** gets a red dot in the settings sidebar. Nothing secret is ever shown.
