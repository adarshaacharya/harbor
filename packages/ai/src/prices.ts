/**
 * Prices for the AI calls that are not chat model calls: embeddings (search by meaning) and speech to text.
 * The chat models' price list doesn't cover most of them. Dollars per million tokens, or per hour of audio.
 * Sources (checked 2026-10-28): OpenAI, Gemini and TypeSafe pricing pages, Google's Gemini Embedding launch post, Groq's
 * model pages.
 */
type Rate = { input?: number; output?: number; hour?: number; minSeconds?: number }

const RATES: Record<string, Rate> = {
  'openai/text-embedding-3-small': { input: 0.02 },
  'openai/text-embedding-3-large': { input: 0.13 },
  'openai/text-embedding-ada-002': { input: 0.1 },
  'openrouter/openai/text-embedding-3-small': { input: 0.02 },
  'openrouter/openai/text-embedding-3-large': { input: 0.13 },
  'vercel/openai/text-embedding-3-small': { input: 0.02 },
  'vercel/google/gemini-embedding-001': { input: 0.15 },
  'google/gemini-embedding-001': { input: 0.15 },
  'google/gemini-embedding-2': { input: 0.2 },
  'mistral/mistral-embed': { input: 0.1 },
  'openai/whisper-1': { hour: 0.36 },
  // Billed by tokens; OpenAI's per-minute estimate covers a reply that doesn't report them.
  'openai/gpt-4o-transcribe': { input: 2.5, output: 10, hour: 0.36 },
  'openai/gpt-4o-mini-transcribe': { input: 1.25, output: 5, hour: 0.18 },
  // Through the gateways at the same per-token prices (OpenRouter adds its fee when credit is bought).
  'openrouter/openai/gpt-4o-transcribe': { input: 2.5, output: 10, hour: 0.36 },
  'openrouter/openai/gpt-4o-mini-transcribe': { input: 1.25, output: 5, hour: 0.18 },
  'openrouter/openai/whisper-1': { hour: 0.36 },
  'vercel/openai/gpt-4o-transcribe': { hour: 0.36 },
  'vercel/openai/gpt-4o-mini-transcribe': { hour: 0.18 },
  'vercel/openai/whisper-1': { hour: 0.36 },
  // Groq bills every request as at least 10 seconds of audio.
  'groq/whisper-large-v3-turbo': { hour: 0.04, minSeconds: 10 },
  'groq/whisper-large-v3': { hour: 0.111, minSeconds: 10 },
}

/** What a call costs in US dollars, or null when the model's price is unknown (the owner can set one). */
export function priceCall(
  provider: string,
  model: string,
  use: { inputTokens?: number; outputTokens?: number; audioSeconds?: number },
) {
  // TypeSafe prices every Jev version the same, input tokens only; the gateways pass that price on.
  const jev =
    provider === 'typesafe' ||
    ((provider === 'openrouter' || provider === 'vercel') && /typesafe(-ai)?\/jev/.test(model))
  const rate = jev ? { input: 0.042 } : RATES[`${provider}/${model}`]
  if (!rate) return null
  const tokens = (use.inputTokens ?? 0) + (use.outputTokens ?? 0)
  if (rate.hour !== undefined && (rate.input === undefined || tokens === 0)) {
    return (Math.max(use.audioSeconds ?? 0, rate.minSeconds ?? 0) / 3600) * rate.hour
  }
  return ((use.inputTokens ?? 0) * (rate.input ?? 0) + (use.outputTokens ?? 0) * (rate.output ?? 0)) / 1e6
}
