import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_UPLOAD_BYTES, type UPLOAD_TYPES } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const EXTENSIONS: Record<(typeof UPLOAD_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** Magic bytes, so a renamed file cannot pass as an image. */
function sniff(bytes: Uint8Array): (typeof UPLOAD_TYPES)[number] | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42)
    return 'image/webp'
  return null
}

/**
 * Product photos, stored on local disk under UPLOAD_DIR and served at /uploads/<random name>.
 * Names are random and unguessable; the files are public so channels like WhatsApp can fetch them.
 */
export function uploadRoutes({ dir }: { dir: string }) {
  const app = new Hono<AuthEnv>()

  app.post('/', can('update', 'Product'), async (c) => {
    const body = await c.req.parseBody()
    const file = body.file
    if (!(file instanceof File)) return c.json({ error: 'Attach an image as "file"' }, 400)
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: 'Images can be up to 5 MB' }, 413)

    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = sniff(bytes)
    if (!type) return c.json({ error: 'Use a JPG, PNG, WebP or GIF image' }, 415)

    const name = `${randomBytes(16).toString('hex')}.${EXTENSIONS[type]}`
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, name), bytes)
    return c.json({ path: `/uploads/${name}` }, 201)
  })

  return app
}
