---
title: Email
description: Send invites, password resets and alerts through Resend, Amazon SES, Brevo, Mailgun, Postmark or Gmail.
---

Harbor sends a few emails itself: teammate invites, password resets, and a nudge when a chat handed to someone has waited 5 minutes. Without email, those don't go out, and admins give teammates temporary passwords instead.

This is the install's own email. A shop's mailbox for customer emails is connected in the app instead; see [Email channel](/channels/email/).

## Set it up

Two settings in `~/harbor/.env`:

```bash
SMTP_URL=smtps://<username>:<password>@<host>:465
EMAIL_FROM=Your Shop <hello@shop.example.com>
```

Then apply and check:

```bash
cd ~/harbor && docker compose up -d
```

**Settings → System** shows **Email** in green once it signs in. It checks without sending anything.

- `smtps://` on port 465 is encrypted from the start. For a provider that only offers 587, use `smtp://…:587`; it switches to encryption itself.
- If the password has `@`, `:`, `/` or `#` in it, write them as `%40`, `%3A`, `%2F` and `%23`.
- `EMAIL_FROM` must be an address on a domain you verified with the provider.

## Pick a provider

| Provider | `SMTP_URL` | Free |
| --- | --- | --- |
| **[Resend](https://resend.com)** | `smtps://resend:<API key>@smtp.resend.com:465` | 3,000 a month |
| **[Amazon SES](https://aws.amazon.com/ses/)** | `smtps://<SMTP username>:<SMTP password>@email-smtp.<region>.amazonaws.com:465` | Pay as you go, $0.10 per 1,000 |
| **[Brevo](https://www.brevo.com)** | `smtps://<SMTP login>:<SMTP key>@smtp-relay.brevo.com:465` | 300 a day |
| **[Mailgun](https://www.mailgun.com)** | `smtps://<SMTP login>:<password>@smtp.mailgun.org:465` (EU: `smtp.eu.mailgun.org`) | 100 a day |
| **[Postmark](https://postmarkapp.com)** | `smtp://<server token>:<server token>@smtp.postmarkapp.com:587` | 100 a month |
| **Gmail** | `smtps://you%40gmail.com:<app password>@smtp.gmail.com:465` | 2,000 a day |

Free allowances as of December 2026. A small shop sends a handful of emails a week, so any of them is plenty.

### Resend

1. Sign up, then **Domains → Add domain** with your domain.
2. Add the records it shows at your DNS provider, exactly as shown. On Cloudflare, set them to **DNS only**.
3. Wait for **Verified**, then **API Keys → Create API key** with sending access.
4. `SMTP_URL=smtps://resend:<the key>@smtp.resend.com:465`

### Amazon SES

1. In the SES console, **Configuration → Identities → Create identity → Domain**. Add the three CNAME records it gives you.
2. **SMTP settings → Create SMTP credentials**. Download them: the password isn't shown again. These aren't your AWS access keys.
3. New accounts can only send to addresses they verified. **Request production access** from the account dashboard before inviting teammates; AWS answers within a few days.

### Gmail or Google Workspace

Good for trying it out, not for a busy shop.

1. Turn on 2-Step Verification for the account.
2. Make an [app password](https://myaccount.google.com/apppasswords).
3. Use the full address as the username, with `@` written as `%40`.

## Land in the inbox, not spam

Each provider gives you SPF and DKIM records when you verify your domain: add them all. Then add a DMARC record, which most providers now expect:

| Type | Name | Value |
| --- | --- | --- |
| TXT | `_dmarc` | `v=DMARC1; p=none;` |
