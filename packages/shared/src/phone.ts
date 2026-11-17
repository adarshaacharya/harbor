import { type CountryCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js'

/**
 * Phone numbers the way people type them ("9841234567", "+977 984-1234567", "(415) 555-0132"), read with Google's
 * numbering data (libphonenumber-js) and the shop's country for numbers without a country code.
 */
const parse = (raw: string | null | undefined, country?: string | null) => {
  const text = raw?.trim()
  if (!text) return undefined
  const code = country?.toUpperCase()
  return parsePhoneNumberFromString(text, code && isSupportedCountry(code) ? (code as CountryCode) : undefined)
}

/** The standard form (+9779841234567), or null when it can't be a phone number. */
export function standardPhone(raw: string | null | undefined, country?: string | null): string | null {
  const parsed = parse(raw, country)
  return parsed?.isPossible() ? parsed.number : null
}

/** The number as it's dialled at home (01712345678, 9841234567), for couriers that want local numbers. */
export function localPhone(raw: string | null | undefined, country?: string | null): string | null {
  const parsed = parse(raw, country)
  return parsed?.isPossible() ? parsed.formatNational().replace(/\D/g, '') : null
}

/**
 * Why a number can't be right, in a line the AI can pass on; null when it can. Only clearly impossible numbers (too
 * short, too long, no country code abroad) are refused, so a real customer's number is never turned away.
 */
export function phoneProblem(raw: string, country?: string | null): string | null {
  if (standardPhone(raw, country)) return null
  return 'That doesn’t look like a full phone number. Ask for it again, with the country code if it’s from abroad.'
}

/** A number that could be dialled but isn't one the country hands out (wrong length or start for it). */
export function phoneLooksWrong(raw: string | null | undefined, country?: string | null) {
  const parsed = parse(raw, country)
  return Boolean(parsed && !parsed.isValid())
}

/**
 * The same phone written two ways ("+977 9841234567" and "9841234567"): the same standard form, or the same last
 * 7+ digits (how numbers were matched before, so nothing that matched then stops matching).
 */
export function samePhone(a: string | null | undefined, b: string | null | undefined, country?: string | null) {
  const sa = standardPhone(a, country)
  if (sa && sa === standardPhone(b, country)) return true
  const da = (a ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const db = (b ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const [short, long] = da.length <= db.length ? [da, db] : [db, da]
  return short.length >= 7 && long.length - short.length <= 4 && long.endsWith(short)
}
