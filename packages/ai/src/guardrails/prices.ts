/**
 * The price check: every price in a reply must be one the AI actually got from the catalogue this turn, a
 * delivery charge, a quantity times a price, a total of other amounts in the same reply, or a discount within
 * the owner's limit. Exact: no model is asked. Numbers that aren't written as prices (phone numbers, order
 * numbers, sizes, days) are left alone.
 */

export type PriceFacts = {
  /** Unit prices the AI got from its tools (search-products, orders) this turn. */
  prices: number[]
  /** Other amounts the shop charges, like delivery. */
  fees: number[]
  /** The largest discount the AI may give, and the order total it needs; null when no discounts. */
  discount: { maxPercent: number; minOrder: number } | null
}

const DEVANAGARI = '०१२३४५६७८९'
const toAscii = (s: string) => s.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)))

const CURRENCY = String.raw`(?:rs\.?|npr|inr|rupees?|रु\.?|रू\.?|₹|\$|usd|€|£)`
const AMOUNT = String.raw`(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`
// "Rs 1,500", "₹2,200", "1500 rupees", "1500 ho" (romanised Nepali/Hindi "it's 1500"), "१,५०० पर्छ".
const PATTERNS = [
  new RegExp(String.raw`${CURRENCY}\s*${AMOUNT}`, 'gi'),
  new RegExp(String.raw`${AMOUNT}\s*(?:${CURRENCY}|\/-)`, 'gi'),
  new RegExp(String.raw`\b${AMOUNT}\s+(?:ho|hai|cha|chha|पर्छ|हो)\b`, 'gi'),
]

/** The prices written in a reply, in order, as numbers. */
export function findPrices(text: string) {
  const ascii = toAscii(text)
  const found: { at: number; amount: number; text: string }[] = []
  for (const pattern of PATTERNS) {
    for (const m of ascii.matchAll(pattern)) {
      const amount = Number((m[1] ?? '').replace(/,/g, ''))
      if (!Number.isFinite(amount) || m.index === undefined) continue
      // The same number caught by two patterns ("Rs 1500 ho") counts once.
      if (found.some((f) => Math.abs(f.at - m.index) < 12 && f.amount === amount)) continue
      found.push({ at: m.index, amount, text: m[0].trim() })
    }
  }
  return found.sort((a, b) => a.at - b.at)
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5

/** Every way the amounts in this reply could be sums of two or more of the others (replies are short). */
function sumsOf(amounts: number[], skip: number) {
  const others = amounts.filter((_, i) => i !== skip)
  const sums: number[] = []
  for (let mask = 1; mask < 1 << Math.min(others.length, 10); mask++) {
    if ((mask & (mask - 1)) === 0) continue
    sums.push(others.reduce((n, v, i) => (mask & (1 << i) ? n + v : n), 0))
  }
  return sums
}

/** Totals of mixed baskets: up to ten items of the prices seen, e.g. a kurta and a hoodie together. */
function basketTotals(prices: number[]) {
  let level = new Set([0])
  const all = new Set<number>()
  for (let items = 0; items < 10; items++) {
    const next = new Set<number>()
    for (const total of level) for (const p of prices) next.add(Math.round(total + p))
    for (const t of next) all.add(t)
    level = next
  }
  return all
}

/** Prices in the reply that the facts don't account for; empty when every price checks out. */
export function wrongPrices(text: string, facts: PriceFacts) {
  const found = findPrices(text)
  const amounts = found.map((f) => f.amount)
  const units = [...facts.prices, ...facts.fees]
  const baskets = basketTotals(facts.prices)
  const isMultiple = (v: number) =>
    baskets.has(Math.round(v)) ||
    facts.prices.some((p) => {
      const k = Math.round(v / p)
      return p > 0 && k >= 1 && k <= 50 && near(v, k * p)
    })
  const plain = (v: number, i: number) =>
    units.some((u) => near(u, v)) || isMultiple(v) || sumsOf(amounts, i).some((s) => near(s, v))
  return found.filter((f, i) => {
    if (plain(f.amount, i)) return false
    // A discounted total: an amount from this reply (or a multiple of a price) less at most the allowed percent.
    const d = facts.discount
    if (!d) return true
    const bases = [...amounts.filter((_, j) => j !== i), ...sumsOf(amounts, i)].filter(
      (b) => b >= d.minOrder && (isMultiple(b) || amounts.includes(b) || units.some((u) => near(u, b))),
    )
    return !bases.some((b) => f.amount < b && (1 - f.amount / b) * 100 <= d.maxPercent + 0.01)
  })
}
