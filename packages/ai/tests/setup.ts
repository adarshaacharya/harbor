import { existsSync } from 'node:fs'

// The install's settings (database, storage), as `pnpm dev` reads them; before any package reads `env`.
const file = new URL('../../../.env', import.meta.url)
if (existsSync(file)) process.loadEnvFile(file)

/**
 * Tests never call an AI: a model call costs the shop owner real money, and what the AI says is measured by the
 * evals. Any request to an AI provider or gateway fails at once, so a test that reaches one fails loudly instead of
 * spending. Installed before anything else reads `fetch` (the HTTP client keeps the first one it sees).
 */
const AI_HOSTS =
  /(^|\.)(openrouter\.ai|ai-gateway\.vercel\.sh|typesafe\.ai|openai\.com|anthropic\.com|generativelanguage\.googleapis\.com|groq\.com|deepseek\.com|mistral\.ai|x\.ai|together\.xyz|fireworks\.ai|cohere\.(ai|com)|perplexity\.ai|cerebras\.ai|nvidia\.com)$/
const realFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (AI_HOSTS.test(url.hostname)) {
    return Promise.reject(
      new Error(`Tests make no AI calls (blocked ${url.hostname}): mock it, or measure it in an eval`),
    )
  }
  return realFetch(input, init)
}

// Nothing is really queued in tests.
const { setJobQueue } = await import('../src/job-queue.ts')
setJobQueue({ send: async () => null })
