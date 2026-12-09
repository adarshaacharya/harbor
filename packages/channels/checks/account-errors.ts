/**
 * Checks which Meta errors mark a whole channel as broken (so Inbox shows a red dot) and which only fail one message:
 * an expired token or a removed permission breaks the account; a bad number or a closed window does not.
 *
 *   pnpm --filter @harbor/channels check:errors
 */

import { log } from '@harbor/log'
import { ChannelError, createMetaMessagingAdapter, createWhatsAppAdapter } from '../src/index.ts'

let reply: { status: number; body: unknown } = { status: 200, body: {} }
globalThis.fetch = (async () =>
  new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const whatsapp = createWhatsAppAdapter({ accessToken: 'token' })
const instagram = createMetaMessagingAdapter('instagram', { accessToken: 'token' })
const failure = async (send: () => Promise<unknown>) => {
  try {
    await send()
    return null
  } catch (err) {
    return err instanceof ChannelError ? err : null
  }
}
const text = { accountId: '123', to: '9779800000000', text: 'Hi' }

log.info('# Channel account error checks\n')
reply = { status: 401, body: { error: { message: 'Error validating access token: Session has expired', code: 190 } } }
let err = await failure(() => whatsapp.sendText(text))
check('WhatsApp expired token: the account is broken', err?.accountBroken === true && err.permanent, err?.message)

reply = { status: 403, body: { error: { message: 'Permission denied', code: 10 } } }
err = await failure(() => whatsapp.sendText(text))
check('WhatsApp permission removed: the account is broken', err?.accountBroken === true, err?.message)

reply = { status: 400, body: { error: { message: 'Business account restricted', code: 131031 } } }
err = await failure(() => whatsapp.sendText(text))
check('WhatsApp account restricted: the account is broken', err?.accountBroken === true, err?.message)

reply = { status: 400, body: { error: { message: 'Re-engagement message', code: 131047 } } }
err = await failure(() => whatsapp.sendText(text))
check('WhatsApp window closed: only this message fails', err?.accountBroken === false && err.permanent, err?.message)

reply = { status: 503, body: { error: { message: 'Service unavailable', code: 2 } } }
err = await failure(() => whatsapp.sendText(text))
check(
  'WhatsApp briefly down: not broken, tried again later',
  err?.accountBroken === false && !err.permanent,
  err?.message,
)

reply = { status: 400, body: { error: { message: 'Invalid OAuth access token', code: 190 } } }
err = await failure(() => instagram.sendText(text))
check('Instagram invalid token: the account is broken', err?.accountBroken === true, err?.message)

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
