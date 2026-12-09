import { saveUpload, sniffImage } from '@harbor/storage'
import { fetchPublic } from './net.ts'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/**
 * Downloads a photo link into /uploads. Only public addresses (each redirect is checked again), only real images,
 * at most 8 MB; anything else is skipped and the product goes without it.
 */
export async function fetchImage(raw: string) {
  try {
    const { res, bytes } = await fetchPublic(raw, MAX_IMAGE_BYTES, 'image/*')
    const type = res.ok && bytes ? sniffImage(bytes) : null
    return type && bytes ? await saveUpload(bytes, type) : null
  } catch {
    // A broken or unsafe link only costs that photo.
    return null
  }
}

/** Fetches each product's photo links, a few products at a time. */
export async function fetchImages(lists: string[][]) {
  const out: string[][] = []
  for (let i = 0; i < lists.length; i += 6) {
    const batch = lists.slice(i, i + 6)
    out.push(
      ...(await Promise.all(
        batch.map(async (urls) => (await Promise.all(urls.map(fetchImage))).filter((u): u is string => Boolean(u))),
      )),
    )
  }
  return out
}
