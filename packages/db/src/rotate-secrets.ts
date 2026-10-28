import { getDb, rotateSecrets } from './index.ts'

// Re-encrypts every stored secret with the current ENCRYPTION_KEY. Keep the old key in ENCRYPTION_KEYS_OLD
// until this has run, then remove it.
const changed = await rotateSecrets(getDb())
console.log(`Re-encrypted ${changed} secret${changed === 1 ? '' : 's'} with the current ENCRYPTION_KEY.`)
process.exit(0)
