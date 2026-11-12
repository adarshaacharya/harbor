/**
 * What a delivery address is missing, by the rules of the shop's country: facts code can check, in plain words, so
 * the AI can ask for the right thing and the team sees it before booking a courier. It never blocks an order; the
 * AI and the team judge what matters (a regular customer in a small town may need no ward number).
 *
 * One rule set per country (ISO code). A country without one gets no gaps: add its rules here.
 */

type Rules = (address: string, city: string) => string[]

/** A map link (a shared location pin) settles where to go, whatever the text says. */
const MAP_LINK = /https?:\/\/\S*(maps|goo\.gl|maps\.app|openstreetmap)\S*/i

const NEPAL_WARD = /\bward\b|\bwo?ada\b|\bwoda\b|\bwd\.?\s*\d|\bw\.?\s*no\b|वडा|[a-zऀ-ॿ]\s*-\s*\d{1,2}\b/i
const LANDMARK_FIRST =
  /^(near|nearby|opposite|opp\.?|behind|beside|next to|infront of|in front of|najik|nera|agadi|pachadi)\b|^(नजिक|अगाडि|पछाडि)/i

const nepal: Rules = (address, city) => {
  const gaps: string[] = []
  const words = `${address} ${city}`
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
  // "Baneshwor, Kathmandu" names its town without a separate city.
  if (!city.trim() && !address.includes(',')) gaps.push('the town or city')
  if (words.length < 3) gaps.push('more of the address (tole or street)')
  if (!NEPAL_WARD.test(address)) gaps.push('the ward number')
  if (LANDMARK_FIRST.test(address.trim()) && words.length < 6) gaps.push('the tole or street, not only a landmark')
  return gaps
}

const RULES: Record<string, Rules> = { NP: nepal }

export function addressGaps(
  address: string | null | undefined,
  city: string | null | undefined,
  country: string | null | undefined,
): string[] {
  const rules = country ? RULES[country.toUpperCase()] : undefined
  if (!rules) return []
  if (!address?.trim()) return ['the address']
  if (MAP_LINK.test(address)) return []
  return rules(address, city ?? '')
}
