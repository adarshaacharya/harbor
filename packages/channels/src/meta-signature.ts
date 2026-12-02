import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Whether a webhook really came from Meta: its `X-Hub-Signature-256` header is the HMAC of the raw body under the
 * Meta app's secret. Each shop has its own Meta app, so the caller looks up that shop's secret first.
 */
export function metaSignatureValid(rawBody: string, signatureHeader: string | undefined, appSecret: string) {
  if (!appSecret || !signatureHeader?.startsWith('sha256=')) return false
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest()
  const received = Buffer.from(signatureHeader.slice('sha256='.length), 'hex')
  return received.length === expected.length && timingSafeEqual(received, expected)
}
