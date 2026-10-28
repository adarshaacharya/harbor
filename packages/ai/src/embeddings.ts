import { ModelRouterEmbeddingModel } from '@mastra/core/llm'
import { type AiSettingsRow, type Db, decryptSecret, getAiSettingsCached } from '@omni/db'
import { recordDirectCall } from './usage.ts'

/** Used when a shop has not picked an embedding model and the server has an OpenAI key. */
const DEFAULT_EMBEDDING = 'openai/text-embedding-3-small'

/** Inputs are cut to this many characters; well inside every provider's token limit. */
const MAX_CHARS = 6_000

export type Embedder = { id: string; model: ModelRouterEmbeddingModel }

/**
 * The shop's embedding model, or undefined when none is set up (then search falls back to words).
 * Key: the saved embedding key, else the chat key when it is the same provider, else the provider's env var.
 */
export function embedderFor(settings: AiSettingsRow): Embedder | undefined {
  const provider = settings.embeddingProvider
  if (!provider) {
    return process.env.OPENAI_API_KEY
      ? { id: DEFAULT_EMBEDDING, model: new ModelRouterEmbeddingModel(DEFAULT_EMBEDDING) }
      : undefined
  }
  if (!settings.embeddingModel) return undefined
  const saved = settings.embeddingKeyEncrypted ?? (settings.provider === provider ? settings.apiKeyEncrypted : null)
  const apiKey = saved ? decryptSecret(saved) : undefined
  return {
    id: `${provider}/${settings.embeddingModel}`,
    model: new ModelRouterEmbeddingModel({
      providerId: provider,
      modelId: settings.embeddingModel,
      url: provider === 'custom' ? (settings.embeddingBaseUrl ?? undefined) : undefined,
      apiKey: apiKey ?? (provider === 'custom' ? 'none' : undefined),
    }),
  }
}

/** What the embeddings are for, as the AI usage page lists it. */
export type EmbedPurpose = 'search-indexing' | 'search' | 'search-check'

/** About four characters a token, for providers that don't report the tokens they bill. */
const guessTokens = (texts: string[]) => Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4)

/** Embeddings for the texts, in order. Each request's tokens and cost are recorded for the AI usage page. */
export async function embedWith(embedder: Embedder, texts: string[], purpose: EmbedPurpose) {
  const values = texts.map((t) => t.slice(0, MAX_CHARS))
  const per = Math.max(1, Math.min(100, Number(await embedder.model.maxEmbeddingsPerCall) || 100))
  const slash = embedder.id.indexOf('/')
  const embeddings: number[][] = []
  for (let i = 0; i < values.length; i += per) {
    const batch = values.slice(i, i + per)
    const result = await embedder.model.doEmbed({ values: batch })
    embeddings.push(...result.embeddings)
    await recordDirectCall({
      source: 'search',
      agent: purpose,
      provider: embedder.id.slice(0, slash),
      model: embedder.id.slice(slash + 1),
      inputTokens: result.usage?.tokens ?? guessTokens(batch),
    })
  }
  return embeddings
}

/** The query's embedding with the shop's model, or undefined when the shop has none or the call fails. */
export async function embedQuery(db: Db, text: string) {
  try {
    const embedder = embedderFor(await getAiSettingsCached(db))
    if (!embedder) return undefined
    const [values] = await embedWith(embedder, [text], 'search')
    return values ? { model: embedder.id, values } : undefined
  } catch (err) {
    console.warn('embedding the search failed, searching by words only:', err instanceof Error ? err.message : err)
    return undefined
  }
}

/** Embeds a short text to check a provider, model and key. Returns the vector size. */
export async function testEmbedder(embedder: Embedder) {
  const [values] = await embedWith(embedder, ['maroon cotton kurta, size M'], 'search-check')
  if (!values?.length) throw new Error('The model returned no embedding')
  return values.length
}
