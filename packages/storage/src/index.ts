import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { env } from '@omni/env'
import type { UPLOAD_TYPES } from '@omni/shared'

/** File types we keep, by extension. Anything else is stored as .bin and served as a download. */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
}
const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]))

/**
 * Where uploads live: UPLOAD_DIR, or data/uploads at the repo root in development (found by walking
 * up to pnpm-workspace.yaml), so the server and the worker share one folder whatever their cwd.
 */
export function uploadDir() {
  if (env.UPLOAD_DIR) return resolve(env.UPLOAD_DIR)
  let dir = process.cwd()
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir)
    if (parent === dir) return resolve('data/uploads')
    dir = parent
  }
  return join(dir, 'data/uploads')
}

/** Checks magic bytes, so a renamed file cannot pass as an image. */
export function sniffImage(bytes: Uint8Array): (typeof UPLOAD_TYPES)[number] | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42)
    return 'image/webp'
  return null
}

/** "audio/ogg; codecs=opus" → "audio/ogg". */
const baseType = (mimeType: string) => mimeType.split(';')[0]?.trim().toLowerCase() ?? ''

/** Saves a file under a random, unguessable name and returns its public path, e.g. "/uploads/ab12….jpg". */
export async function saveUpload(bytes: Uint8Array, mimeType: string) {
  const ext = EXTENSIONS[baseType(mimeType)] ?? 'bin'
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  const dir = uploadDir()
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), bytes)
  return `/uploads/${name}`
}

/** Reads a stored upload back, e.g. to hand it to WhatsApp. */
export async function readUpload(path: string) {
  const name = basename(path)
  if (!/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(name)) throw new Error(`not an upload path: ${path}`)
  const bytes = await readFile(join(uploadDir(), name))
  return { bytes: new Uint8Array(bytes), mimeType: mimeTypeOf(name) }
}

export function mimeTypeOf(path: string) {
  return TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream'
}
