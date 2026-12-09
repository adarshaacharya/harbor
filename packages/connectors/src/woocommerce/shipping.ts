import { catalogSources, type Db, decryptSecret, eq } from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { type WooStore, wooFetch } from './api.ts'

type Zone = { id: number; name: string }
type Location = { code: string; type: 'postcode' | 'state' | 'country' | 'continent' }
type Method = {
  method_id: string
  title: string
  enabled: boolean
  settings: Record<string, { value: string } | undefined>
}

/** Zones change rarely; reading them once in a while is enough. */
const CACHE_MS = 10 * 60_000
const cache = new Map<string, { at: number; zones: DeliveryZone[] }>()

export type DeliveryZone = {
  name: string
  /** Where it applies, in words: "Nepal", "Bagmati (NP)", "postcode 446*". */
  areas: string[]
  options: string[]
}

const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}
const area = (l: Location) =>
  l.type === 'country'
    ? countryName(l.code)
    : l.type === 'state'
      ? `${l.code.split(':')[1] ?? l.code} (${countryName(l.code.split(':')[0] ?? '')})`
      : l.type === 'postcode'
        ? `postcode ${l.code}`
        : `continent ${l.code}`

/**
 * The store's delivery zones in words: where each applies and what it costs (flat rate, free over an amount,
 * pickup). The AI picks the zone for the customer's area and quotes only these. Null without a connected store.
 * Run inside the shop.
 */
export async function wooDeliveryZones(db: Db): Promise<DeliveryZone[] | null> {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce' || !source.enabled) return null
  const hit = cache.get(source.id)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.zones
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  const { data: currency } = await wooFetch<{ code: string }>(store, 'data/currencies/current')
  const money = (v?: string) => formatMoney(Number(v ?? 0), currency.code)
  const { data: zones } = await wooFetch<Zone[]>(store, 'shipping/zones')
  const out: DeliveryZone[] = []
  for (const z of zones) {
    const [{ data: locations }, { data: methods }] = await Promise.all([
      wooFetch<Location[]>(store, `shipping/zones/${z.id}/locations`),
      wooFetch<Method[]>(store, `shipping/zones/${z.id}/methods`),
    ])
    const options = methods
      .filter((m) => m.enabled)
      .map((m) => {
        if (m.method_id === 'free_shipping') {
          const min = Number(m.settings.min_amount?.value ?? 0)
          return min > 0 ? `${m.title}: free on orders over ${money(String(min))}` : `${m.title}: free`
        }
        if (m.method_id === 'flat_rate') {
          const cost = m.settings.cost?.value ?? ''
          // Flat rates can be formulas ("10 * [qty]"); quote plain numbers only.
          return /^\s*\d+(\.\d+)?\s*$/.test(cost) ? `${m.title}: ${money(cost)}` : `${m.title}: depends on the order`
        }
        if (m.method_id === 'local_pickup') {
          const cost = Number(m.settings.cost?.value ?? 0)
          return cost > 0 ? `${m.title}: ${money(String(cost))}` : `${m.title}: free`
        }
        return m.title
      })
    if (options.length === 0) continue
    out.push({
      name: z.id === 0 ? 'Everywhere else' : z.name,
      areas: z.id === 0 ? ['anywhere not in the zones above'] : locations.map(area),
      options,
    })
  }
  cache.set(source.id, { at: Date.now(), zones: out })
  return out
}
