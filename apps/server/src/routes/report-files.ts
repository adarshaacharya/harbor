import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, publicUrl } from '@harbor/env'
import { REPORT_SHARE_DAYS } from '@harbor/shared'
import { readUpload } from '@harbor/storage'
import type { Context } from 'hono'
import { Hono } from 'hono'

/**
 * Saved reports' files are private ("/private/<name>"): the app opens them through a signed-in route that checks the
 * file is one of the shop's runs. To hand one to someone outside (an accountant), a share link carries its own
 * expiry, signed with the install's secret, so it needs no table and can't be stretched or pointed at another file.
 */

export const FILE_NAME = /^[a-f0-9]{32}\.[a-z0-9]+$/

const signature = (name: string, expires: number) =>
  createHmac('sha256', env.BETTER_AUTH_SECRET).update(`report-file:${name}:${expires}`).digest('base64url')

/** A link to one file, working for REPORT_SHARE_DAYS. `download` is the name it saves as. */
export function shareLink(name: string, download: string) {
  const expires = Math.floor(Date.now() / 1000) + REPORT_SHARE_DAYS * 86_400
  const safe = download.replace(/[^\w.-]+/g, '-').slice(0, 80) || name
  return {
    url: `${publicUrl}/f/${expires}.${signature(name, expires)}/${name}?as=${encodeURIComponent(safe)}`,
    expiresAt: new Date(expires * 1000).toISOString(),
  }
}

function validLink(token: string, name: string) {
  const [at, sig] = token.split('.')
  const expires = Number(at)
  if (!Number.isInteger(expires) || !sig || expires * 1000 < Date.now()) return false
  const want = Buffer.from(signature(name, expires))
  const got = Buffer.from(sig)
  return want.length === got.length && timingSafeEqual(want, got)
}

/** Sends a private file: never cached by shared caches, never sniffed, downloaded unless it's an image or PDF. */
export async function sendFile(c: Context, name: string, download?: string) {
  const file = await readUpload(`/private/${name}`).catch(() => null)
  if (!file) return c.json({ error: 'File not found' }, 404)
  c.header('Content-Type', file.mimeType)
  c.header('Cache-Control', 'private, max-age=300')
  c.header('X-Content-Type-Options', 'nosniff')
  const inline = /^image\/(png|jpeg)$|^application\/pdf$/.test(file.mimeType)
  const as = (download ?? name).replace(/[^\w.-]+/g, '-')
  c.header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${as}"`)
  return c.body(file.bytes)
}

/** The public end of share links: /f/<expires>.<signature>/<name>. */
export function sharedFileRoutes() {
  const app = new Hono()
  app.get('/:token/:name', async (c) => {
    const name = c.req.param('name')
    if (!FILE_NAME.test(name) || !validLink(c.req.param('token'), name))
      return c.text('This link has expired or isn’t right. Ask for a new one.', 404)
    c.header('X-Robots-Tag', 'noindex')
    return sendFile(c, name, c.req.query('as'))
  })
  return app
}
