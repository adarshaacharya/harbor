import { sandboxHealth } from '@omni/ai'
import { googleReady } from '@omni/connectors'
import { type Db, sql } from '@omni/db'
import { emailConfigured, storageConfigured } from '@omni/env'
import { verifyMail } from '@omni/mail'
import type { SystemCheck } from '@omni/shared'
import { deleteUpload, saveUpload } from '@omni/storage'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const timed = async <T>(work: () => Promise<T>) => {
  const started = Date.now()
  const value = await work()
  return { value, ms: Date.now() - started }
}
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160)

/**
 * Settings → System: is each part of the install working? Every check is quick and says what to do when it
 * isn't. Never shows keys or addresses.
 */
export function systemRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('update', 'Workspace'), async (c) => {
    const checks = await Promise.all<SystemCheck>([
      (async () => {
        try {
          const { ms } = await timed(() => db.execute(sql`select 1`))
          return { id: 'database', label: 'Database', status: 'ok', detail: `Connected · ${ms} ms` }
        } catch (err) {
          return { id: 'database', label: 'Database', status: 'error', detail: `Not reachable: ${message(err)}` }
        }
      })(),
      (async () => {
        const { rows } = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity where application_name = 'omni-worker'`,
        )
        return (rows[0]?.n ?? 0) > 0
          ? { id: 'worker', label: 'Worker', status: 'ok', detail: 'Running' }
          : {
              id: 'worker',
              label: 'Worker',
              status: 'error',
              detail: 'Not running, so messages aren’t received or sent. Start the worker service.',
            }
      })(),
      (async () => {
        try {
          const h = await sandboxHealth()
          const missing = Object.entries(h.packages)
            .filter(([, v]) => !v)
            .map(([k]) => k)
          if (!h.ok)
            return { id: 'sandbox', label: 'Sandbox', status: 'error', detail: 'Answers, but can’t run Python' }
          return {
            id: 'sandbox',
            label: 'Sandbox',
            status: missing.length ? 'warn' : 'ok',
            detail: missing.length
              ? `Ready, but missing ${missing.join(', ')} · ${h.ms} ms`
              : `Ready · Python ${h.python} · ${h.ms} ms`,
          }
        } catch {
          return {
            id: 'sandbox',
            label: 'Sandbox',
            status: 'error',
            detail: 'Not reachable, so the assistant can’t make files. Start the sandbox service.',
          }
        }
      })(),
      (async () => {
        const where = storageConfigured ? 'File storage bucket' : 'On this server’s disk'
        try {
          const path = await saveUpload(new TextEncoder().encode('ok'), 'text/csv')
          await deleteUpload(path)
          return { id: 'storage', label: 'File storage', status: 'ok', detail: where }
        } catch (err) {
          return { id: 'storage', label: 'File storage', status: 'error', detail: `${where}: ${message(err)}` }
        }
      })(),
      (async () => {
        if (!emailConfigured) {
          return {
            id: 'email',
            label: 'Email',
            status: 'off',
            detail: 'Not set up · add SMTP_URL to send invites and password links',
          }
        }
        try {
          await verifyMail()
          return { id: 'email', label: 'Email', status: 'ok', detail: 'Ready to send' }
        } catch (err) {
          return {
            id: 'email',
            label: 'Email',
            status: 'error',
            detail: `Can’t sign in to the mail server: ${message(err)}`,
          }
        }
      })(),
      googleReady()
        ? { id: 'google', label: 'Google', status: 'ok', detail: 'Shops can connect Google Sheets' }
        : {
            id: 'google',
            label: 'Google',
            status: 'off',
            detail:
              'Not set up · add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_API_KEY so shops can connect Google Sheets',
          },
    ])
    return c.json({ checks, checkedAt: new Date().toISOString() })
  })

  return app
}
