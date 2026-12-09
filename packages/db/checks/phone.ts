/**
 * Checks reading phone numbers the way customers type them, for shops in different countries: the standard form,
 * which numbers are refused, and matching the same phone written two ways (including numbers saved before).
 *
 *   pnpm --filter @harbor/db check:phone
 */

import { log } from '@harbor/log'
import { phoneProblem, samePhone, standardPhone } from '@harbor/shared'

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const is = (name: string, got: unknown, want: unknown) =>
  check(name, got === want, `got ${String(got)}, want ${String(want)}`)

log.info('# Phone checks\n')
is('Nepal mobile typed locally', standardPhone('984-1234567', 'NP'), '+9779841234567')
is('Nepal mobile with the code and spaces', standardPhone('+977 984 1234567', 'NP'), '+9779841234567')
is('India mobile with a leading 0', standardPhone('09812345678', 'IN'), '+919812345678')
is('US number in brackets', standardPhone('(415) 555-0132', 'US'), '+14155550132')
is('UK mobile', standardPhone('07700 900123', 'GB'), '+447700900123')
is('Kenya mobile', standardPhone('0712 345678', 'KE'), '+254712345678')
is('A number from abroad keeps its own country', standardPhone('+44 7700 900123', 'NP'), '+447700900123')
is('No shop country, no code: not readable', standardPhone('9841234567', null), null)
check('Too short is refused', phoneProblem('12345', 'NP') !== null)
check('Letters are refused', phoneProblem('call me', 'IN') !== null)
check('A real local number is fine', phoneProblem('9841234567', 'NP') === null)
check('A real US number is fine', phoneProblem('415-555-0132', 'US') === null)
check('Same Nepal phone, local and international', samePhone('9841234567', '+977 984-1234567', 'NP'))
check('WhatsApp id (digits with the code) and a local number', samePhone('9779841234567', '9841234567', 'NP'))
check('Different numbers don’t match', !samePhone('9841234567', '9841234568', 'NP'))
check('Old saved numbers still match by their last digits', samePhone('555-1234', '977 555 1234', null))
check('Too few digits never match', !samePhone('12345', '12345', 'NP'))

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
