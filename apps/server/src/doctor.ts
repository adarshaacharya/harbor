import { getDb, schema } from '@harbor/db'
import { ownerClaim, setupLink } from './owner-claim.ts'
import { systemChecks } from './system-checks.ts'

/**
 * `node apps/server/dist/doctor.js`: what is and isn't working on this install, with what to do about it. Only
 * looks; changes nothing. The same list as Settings → System, for when the app itself can't be opened.
 */
const MARK = { ok: '✓', warn: '!', error: '✗', off: '–' } as const

const db = getDb()
let failed = false
try {
  const checks = await systemChecks(db)
  for (const c of checks) console.log(`${MARK[c.status]} ${c.label.padEnd(13)} ${c.detail}`)
  failed = checks.some((c) => c.status === 'error')

  const owner = await db.$count(schema.users).catch(() => null)
  if (owner === 0) {
    const how = ownerClaim === 'code' ? `open ${setupLink}` : 'open the app and create the owner account'
    console.log(`${MARK.warn} ${'Owner'.padEnd(13)} No owner yet · ${how}`)
  }
} catch (err) {
  console.error(`${MARK.error} Couldn’t run the checks: ${err instanceof Error ? err.message : err}`)
  failed = true
}
console.log(failed ? '\nSomething needs fixing (✗ above).' : '\nNothing is broken.')
process.exit(failed ? 1 : 0)
