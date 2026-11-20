import { emailConfigured, env } from '@omni/env'
import nodemailer, { type Transporter } from 'nodemailer'
import { render } from 'react-email'
import { ActionEmail, type ActionEmailProps } from './action-email.tsx'

export type { ActionEmailProps }

/**
 * Email the app sends itself (password links, invites) through the install's SMTP_URL. Shops' own mailboxes
 * for customer email are separate and live in the email channel.
 */
let transport: Transporter | undefined

/** Checks the SMTP login without sending anything, for Settings → System. */
export async function verifyMail() {
  if (!emailConfigured || !env.SMTP_URL) return false
  transport ??= nodemailer.createTransport(env.SMTP_URL)
  return transport.verify()
}

/** A short email with one button, from the shop (or the app, for account emails). */
export async function sendMail({
  to,
  subject,
  from = 'Omnichannel',
  ...content
}: { to: string; subject: string } & Omit<ActionEmailProps, 'from' | 'preview'> & { from?: string }) {
  if (!emailConfigured || !env.SMTP_URL) throw new Error('Email is not set up on this install')
  transport ??= nodemailer.createTransport(env.SMTP_URL)
  const email = ActionEmail({ from, preview: content.lines.at(-1) ?? subject, ...content })
  const [html, text] = await Promise.all([render(email), render(email, { plainText: true })])
  await transport.sendMail({ from: env.EMAIL_FROM, to, subject, text, html })
}
