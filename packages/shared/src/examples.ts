/**
 * Example text for the shop's own answers (placeholders), the same sentences for every country, filled with the
 * shop's currency and city. Local specifics (wallets, couriers) come from the AI's suggestions for that shop, not
 * from here.
 */

/** A "free delivery over" amount people in that currency would recognise, about USD 20–50; others get none. */
const FREE_DELIVERY_FROM: Record<string, number> = {
  USD: 50,
  CAD: 60,
  AUD: 75,
  NZD: 75,
  EUR: 50,
  GBP: 40,
  CHF: 50,
  SEK: 500,
  NOK: 500,
  DKK: 400,
  PLN: 200,
  INR: 999,
  PKR: 3000,
  NPR: 2000,
  BDT: 1500,
  LKR: 5000,
  SGD: 50,
  MYR: 150,
  IDR: 300_000,
  PHP: 2000,
  THB: 1000,
  VND: 500_000,
  JPY: 5000,
  KRW: 50_000,
  CNY: 300,
  HKD: 300,
  AED: 150,
  SAR: 150,
  QAR: 150,
  EGP: 1000,
  NGN: 30_000,
  KES: 3000,
  ZAR: 500,
  BRL: 200,
  MXN: 800,
}

/** The city in a time zone's name: "Asia/Karachi" → "Karachi", "America/New_York" → "New York". */
function cityOf(timezone?: string | null) {
  const last = timezone?.split('/').pop()
  if (!last || !timezone?.includes('/') || /^(UTC|GMT)/.test(last)) return null
  return last.replaceAll('_', ' ')
}

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
  } catch {
    return `${currency} ${amount}`
  }
}

/** Example answers for a shop's basics, in its own currency and city. */
export function shopExamples(shop: { currency: string; timezone?: string | null; name?: string | null }) {
  const city = cityOf(shop.timezone)
  const from = FREE_DELIVERY_FROM[shop.currency]
  return {
    about: 'e.g. Handmade clothes and gifts, made by our small team since 2015.',
    location: city ? `e.g. Main Road, ${city}` : 'e.g. Street, city',
    hours: 'If customers can visit, e.g. Mon–Sat 10am–7pm',
    contact: 'e.g. Your phone number · yourshop.com',
    delivery: from
      ? `e.g. Free delivery over ${money(from, shop.currency)}. Usually 2–3 days; further away up to a week.`
      : 'e.g. In the city 1–2 days, elsewhere 3–5 days by courier.',
    payments: 'e.g. Card, bank transfer or cash on delivery.',
    returns: 'e.g. Exchange within 7 days if unused, with the tag on. No refunds on sale items.',
    shopName: `e.g. ${shop.name?.trim() || 'Your shop name'}`,
  }
}

export type ShopExamples = ReturnType<typeof shopExamples>
