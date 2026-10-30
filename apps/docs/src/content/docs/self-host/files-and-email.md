---
title: Files and email
description: S3-compatible storage for files, and SMTP for the emails the app sends.
sidebar:
  order: 3
---

## Files

Product photos, chat attachments, logos and the assistant's files are kept on the server's disk unless you set the `S3_*` settings. Any S3-compatible service works: Cloudflare R2 (no download fees), AWS S3, Backblaze B2 or MinIO. The bucket stays private; the app serves files at the same `/uploads/...` links, so switching keeps saved links working.

To move files already on disk into the bucket:

```bash
pnpm --filter @omni/storage move-to-bucket
```

On hosts that wipe the disk on each deploy, use a bucket or attach a volume.

## Email

With `SMTP_URL` and `EMAIL_FROM` set, the app sends password resets, teammate invites, and emails about chats handed to someone that they haven't seen in 5 minutes. Any SMTP server works. For Resend:

```
SMTP_URL=smtps://resend:<your API key>@smtp.resend.com:465
EMAIL_FROM=Kurta House <inbox@your-domain.com>
```

Resend needs your sending domain verified. Without email, admins share temporary passwords instead, and teammates choose their own at first sign-in.
