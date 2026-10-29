import { emailConfigured, env } from '@omni/env'
import nodemailer, { type Transporter } from 'nodemailer'

/**
 * Email the app sends itself (password links, invites) through the install's SMTP_URL. Shops' own mailboxes
 * for customer email are separate and live in the email channel.
 */
let transport: Transporter | undefined

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** Checks the SMTP login without sending anything, for Settings → System. */
export async function verifyMail() {
  if (!emailConfigured || !env.SMTP_URL) return false
  transport ??= nodemailer.createTransport(env.SMTP_URL)
  return transport.verify()
}

/** A short plain email with one button. */
export async function sendMail({
  to,
  subject,
  lines,
  action,
}: {
  to: string
  subject: string
  lines: string[]
  action: { label: string; url: string }
}) {
  if (!emailConfigured || !env.SMTP_URL) throw new Error('Email is not set up on this install')
  transport ??= nodemailer.createTransport(env.SMTP_URL)
  const text = `${lines.join('\n\n')}\n\n${action.label}: ${action.url}\n`
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.55;color:#1c1917;max-width:480px">
${lines.map((l) => `<p style="margin:0 0 14px">${esc(l)}</p>`).join('\n')}
<p style="margin:22px 0"><a href="${esc(action.url)}" style="background:#d4441f;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block;font-weight:600">${esc(action.label)}</a></p>
<p style="margin:0;color:#78716c;font-size:13px">Or open this link: ${esc(action.url)}</p>
</div>`
  await transport.sendMail({ from: env.EMAIL_FROM, to, subject, text, html })
}
