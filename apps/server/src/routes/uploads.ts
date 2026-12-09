import { fileKind, MAX_FILE_BYTES, MAX_UPLOAD_BYTES } from '@harbor/shared'
import { saveUpload, sniffFile, sniffImage } from '@harbor/storage'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv } from '../auth.ts'
import { forbidden } from '../authorize.ts'

/** Rejects oversized requests before they are read into memory. */
export const imageBodyLimit = bodyLimit({
  maxSize: MAX_UPLOAD_BYTES + 64 * 1024,
  onError: (c) => c.json({ error: 'Images can be up to 5 MB' }, 413),
})

/** Validates and stores one image from a multipart "file" field. Shared with the widget's visitor uploads. */
export async function storeImage(c: Context) {
  const body = await c.req.parseBody()
  const file = body.file
  if (!(file instanceof File)) return c.json({ error: 'Attach an image as "file"' }, 400)
  if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: 'Images can be up to 5 MB' }, 413)

  const bytes = new Uint8Array(await file.arrayBuffer())
  const type = sniffImage(bytes)
  if (!type) return c.json({ error: 'Use a JPG, PNG, WebP or GIF image' }, 415)
  return c.json({ path: await saveUpload(bytes, type) }, 201)
}

/** Product photos and images teammates attach to replies, served at /uploads/<random name>. */
export function uploadRoutes() {
  const app = new Hono<AuthEnv>()

  app.post('/', imageBodyLimit, async (c) => {
    const ability = c.get('ability')
    if (!ability.can('update', 'Product') && !ability.can('create', 'Message')) return forbidden(c)
    return storeImage(c)
  })

  // A document, audio or video a teammate sends in a reply (photos go through POST / above).
  app.post(
    '/file',
    bodyLimit({
      maxSize: MAX_FILE_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'Files can be up to 16 MB' }, 413),
    }),
    async (c) => {
      if (!c.get('ability').can('create', 'Message')) return forbidden(c)
      const body = await c.req.parseBody()
      const file = body.file
      if (!(file instanceof File)) return c.json({ error: 'Attach a file as "file"' }, 400)
      if (file.size > MAX_FILE_BYTES) return c.json({ error: 'Files can be up to 16 MB' }, 413)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const mimeType = sniffFile(bytes, file.name)
      if (!mimeType) return c.json({ error: 'Send a photo, PDF, Word, Excel, CSV, audio or video file' }, 415)
      const path = await saveUpload(bytes, mimeType)
      return c.json({ path, mimeType, kind: fileKind(mimeType), name: file.name.slice(0, 120) }, 201)
    },
  )

  return app
}
