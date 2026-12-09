import { type AiSettingsRow, getAiSettingsCached, getDb } from '@harbor/db'
import type { TracingContext } from '@mastra/core/observability'
import type { RequestContext } from '@mastra/core/request-context'
import { webFetchTool } from '@mastra/core/tools'
import { getMastra } from '../index.ts'

/** One web result: where, what it's called, a line from it, and when it was published if the search says. */
export type WebResult = { url: string; title: string; snippet: string }

/** A page's readable text, its title and publish date (from its meta tags), cut to what a model reads. */
export type WebPage = { url: string; title: string; text: string; publishedAt: string | null }

/**
 * Where a market report searches the web. The shop's own AI provider does it when it can, so most shops need no new
 * service: OpenAI, Anthropic, Google and xAI through Mastra's `webSearchTool` (the provider's own search), OpenRouter
 * through its `:online` models (any model, billed on the shop's OpenRouter key). Others get a report from their own
 * data, with `note` saying why. Checks and tests swap in recorded pages (setSearchBackend).
 */
export type SearchBackend = {
  kind: 'native' | 'openrouter' | 'fixtures' | 'none'
  note: string | null
  search(query: string, ctx: SearchCtx): Promise<WebResult[]>
  read(url: string): Promise<WebPage | null>
}
export type SearchCtx = { requestContext: RequestContext; tracingContext?: TracingContext }

const NATIVE = new Set(['openai', 'anthropic', 'google', 'xai'])
/** Characters of a page a model reads (about 4k tokens). */
const PAGE_CHARS = 16_000

let override: SearchBackend | null = null
/** For checks and tests: search and read recorded pages instead of the web. */
export const setSearchBackend = (backend: SearchBackend | null) => {
  override = backend
}

export async function searchBackend(): Promise<SearchBackend> {
  if (override) return override
  const settings = await getAiSettingsCached(getDb())
  if (settings.provider && NATIVE.has(settings.provider)) return webBackend('native', settings)
  if (settings.provider === 'openrouter') return webBackend('openrouter', settings)
  return {
    kind: 'none',
    note: 'Your AI provider has no web search, so this report uses your own data only.',
    search: async () => [],
    read: async () => null,
  }
}

function webBackend(kind: 'native' | 'openrouter', settings: AiSettingsRow): SearchBackend {
  return {
    kind,
    note: null,
    async search(query, { requestContext, tracingContext }) {
      // The searcher agent: the provider's search tool (native) or an online model (OpenRouter) finds pages; we keep
      // only where they are. What it writes about them is not used: claims come from reading the pages ourselves.
      requestContext.set('searchKind', kind)
      requestContext.set('searchModel', kind === 'openrouter' ? `${settings.model}:online` : settings.model)
      const result = await getMastra()
        .getAgentById('trends-searcher')
        .generate(`Search the web for: ${query}\nList the most relevant recent pages, one line each.`, {
          requestContext,
          tracingContext,
          maxSteps: 3,
        })
      const fromSources = result.sources.flatMap((s) =>
        s.payload.url ? [{ url: s.payload.url, title: s.payload.title ?? '', snippet: '' }] : [],
      )
      // Some providers only write links into the text.
      const fromText = [...result.text.matchAll(/\bhttps?:\/\/[^\s)\]>"']+/g)].map((m) => ({
        url: m[0].replace(/[.,;]+$/, ''),
        title: '',
        snippet: '',
      }))
      return [...fromSources, ...fromText]
    },
    read: readPage,
  }
}

/** A public page's text through Mastra's webFetchTool (http(s) only, private addresses refused). */
export async function readPage(url: string): Promise<WebPage | null> {
  const execute = webFetchTool.execute
  if (!execute) return null
  const res = (await execute({ url }, {} as never).catch(() => null)) as {
    content?: string
    ok?: boolean
    isError?: boolean
    contentType?: string | null
  } | null
  if (!res?.content || res.isError || res.ok === false) return null
  if (res.contentType && !/html|text/.test(res.contentType)) return null
  return { url, ...pageText(res.content) }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

/** The readable text of an HTML page: no scripts, styles or tags, entities decoded, spaces collapsed. */
export function pageText(html: string): Omit<WebPage, 'url'> {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? ''
  const published =
    html.match(/<meta[^>]+(?:article:published_time|datePublished|pubdate|date)["'][^>]*content=["']([^"']+)/i)?.[1] ??
    html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] ??
    null
  const text = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&([a-z]+|#\d+);/gi, (m, e: string) =>
      e.startsWith('#') ? String.fromCharCode(Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
    )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
  const at = published ? new Date(published) : null
  return {
    title: decode(title),
    text: text.slice(0, PAGE_CHARS),
    publishedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString().slice(0, 10) : null,
  }
}

const decode = (s: string) => s.replace(/&([a-z]+);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m)
