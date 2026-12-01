import { sandboxHealth } from '@omni/ai'
import { googleReady } from '@omni/connectors'
import { type Db, sql } from '@omni/db'
import { emailConfigured, env, publicUrl, sandboxConfigured, storageConfigured } from '@omni/env'
import { verifyMail } from '@omni/mail'
import type { SystemCheck } from '@omni/shared'
import { deleteUpload, saveUpload } from '@omni/storage'

const timed = async <T>(work: () => Promise<T>) => {
  const started = Date.now()
  const value = await work()
  return { value, ms: Date.now() - started }
}
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160)

/**
 * Is each part of the install working? Every check is quick and says what to do when it isn't, and never shows
 * keys. Settings → System and the doctor command (doctor.ts) both show this one list.
 */
export function systemChecks(db: Db) {
  return Promise.all<SystemCheck>([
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
      if (!sandboxConfigured) {
        return {
          id: 'sandbox',
          label: 'Sandbox',
          status: 'off',
          detail: 'Not set up, so the assistant can’t make files · add SANDBOX_TOKEN and the sandbox service',
        }
      }
      try {
        const h = await sandboxHealth()
        const missing = Object.entries(h.packages)
          .filter(([, v]) => !v)
          .map(([k]) => k)
        if (!h.ok) return { id: 'sandbox', label: 'Sandbox', status: 'error', detail: 'Answers, but can’t run Python' }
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
    (async () => {
      // Channels and stores call this address, so it has to work from outside, over HTTPS.
      const host = new URL(publicUrl).hostname
      if (host === 'localhost' || host === '127.0.0.1') {
        return {
          id: 'address',
          label: 'Address',
          status: 'off',
          detail: 'Only this computer can open it, so WhatsApp and other channels can’t reach it · set PUBLIC_URL',
        }
      }
      if (!publicUrl.startsWith('https://')) {
        return {
          id: 'address',
          label: 'Address',
          status: 'warn',
          detail: 'Not HTTPS, so WhatsApp, Instagram and Messenger can’t reach it · use a domain',
        }
      }
      try {
        const res = await fetch(`${publicUrl}/health`, { signal: AbortSignal.timeout(8000) })
        if (!res.ok) throw new Error(`answered ${res.status}`)
        return { id: 'address', label: 'Address', status: 'ok', detail: publicUrl }
      } catch (err) {
        return {
          id: 'address',
          label: 'Address',
          status: 'warn',
          detail: `${publicUrl} doesn’t answer (${message(err)}) · check the domain points to this server`,
        }
      }
    })(),
    env.META_APP_SECRET && env.META_VERIFY_TOKEN
      ? { id: 'meta', label: 'Meta', status: 'ok', detail: 'Shops can connect WhatsApp, Instagram and Messenger' }
      : {
          id: 'meta',
          label: 'Meta',
          status: 'off',
          detail:
            'Not set up · add META_APP_SECRET and META_VERIFY_TOKEN so shops can connect WhatsApp, Instagram and Messenger',
        },
  ])
}
