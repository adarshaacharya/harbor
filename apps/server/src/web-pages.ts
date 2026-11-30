import { assertPublicUrl, UnsafeUrlError } from '@omni/connectors'
import { SourceError } from './knowledge-files.ts'

/**
 * Reading public web pages: a page's readable text for the AI's knowledge, or its raw HTML to find links. Every
 * hop is checked to be a public address (no private networks), with a size cap and a timeout.
 */
const MAX_PAGE_BYTES = 3 * 1024 * 1024
const FETCH_TIMEOUT_MS = 12_000

export async function assertPublic(raw: string) {
  try {
    return await assertPublicUrl(raw)
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw new SourceError(err.message)
    throw err
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Readable text from a web page: drops scripts, styles, navigation and footers, keeps headings and paragraphs as lines. */
export function htmlToText(html: string) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim()
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, code: string) => {
      if (code.startsWith('#')) {
        const n = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
        return Number.isFinite(n) ? String.fromCodePoint(n) : m
      }
      return ENTITIES[code.toLowerCase()] ?? m
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title, text: body }
}

/** A page's raw body and where it ended up, following up to three redirects by hand, each hop checked public. */
export async function fetchHtml(raw: string, accept = 'text/html,text/plain') {
  let url = await assertPublic(raw)
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'OmniInbox/1.0 (knowledge import)', Accept: accept },
    }).catch(() => {
      throw new SourceError('The website did not respond')
    })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = await assertPublic(new URL(location, url).toString())
      continue
    }
    if (!res.ok) throw new SourceError(`The website answered ${res.status}`)
    const type = res.headers.get('content-type') ?? ''
    if (Number(res.headers.get('content-length') ?? 0) > MAX_PAGE_BYTES) throw new SourceError('That page is too large')
    const body = await res.text()
    if (body.length > MAX_PAGE_BYTES) throw new SourceError('That page is too large')
    return { url: url.toString(), type, body }
  }
  throw new SourceError('Too many redirects')
}

/** A page's readable text and title. */
export async function fetchPage(raw: string) {
  const page = await fetchHtml(raw)
  if (!/text\/html|text\/plain|application\/xhtml/.test(page.type)) throw new SourceError('That link is not a web page')
  return page.type.includes('text/plain') ? { title: undefined, text: page.body.trim() } : htmlToText(page.body)
}
