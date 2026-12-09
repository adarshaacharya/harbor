/**
 * Copies every file kept on disk (UPLOAD_DIR) into the S3-compatible bucket, under the same names, so links
 * already saved keep working. Safe to run again. Run after setting the S3_* settings:
 *   pnpm --filter @harbor/storage move-to-bucket
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { storageConfigured } from '@harbor/env'
import { putUpload, uploadDir } from './index.ts'

if (!storageConfigured) {
  console.error('Set S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY first.')
  process.exit(1)
}
const dir = uploadDir()
const names = await readdir(dir).catch(() => [] as string[])
let moved = 0
for (const name of names) {
  if (!/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(name)) continue
  await putUpload(name, new Uint8Array(await readFile(join(dir, name))))
  moved++
  if (moved % 50 === 0) console.info(`${moved} of ${names.length}…`)
}
console.info(`Copied ${moved} files from ${dir} to the bucket. The files on disk can be removed once you've checked.`)
