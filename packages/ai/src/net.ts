import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/** The server must never fetch these for a user: loopback, private, link-local, carrier-grade NAT, multicast. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v6 = ip.toLowerCase()
    if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7))
    return v6 === '::1' || v6 === '::' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6)
  }
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

export class UnsafeUrlError extends Error {}

/** Throws unless the URL is http(s) and every address its host resolves to is on the public internet. */
export async function assertPublicUrl(raw: string, options: { httpsOnly?: boolean } = {}) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnsafeUrlError('That is not a valid web address')
  }
  if (url.protocol !== 'https:' && (options.httpsOnly || url.protocol !== 'http:')) {
    throw new UnsafeUrlError(options.httpsOnly ? 'Only https addresses are allowed' : 'Only http and https links work')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => [])
  if (addresses.length === 0) throw new UnsafeUrlError('That website could not be found')
  if (addresses.some((a) => isPrivateAddress(a.address)))
    throw new UnsafeUrlError('That address is not on the public internet')
  return url
}
