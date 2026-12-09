---
title: Sandbox
description: Where the owner's assistant runs its file jobs, and how it is locked down.
sidebar:
  order: 4
---

The assistant makes charts, Excel and PDFs, and reads spreadsheets, in a separate container with Python and data packages (pandas, openpyxl, xlsxwriter, matplotlib, reportlab, pdfplumber). Customer chats never use it.

## How it is locked down

- Its own container next to the app, as Dify and n8n do it; the app never controls Docker.
- A private network with no internet; only the app and worker reach it, with `SANDBOX_TOKEN`.
- No database login, no keys, no `.env`; a read-only system.
- Each shop's session runs as its own Unix user with no capabilities, so sessions can't read each other.
- Time, memory, file-size and process limits on every job; idle sessions are deleted after 15 minutes.
- It works on a copy of the data and can't change the shop; changes go through a preview and the owner's yes.

Check the lockdown yourself (builds the image and attacks it):

```bash
pnpm --filter @harbor/sandbox test:attacks
```

## Outside Docker Compose

Run `docker/sandbox.Dockerfile` as its own service on a private network, give it the same `SANDBOX_TOKEN`, and set `SANDBOX_URL` on the app and worker, e.g. `http://sandbox.railway.internal:8000` on Railway.

On a host that can't run it, leave `SANDBOX_TOKEN` empty: everything else works, and the assistant says it can't make files.

In development, `pnpm dev` starts it with your local `python3`. There it isn't walled off, so don't run untrusted jobs locally.
