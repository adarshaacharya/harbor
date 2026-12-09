import { formatMoney } from '@harbor/shared'
import { ConnectorProblem } from '../errors.ts'
import type { DeliveryZone } from '../woocommerce/shipping.ts'
import { type ShopifyStore, shopifyQuery } from './api.ts'

type Money = { amount: string; currencyCode: string }
type Condition = { field: string; operator: string; conditionCriteria: { __typename: string } & Partial<Money> }
type Method = {
  name: string
  active: boolean
  rateProvider: { __typename: string; price?: Money }
  methodConditions: Condition[]
}
type Zone = {
  name: string
  countries: { name: string; code: { restOfWorld: boolean }; provinces: { name: string }[] }[]
}

/** Zones change rarely; reading them once in a while is enough. */
const CACHE_MS = 10 * 60_000
const cache = new Map<string, { at: number; zones: DeliveryZone[] }>()

/** One shipping rate in words: "Standard: Rs 100", "Free: on orders over Rs 5,000", "Express: worked out at checkout". */
function option(m: Method) {
  const money = (v: Money) => formatMoney(Number(v.amount), v.currencyCode)
  const min = m.methodConditions.find(
    (c) => c.field === 'TOTAL_PRICE' && c.operator === 'GREATER_THAN_OR_EQUAL_TO' && c.conditionCriteria.amount,
  )?.conditionCriteria
  const price = m.rateProvider.price
  const cost = !price ? 'worked out at checkout' : Number(price.amount) === 0 ? 'free' : money(price)
  return min?.amount && min.currencyCode
    ? `${m.name}: ${cost} on orders over ${money({ amount: min.amount, currencyCode: min.currencyCode })}`
    : `${m.name}: ${cost}`
}

/**
 * The store's shipping zones in words: where each applies and what each rate costs, from Shopify's delivery profiles
 * (needs the app's "read shipping" access). The AI picks the zone for the customer's area and quotes only these.
 */
export async function shopifyDeliveryZones(store: ShopifyStore, cacheKey: string): Promise<DeliveryZone[]> {
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.zones
  let data: {
    deliveryProfiles: {
      nodes: {
        profileLocationGroups: {
          locationGroupZones: { nodes: { zone: Zone; methodDefinitions: { nodes: Method[] } }[] }
        }[]
      }[]
    }
  }
  try {
    data = await shopifyQuery(
      store,
      `query { deliveryProfiles(first: 5) { nodes { profileLocationGroups { locationGroupZones(first: 20) { nodes {
        zone { name countries { name code { restOfWorld } provinces { name } } }
        methodDefinitions(first: 10) { nodes { name active
          rateProvider { __typename ... on DeliveryRateDefinition { price { amount currencyCode } } }
          methodConditions { field operator conditionCriteria { __typename ... on MoneyV2 { amount currencyCode } } } } }
      } } } } } }`,
    )
  } catch (err) {
    if (err instanceof ConnectorProblem && /access|scope|permission/i.test(err.message)) {
      throw new ConnectorProblem(
        'Shopify needs the "read shipping" access for delivery fees. Add it in the app’s settings.',
      )
    }
    throw err
  }
  const zones: DeliveryZone[] = []
  for (const profile of data.deliveryProfiles.nodes) {
    for (const group of profile.profileLocationGroups) {
      for (const { zone, methodDefinitions } of group.locationGroupZones.nodes) {
        const options = methodDefinitions.nodes.filter((m) => m.active).map(option)
        if (!options.length) continue
        const areas = zone.countries.flatMap((c) =>
          c.code.restOfWorld
            ? ['anywhere not in the zones above']
            : c.provinces.length
              ? c.provinces.map((p) => `${p.name} (${c.name})`)
              : [c.name],
        )
        zones.push({ name: zone.name, areas, options })
      }
    }
  }
  cache.set(cacheKey, { at: Date.now(), zones })
  return zones
}
