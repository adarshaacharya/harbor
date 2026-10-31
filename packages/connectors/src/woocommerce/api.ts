import { ConnectorProblem } from '../errors.ts'
import { assertPublicUrl } from '../net.ts'

/** A WooCommerce store's address and REST keys (WooCommerce → Settings → Advanced → REST API). */
export type WooStore = { url: string; key: string; secret: string }
/** What a connected store keeps encrypted: its keys, and the webhooks we added to it (when the app is reachable). */
export type WooCredentials = WooStore & { webhooks?: { secret: string; ids: number[] } }

/** "shop.com/" or "https://shop.com/wp-admin" → "https://shop.com", the base the REST API hangs off. */
export function wooBaseUrl(raw: string) {
  const url = new URL(/^https?:\/\//.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
  const path = url.pathname.replace(/\/(wp-admin|wp-json|shop)(\/.*)?$/, '').replace(/\/$/, '')
  return `${url.protocol}//${url.host}${path}`
}

/**
 * One call to the store's REST API (wc/v3) with Basic auth over HTTPS. Only public addresses, redirects checked
 * again; errors say what to fix.
 */
export async function wooFetch<T>(
  store: WooStore,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ data: T; totalPages: number; total: number }> {
  let url = await assertPublicUrl(`${wooBaseUrl(store.url)}/wp-json/wc/v3/${path}`, { httpsOnly: true })
  const auth = `Basic ${Buffer.from(`${store.key}:${store.secret}`).toString('base64')}`
  for (let hop = 0; hop < 3; hop++) {
    let res: Response
    try {
      res = await fetch(url, {
        method: init.method ?? 'GET',
        redirect: 'manual',
        headers: {
          authorization: auth,
          accept: 'application/json',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      throw new ConnectorProblem(
        /timeout|aborted/i.test(message)
          ? 'The store took too long to answer. Try again.'
          : 'Couldn’t reach the store.',
      )
    }
    const next = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && next) {
      url = await assertPublicUrl(new URL(next, url).href, { httpsOnly: true })
      continue
    }
    if (res.status === 401 || res.status === 403) {
      throw new ConnectorProblem(
        'The store refused the keys. Check the consumer key and secret (Read/Write access).',
        res.status,
      )
    }
    if (res.status === 404) {
      throw new ConnectorProblem(
        'No WooCommerce store at that address. Check the address and that WooCommerce is on.',
        404,
      )
    }
    if (!res.ok) {
      // The store's own words when it gives them ("Coupon code "x" does not exist!"), else a generic line.
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      const said = body?.message
        ?.replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .trim()
      throw new ConnectorProblem(
        said && res.status < 500 ? said : `The store answered with an error (${res.status}). Try again later.`,
        res.status,
      )
    }
    const data = (await res.json().catch(() => null)) as T
    if (data === null) throw new ConnectorProblem('The store didn’t answer like a WooCommerce store.')
    return {
      data,
      totalPages: Number(res.headers.get('x-wp-totalpages') ?? 1) || 1,
      total: Number(res.headers.get('x-wp-total') ?? 0) || 0,
    }
  }
  throw new ConnectorProblem('The store address redirects too many times.')
}
