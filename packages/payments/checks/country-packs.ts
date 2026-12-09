/**
 * Checks the country packs: every payment provider, app and skill they suggest exists and passes the same rules as
 * one the owner adds, no country sits in two regions, and a shop only gets payment providers that serve its country.
 *
 *   pnpm --filter @harbor/payments check:packs
 */

import { log } from '@harbor/log'
import { ACTION_TEMPLATES, ALL_PACKS, PAYMENT_METHOD_KINDS, playbookBody, REGIONS } from '@harbor/shared'
import { countryPackFor, PAYMENT_PROVIDERS } from '../src/index.ts'

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

log.info('# Country pack checks\n')
const providers = new Set<string>(PAYMENT_PROVIDERS)
const apps = new Set(ACTION_TEMPLATES.map((t) => t.key))
const unknownPayments = ALL_PACKS.flatMap((p) => (p.payments ?? []).filter((id) => !providers.has(id)))
check('every suggested payment provider exists', unknownPayments.length === 0, unknownPayments.join(', '))
const unknownApps = ALL_PACKS.flatMap((p) => (p.apps ?? []).filter((key) => !apps.has(key)))
check('every suggested app exists', unknownApps.length === 0, unknownApps.join(', '))
const badMethods = ALL_PACKS.flatMap((p) =>
  (p.methods ?? []).filter((m) => !(PAYMENT_METHOD_KINDS as readonly string[]).includes(m.kind) || !m.label.trim()),
)
check('every suggested payment method has a kind and a name', badMethods.length === 0, JSON.stringify(badMethods))
const badSkills = ALL_PACKS.flatMap((p) =>
  (p.skills ?? []).flatMap((s) => {
    const parsed = playbookBody.pick({ name: true, trigger: true, instructions: true }).safeParse(s)
    return parsed.success ? [] : [`${p.name}/${s.name}: ${parsed.error.issues[0]?.message}`]
  }),
)
check('every suggested skill passes the rules a hand-made skill does', badSkills.length === 0, badSkills.join('; '))
const everyCountry = Object.values(REGIONS).flat()
const twice = everyCountry.filter((c, i) => everyCountry.indexOf(c) !== i)
check('no country is in two regions', twice.length === 0, twice.join(', '))

const kenya = countryPackFor('KE')
check(
  'Kenya: global, Africa; Paystack and Flutterwave before Stripe; mobile money skill',
  kenya.places.join() === 'Everywhere,Africa' &&
    kenya.payments.indexOf('paystack') === 0 &&
    kenya.payments.includes('flutterwave') &&
    kenya.payments.indexOf('stripe') > kenya.payments.indexOf('flutterwave') &&
    kenya.skills.some((s) => s.name === 'Mobile money payments'),
  JSON.stringify(kenya),
)
const uganda = countryPackFor('UG')
check(
  'Uganda: Flutterwave but not Paystack, which doesn’t serve it',
  uganda.payments.includes('flutterwave') && !uganda.payments.includes('paystack'),
  JSON.stringify(uganda.payments),
)
const egypt = countryPackFor('EG')
check(
  'Egypt: no African provider that doesn’t serve it',
  !egypt.payments.some((id) => id === 'paystack' || id === 'flutterwave'),
)
const india = countryPackFor('IN')
check(
  'India: Razorpay first, a UPI QR method, the UPI and cash-on-delivery skills',
  india.payments[0] === 'razorpay' &&
    india.methods.some((m) => m.label.includes('UPI')) &&
    india.skills.some((s) => s.name === 'UPI payments') &&
    india.skills.some((s) => s.name === 'Confirm cash on delivery'),
  JSON.stringify(india),
)
const nepal = countryPackFor('NP')
check(
  'Nepal: Khalti and eSewa first',
  nepal.payments.slice(0, 2).join() === 'khalti,esewa' && !nepal.payments.includes('razorpay'),
  JSON.stringify(nepal.payments),
)
const japan = countryPackFor('JP')
check(
  'A country without a pack (Japan) still gets the global one',
  japan.places.join() === 'Everywhere' && japan.payments.includes('stripe') && japan.skills.length > 0,
  JSON.stringify(japan),
)
const germany = countryPackFor('DE')
check(
  'Germany: Mollie first, the 14-day cancel and privacy skills',
  germany.payments[0] === 'mollie' &&
    germany.skills.some((s) => s.name === 'Cancel within 14 days') &&
    germany.skills.some((s) => s.name === 'Privacy requests'),
  JSON.stringify(germany),
)
check('No country at all: the global pack', countryPackFor(null).places.join() === 'Everywhere')

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
