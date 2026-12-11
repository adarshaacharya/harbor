import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { env, publicUrl, storageConfigured } from '@harbor/env'
import type { UPLOAD_TYPES } from '@harbor/shared'
import { AwsClient } from 'aws4fetch'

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
  'text/csv': 'csv',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'txt',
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

/**
 * An upload's address on the open internet, for channels that fetch files by link (WhatsApp cards); undefined
 * while the app runs on a local or private address, where they couldn't reach it.
 */
export function publicLink(path: string) {
  const base = new URL(publicUrl)
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])|\.(local|localhost|test)$/
  if (base.protocol !== 'https:' || local.test(base.hostname)) return undefined
  return new URL(path, `${publicUrl}/`).toString()
}

/** A plain file name to use in the assistant's sandbox. */
export const safeFileName = (name: string) =>
  name
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-80) || 'file'

/** What a file for the assistant really is, from its first bytes (and name, for text): Excel, CSV, PDF or an image. */
export function assistantFileType(bytes: Uint8Array, name: string) {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  const image = sniffImage(bytes)
  if (image) return image
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (starts(0x50, 0x4b, 0x03, 0x04) && /\.xlsx$/i.test(name))
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (starts(0xd0, 0xcf, 0x11, 0xe0) && /\.xls$/i.test(name)) return 'application/vnd.ms-excel'
  if (/\.(csv|txt)$/i.test(name) && !bytes.subarray(0, 4096).includes(0)) return 'text/csv'
  return null
}

/**
 * What a file a teammate sends really is, from its first bytes (and name, where formats share a container):
 * a photo, a document (PDF, Word, Excel, CSV, text), audio (MP3, M4A, OGG, AAC, AMR) or video (MP4, 3GP).
 * Null for anything else, so a renamed program can't pass as a document.
 */
export function sniffFile(bytes: Uint8Array, name: string) {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const image = sniffImage(bytes)
  if (image) return image
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf'
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    return null
  }
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) {
    if (ext === 'doc') return 'application/msword'
    if (ext === 'xls') return 'application/vnd.ms-excel'
    return null
  }
  if (starts(0x49, 0x44, 0x33) || starts(0xff, 0xfb) || starts(0xff, 0xf3) || starts(0xff, 0xf2)) return 'audio/mpeg'
  if (starts(0xff, 0xf1) || starts(0xff, 0xf9)) return 'audio/aac'
  if (starts(0x4f, 0x67, 0x67, 0x53)) return 'audio/ogg'
  if (starts(0x23, 0x21, 0x41, 0x4d, 0x52)) return 'audio/amr'
  // MP4-family files say what they are in an "ftyp" box at byte 4.
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12))
    if (brand.startsWith('M4A')) return 'audio/mp4'
    if (brand.startsWith('3g')) return 'video/3gpp'
    return 'video/mp4'
  }
  const text = !bytes.subarray(0, 4096).includes(0)
  if (text && ext === 'csv') return 'text/csv'
  if (text && ext === 'txt') return 'text/plain'
  return null
}

/** Files the assistant takes (an owner's spreadsheet, PDF or photo) can be up to this size. */
export const MAX_ASSISTANT_FILE = 20 * 1024 * 1024

/** "audio/ogg; codecs=opus" → "audio/ogg". */
const baseType = (mimeType: string) => mimeType.split(';')[0]?.trim().toLowerCase() ?? ''

/**
 * Files live in an S3-compatible bucket (R2, S3, B2, MinIO) when one is set up, else on disk. Either way a
 * file's public path stays "/uploads/<name>", so saved links keep working if a shop moves to a bucket.
 */
let s3: AwsClient | undefined
const bucket = () => {
  s3 ??= new AwsClient({
    accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    service: 's3',
    region: env.S3_REGION,
  })
  return s3
}
/**
 * Where a stored file lives, from its path: "/uploads/<name>" is public (photos, chat files), "/private/<name>" is
 * opened only through a signed-in route or a signed link (saved reports' files). Private files sit in a "private"
 * folder inside the uploads folder (so the same volume keeps them) that /uploads never serves.
 */
type Area = 'uploads' | 'private'
const areaOf = (path: string): Area => (path.startsWith('/private/') ? 'private' : 'uploads')

/** Path-style object URL, which every S3-compatible service accepts. */
const objectUrl = (name: string, area: Area = 'uploads') =>
  `${(env.S3_ENDPOINT ?? '').replace(/\/$/, '')}/${env.S3_BUCKET}/${area}/${encodeURIComponent(name)}`

const diskPath = (name: string, area: Area) =>
  area === 'private' ? join(uploadDir(), 'private', name) : join(uploadDir(), name)

/** "/uploads/ab12….jpg" → "ab12….jpg", refusing anything that isn't one of our names. */
export function uploadName(path: string) {
  const name = basename(path)
  if (!/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(name)) throw new Error(`not an upload path: ${path}`)
  return name
}

/** Saves a file under a random, unguessable name and returns its public path, e.g. "/uploads/ab12….jpg". */
export async function saveUpload(bytes: Uint8Array, mimeType: string) {
  const ext = EXTENSIONS[baseType(mimeType)] ?? 'bin'
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  await putUpload(name, bytes)
  return `/uploads/${name}`
}

/** Saves a private file (a saved report's) under a random name; returns "/private/<name>". */
export async function savePrivateFile(bytes: Uint8Array, mimeType: string) {
  const ext = EXTENSIONS[baseType(mimeType)] ?? 'bin'
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  await putUpload(name, bytes, 'private')
  return `/private/${name}`
}

/** Stores bytes under a name we chose, in the bucket or on disk. */
export async function putUpload(name: string, bytes: Uint8Array, area: Area = 'uploads') {
  if (storageConfigured) {
    const res = await bucket().fetch(objectUrl(name, area), {
      method: 'PUT',
      body: bytes,
      headers: { 'Content-Type': mimeTypeOf(name) },
    })
    if (!res.ok) throw new Error(`file storage refused the upload (${res.status})`)
    return
  }
  const file = diskPath(name, area)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, bytes)
}

/** Reads a stored file back (public or private), e.g. to hand it to WhatsApp or attach it to an email. */
export async function readUpload(path: string) {
  const name = uploadName(path)
  const area = areaOf(path)
  if (storageConfigured) {
    const res = await bucket().fetch(objectUrl(name, area))
    if (!res.ok) throw new Error(`upload not found: ${name} (${res.status})`)
    return { bytes: new Uint8Array(await res.arrayBuffer()), mimeType: mimeTypeOf(name) }
  }
  const bytes = await readFile(diskPath(name, area))
  return { bytes: new Uint8Array(bytes), mimeType: mimeTypeOf(name) }
}

/** Streams an upload from the bucket for /uploads/<name>; null when it doesn't exist. */
export async function openUpload(name: string) {
  const res = await bucket().fetch(objectUrl(uploadName(name)))
  if (res.status === 404) return null
  if (!res.ok || !res.body) throw new Error(`file storage answered ${res.status}`)
  return { body: res.body, size: res.headers.get('content-length'), mimeType: mimeTypeOf(name) }
}

/** Removes a stored file nothing points to any more (public or private). Missing files are fine. */
export async function deleteUpload(path: string) {
  const name = uploadName(path)
  const area = areaOf(path)
  if (storageConfigured) {
    const res = await bucket().fetch(objectUrl(name, area), { method: 'DELETE' })
    if (!res.ok && res.status !== 404) throw new Error(`file storage refused the delete (${res.status})`)
    return
  }
  await rm(diskPath(name, area), { force: true })
}

export function mimeTypeOf(path: string) {
  return TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream'
}
