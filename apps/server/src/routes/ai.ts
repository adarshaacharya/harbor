import { zValidator } from '@hono/zod-validator'
import { resolveModel, testModel, testReply } from '@omni/ai'
import { type AiSettingsRow, aiSettings, clearAiSettingsCache, type Db, encryptSecret, getAiSettings } from '@omni/db'
import { type AiSettings, aiModelBody, type PlaygroundReply, playgroundBody, updateAiSettingsBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const toSettings = (row: AiSettingsRow): AiSettings => ({
  enabled: row.enabled,
  assistantName: row.assistantName,
  tone: row.tone,
  language: row.language,
  instructions: row.instructions,
  avoid: row.avoid,
  business: row.business,
  provider: row.provider,
  model: row.model,
  baseUrl: row.baseUrl,
  apiKeyHint: row.apiKeyHint,
  envModel: process.env.AI_MODEL ?? 'deepseek/deepseek-flash',
})

/** Provider errors can be long JSON; the first readable line is enough for the settings page. */
function modelError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  if (/401|unauthori[sz]ed|invalid.*key|incorrect api key/i.test(message)) return 'The API key was not accepted'
  if (/404|not.?found|does not exist/i.test(message)) return 'The provider does not know that model'
  if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(message)) return 'Could not reach the provider'
  return message.split('\n')[0]?.slice(0, 200) ?? 'The model did not answer'
}

export function aiRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/settings', can('read', 'Workspace'), async (c) => c.json(toSettings(await getAiSettings(db))))

  app.patch('/settings', can('update', 'Workspace'), zValidator('json', updateAiSettingsBody), async (c) => {
    await getAiSettings(db)
    const [row] = await db.update(aiSettings).set(c.req.valid('json')).returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(toSettings(row))
  })

  app.put('/model', can('update', 'Workspace'), zValidator('json', aiModelBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    // A new provider never inherits the old provider's key.
    const key = apiKey !== undefined ? apiKey : provider === saved.provider ? undefined : null
    const [row] = await db
      .update(aiSettings)
      .set({
        provider,
        model: provider ? model : null,
        baseUrl: provider === 'custom' ? (baseUrl ?? null) : null,
        ...(key !== undefined
          ? { apiKeyEncrypted: key ? encryptSecret(key) : null, apiKeyHint: key ? key.slice(-4) : null }
          : {}),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(toSettings(row))
  })

  // Checks a provider, model and key before saving. A blank key tests the saved one, then the env var.
  app.post('/model/test', can('update', 'Workspace'), zValidator('json', aiModelBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const sameProvider = provider === saved.provider
    const candidate: AiSettingsRow = {
      ...saved,
      provider,
      model,
      baseUrl: baseUrl ?? null,
      apiKeyEncrypted: apiKey ? encryptSecret(apiKey) : sameProvider ? saved.apiKeyEncrypted : null,
    }
    try {
      const reply = await testModel(await resolveModel(candidate))
      return c.json({ ok: true, reply })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  // Admins try the assistant with the live settings. Nothing is sent or saved.
  app.post('/playground', can('update', 'Workspace'), zValidator('json', playgroundBody), async (c) => {
    try {
      const reply = await testReply(c.req.valid('json').messages)
      return c.json(reply satisfies PlaygroundReply)
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  return app
}
