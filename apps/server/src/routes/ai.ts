import { zValidator } from '@hono/zod-validator'
import {
  assistantChatMessages,
  assistantChatTitle,
  decideWithJev,
  embedderFor,
  forgetAssistantChat,
  NotYourRunError,
  observeShopAssistantChat,
  putInSandbox,
  resolveModel,
  rewriteDraft,
  runPracticeChat,
  silentWav,
  stopShopAssistantChat,
  streamShopAssistantChat,
  streamTestReply,
  testEmbedder,
  testModel,
  testPhotoModel,
  toAISdkStream,
  transcribeWith,
} from '@omni/ai'
import {
  type AiEachSetup,
  type AiSettingsRow,
  aiModelReady,
  aiMonthStatus,
  aiPhotoReady,
  aiSettings,
  aiUsageReport,
  and,
  assistantChats,
  canRunJobs,
  clearAiLimitCache,
  clearAiSettingsCache,
  type Db,
  decryptSecret,
  desc,
  eachSetupOf,
  encryptSecret,
  eq,
  getAgent,
  getAiSettings,
  messages,
  onOneKey,
  photoKeyOf,
  requireShopId,
  saveAgent,
  saveAiLimit,
  savedKeyOf,
  sql,
} from '@omni/db'
import {
  AI_QUICK_SETUPS,
  type AiSettings,
  aiChecksBody,
  aiDecisionsBody,
  aiEachBody,
  aiEmbeddingBody,
  aiLimitBody,
  aiModelBody,
  aiPhotoBody,
  aiQuickSetupBody,
  aiVoiceBody,
  isGatewayJev,
  modelPriceBody,
  PRACTICE_PERSONAS,
  type PracticePersonaId,
  rewriteBody,
  updateAiSettingsBody,
  usageQuery,
  type VoiceProviderId,
} from '@omni/shared'
import { assistantFileType, MAX_ASSISTANT_FILE, readUpload, safeFileName, saveUpload } from '@omni/storage'
import { consumeStream, createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from 'ai'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { remindIfAskWaits } from '../ask-reminders.ts'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { markTried } from './onboarding.ts'

/** The settings page's view; the sales agent's instructions live on its agent row. */
const toSettings = (row: AiSettingsRow, instructions: string): AiSettings => ({
  enabled: row.enabled,
  assistantName: row.assistantName,
  tone: row.tone,
  language: row.language,
  instructions,
  avoid: row.avoid,
  business: row.business,
  provider: row.provider,
  model: row.model,
  baseUrl: row.baseUrl,
  apiKeyHint: row.apiKeyHint,
  voiceProvider: row.voiceProvider,
  voiceModel: row.voiceModel,
  voiceKeyHint: row.voiceKeyHint,
  embeddingProvider: row.embeddingProvider,
  embeddingModel: row.embeddingModel,
  embeddingBaseUrl: row.embeddingBaseUrl,
  embeddingKeyHint: row.embeddingKeyHint,
  checksKeyHint: row.checksKeyHint,
  decisionsModel: row.decisionsModel,
  photoProvider: row.photoProvider,
  photoModel: row.photoModel,
  photoKeyHint: row.photoKeyHint,
  photoReady: aiPhotoReady(row),
  modelReady: aiModelReady(row),
  savedKeys: Object.entries(row.savedKeys).map(([provider, k]) => ({ provider, hint: k.hint })),
  routing: row.routing,
  thinking: row.thinking,
  eachSetup: row.eachSetup
    ? {
        provider: row.eachSetup.provider,
        model: row.eachSetup.model,
        photoProvider: row.eachSetup.photoProvider,
        photoModel: row.eachSetup.photoModel,
        embeddingProvider: row.eachSetup.embeddingProvider,
        embeddingModel: row.eachSetup.embeddingModel,
        voiceProvider: row.eachSetup.voiceProvider,
        voiceModel: row.eachSetup.voiceModel,
        decisionsModel: row.eachSetup.decisionsModel,
      }
    : null,
})

type JobKey = { provider: string | null; encrypted: string | null; hint: string | null }

/**
 * Keeps every key by provider, so switching back to one needs no new paste: the job's current key and a newly
 * typed one are both added. A custom server's key belongs to its address, so it isn't kept.
 */
function keepKeys(saved: AiSettingsRow, ...keys: JobKey[]) {
  const next = { ...saved.savedKeys }
  for (const k of keys)
    if (k.provider && k.provider !== 'custom' && k.encrypted)
      next[k.provider] = { encrypted: k.encrypted, hint: k.hint ?? '' }
  return next
}

/** A typed key, encrypted, as a job stores it. */
const typedKey = (provider: string | null, key: string): JobKey => ({
  provider,
  encrypted: encryptSecret(key),
  hint: key.slice(-4),
})

/** Provider errors can be long JSON; the first readable line is enough for the settings page. */
export function modelError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  const status = (err as { statusCode?: number } | null)?.statusCode
  // A plan or balance limit is the provider's own words, not a bad key (Vercel's free tier answers 403).
  if (/free tier|do not have access to this model|insufficient (credits|balance)|requires more credits/i.test(message))
    return message.split('\n')[0]?.slice(0, 200) ?? 'Your plan doesn’t include this model'
  // OpenRouter says "User not found" for a key it doesn't know.
  if (status === 401 || status === 403) return 'The API key was not accepted'
  if (/401|unauthori[sz]ed|authentication failed|user not found|invalid.*key|incorrect api key/i.test(message))
    return 'The API key was not accepted'
  if (/404|not.?found|does not exist/i.test(message)) return 'The provider does not know that model'
  if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(message)) return 'Could not reach the provider'
  if ((err as { name?: string } | null)?.name === 'TimeoutError' || /aborted|timed? ?out/i.test(message))
    return 'The model took too long to answer. It may be busy; try again later'
  return message.split('\n')[0]?.slice(0, 200) ?? 'The model did not answer'
}

export function aiRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  const view = async (row: AiSettingsRow) => toSettings(row, (await getAgent(db, 'sales')).instructions)

  app.get('/settings', can('read', 'Workspace'), async (c) => c.json(await view(await getAiSettings(db))))

  app.patch('/settings', can('update', 'Workspace'), zValidator('json', updateAiSettingsBody), async (c) => {
    const { instructions, ...rest } = c.req.valid('json')
    if (instructions !== undefined) await saveAgent(db, 'sales', { instructions })
    let row = await getAiSettings(db)
    if (Object.keys(rest).length) {
      const [updated] = await db.update(aiSettings).set(rest).returning()
      if (!updated) throw new Error('ai_settings update failed')
      row = updated
    }
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // What the AI costs: owners and admins only, like the billing pages of AI providers.
  app.get('/usage', can('update', 'Workspace'), zValidator('query', usageQuery), async (c) =>
    c.json(await aiUsageReport(db, c.req.valid('query').range)),
  )

  app.put('/usage/limit', can('update', 'Workspace'), zValidator('json', aiLimitBody), async (c) => {
    await saveAiLimit(db, c.req.valid('json'))
    const { month: _month, ...status } = await aiMonthStatus(db)
    return c.json(status)
  })

  app.put('/usage/price', can('update', 'Workspace'), zValidator('json', modelPriceBody), async (c) => {
    const { provider, model, price } = c.req.valid('json')
    const key = `${provider}/${model}`
    await getAiSettings(db)
    await db.update(aiSettings).set({
      modelPrices: price
        ? sql`${aiSettings.modelPrices} || jsonb_build_object(${key}::text, ${JSON.stringify(price)}::jsonb)`
        : sql`${aiSettings.modelPrices} - ${key}::text`,
    })
    clearAiSettingsCache()
    clearAiLimitCache()
    return c.json({ ok: true })
  })

  app.put('/model', can('update', 'Workspace'), zValidator('json', aiModelBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const current: JobKey = { provider: saved.provider, encrypted: saved.apiKeyEncrypted, hint: saved.apiKeyHint }
    // A new provider never inherits the old provider's key, and keys are never read from env: it takes the key
    // typed, or the one kept for that provider.
    const kept = savedKeyOf(saved, provider)
    const next: JobKey | undefined = apiKey
      ? typedKey(provider, apiKey)
      : apiKey === null
        ? { provider, encrypted: null, hint: null }
        : provider === saved.provider
          ? undefined
          : { provider, encrypted: kept, hint: kept && provider ? (saved.savedKeys[provider]?.hint ?? null) : null }
    if (provider && provider !== 'custom' && next && !next.encrypted && apiKey === undefined) {
      return c.json({ error: 'Enter the API key for this provider' }, 400)
    }
    const [row] = await db
      .update(aiSettings)
      .set({
        provider,
        model: provider ? model : null,
        baseUrl: provider === 'custom' ? (baseUrl ?? null) : null,
        ...(next ? { apiKeyEncrypted: next.encrypted, apiKeyHint: next.hint } : {}),
        savedKeys: keepKeys(saved, current, ...(next ? [next] : [])),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Checks a provider, model and key before saving. A blank key tests the saved one.
  app.post('/model/test', can('update', 'Workspace'), zValidator('json', aiModelBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const sameProvider = provider === saved.provider
    const candidate: AiSettingsRow = {
      ...saved,
      provider,
      model,
      baseUrl: baseUrl ?? null,
      apiKeyEncrypted: apiKey
        ? encryptSecret(apiKey)
        : sameProvider
          ? saved.apiKeyEncrypted
          : savedKeyOf(saved, provider),
    }
    try {
      const reply = await testModel(await resolveModel(candidate))
      return c.json({ ok: true, reply })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  app.put('/voice', can('update', 'Workspace'), zValidator('json', aiVoiceBody), async (c) => {
    const { provider, model, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const current: JobKey = {
      provider: saved.voiceProvider,
      encrypted: saved.voiceKeyEncrypted,
      hint: saved.voiceKeyHint,
    }
    // Switching provider drops the old provider's own key here (it stays kept, as does a typed one); without a
    // typed key, voice notes use the writing key or the one kept for the provider.
    const next = apiKey ? typedKey(provider, apiKey) : provider === saved.voiceProvider ? undefined : null
    const [row] = await db
      .update(aiSettings)
      .set({
        voiceProvider: provider,
        voiceModel: provider ? model : null,
        ...(next !== undefined ? { voiceKeyEncrypted: next?.encrypted ?? null, voiceKeyHint: next?.hint ?? null } : {}),
        savedKeys: keepKeys(saved, current, ...(next ? [next] : [])),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Checks a voice provider, key and model by transcribing a second of silence; a typed key is tried, else the
  // saved one (or the writing model's, for the same provider).
  app.post('/voice/test', can('update', 'Workspace'), zValidator('json', aiVoiceBody), async (c) => {
    const { provider, model, apiKey } = c.req.valid('json')
    if (!provider) return c.json({ ok: false, error: 'Pick a provider' })
    const saved = await getAiSettings(db)
    const key =
      apiKey ??
      (saved.voiceProvider === provider && saved.voiceKeyEncrypted
        ? decryptSecret(saved.voiceKeyEncrypted)
        : saved.provider === provider && saved.apiKeyEncrypted
          ? decryptSecret(saved.apiKeyEncrypted)
          : savedKeyOf(saved, provider)
            ? decryptSecret(savedKeyOf(saved, provider) as string)
            : undefined)
    if (!key) return c.json({ ok: false, error: 'Enter an API key' })
    try {
      await transcribeWith(provider, model ?? '', key, silentWav())
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  // Changing the model re-embeds everything in the background (the worker sees rows of another model).
  app.put('/embedding', can('update', 'Workspace'), zValidator('json', aiEmbeddingBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const current: JobKey = {
      provider: saved.embeddingProvider,
      encrypted: saved.embeddingKeyEncrypted,
      hint: saved.embeddingKeyHint,
    }
    // A new provider never inherits the old provider's own key; without a typed one, search uses the writing key
    // or the one kept for the provider.
    const next = apiKey
      ? typedKey(provider, apiKey)
      : apiKey === null || provider !== saved.embeddingProvider
        ? null
        : undefined
    const [row] = await db
      .update(aiSettings)
      .set({
        embeddingProvider: provider,
        embeddingModel: provider ? model : null,
        embeddingBaseUrl: provider === 'custom' ? (baseUrl ?? null) : null,
        ...(next !== undefined
          ? { embeddingKeyEncrypted: next?.encrypted ?? null, embeddingKeyHint: next?.hint ?? null }
          : {}),
        savedKeys: keepKeys(saved, current, ...(next ? [next] : [])),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Embeds a test sentence before saving. A blank key tests the saved one, then the chat key.
  app.post('/embedding/test', can('update', 'Workspace'), zValidator('json', aiEmbeddingBody), async (c) => {
    const { provider, model, baseUrl, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const embedder = embedderFor({
      ...saved,
      embeddingProvider: provider,
      embeddingModel: model,
      embeddingBaseUrl: baseUrl ?? null,
      embeddingKeyEncrypted: apiKey
        ? encryptSecret(apiKey)
        : provider === saved.embeddingProvider
          ? saved.embeddingKeyEncrypted
          : null,
    })
    if (!embedder) return c.json({ ok: false, error: 'Pick a provider and model, and enter its API key' })
    try {
      return c.json({ ok: true, dimensions: await testEmbedder(embedder) })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  // One key for every job (setup's "Connect AI"): checks writing and photos with it, then saves it once as the
  // writing key. Photos, search and voice notes reuse a writing key of the same provider, so nothing is copied.
  app.post('/quick-setup', can('update', 'Workspace'), zValidator('json', aiQuickSetupBody), async (c) => {
    const { provider, apiKey: typed, models } = c.req.valid('json')
    const preset = AI_QUICK_SETUPS.find((p) => p.id === provider)
    if (!preset) return c.json({ ok: false, error: 'Pick a provider' }, 400)
    // Changing only the models keeps the key already saved for this service.
    const saved = await getAiSettings(db)
    const stored =
      saved.provider === provider && saved.apiKeyEncrypted ? saved.apiKeyEncrypted : savedKeyOf(saved, provider)
    const apiKey = typed ?? (stored ? decryptSecret(stored) : null)
    if (!apiKey) return c.json({ ok: false, error: 'Paste your key' })
    const chosen = {
      writing: models?.writing ?? preset.writing,
      photos: models?.photos ?? preset.photos,
      search: models?.search ?? preset.search,
      decisions: models?.decisions === undefined ? preset.decisions : models.decisions,
      voice: models?.voice === undefined ? preset.voice : models.voice,
    }
    const writing: `${string}/${string}` = `${provider}/${chosen.writing}`
    const photos: `${string}/${string}` = `${provider}/${chosen.photos}`
    try {
      await testModel({ id: writing, apiKey })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
    try {
      await testPhotoModel({ id: photos, apiKey })
    } catch (err) {
      return c.json({ ok: false, error: `Writing works, but photos didn't: ${modelError(err)}` })
    }
    // Voice notes join only if this key can transcribe (on some gateways access is still rolling out); otherwise
    // whatever was set up for them stays.
    const voiceWorks = chosen.voice
      ? await transcribeWith(provider as VoiceProviderId, chosen.voice, apiKey, silentWav()).then(
          () => true,
          () => false,
        )
      : false
    const [row] = await db
      .update(aiSettings)
      .set({
        provider,
        model: chosen.writing,
        baseUrl: null,
        apiKeyEncrypted: encryptSecret(apiKey),
        apiKeyHint: apiKey.slice(-4),
        photoProvider: provider,
        photoModel: chosen.photos,
        photoKeyEncrypted: null,
        photoKeyHint: null,
        embeddingProvider: provider,
        embeddingModel: chosen.search,
        decisionsModel: chosen.decisions,
        embeddingBaseUrl: null,
        embeddingKeyEncrypted: null,
        embeddingKeyHint: null,
        // Moving from separate keys to one: that setup is kept, so switching back restores it as it was.
        ...(!onOneKey(saved) && saved.provider ? { eachSetup: eachSetupOf(saved) } : {}),
        // Every key these jobs had stays kept, so moving back to one of their providers needs no new paste.
        savedKeys: keepKeys(
          saved,
          { provider: saved.voiceProvider, encrypted: saved.voiceKeyEncrypted, hint: saved.voiceKeyHint },
          { provider: saved.embeddingProvider, encrypted: saved.embeddingKeyEncrypted, hint: saved.embeddingKeyHint },
          { provider: saved.photoProvider, encrypted: saved.photoKeyEncrypted, hint: saved.photoKeyHint },
          { provider: saved.provider, encrypted: saved.apiKeyEncrypted, hint: saved.apiKeyHint },
          typedKey(provider, apiKey),
        ),
        ...(voiceWorks
          ? {
              voiceProvider: provider as VoiceProviderId,
              voiceModel: chosen.voice,
              voiceKeyEncrypted: null,
              voiceKeyHint: null,
            }
          : models?.voice === null
            ? { voiceProvider: null, voiceModel: null, voiceKeyEncrypted: null, voiceKeyHint: null }
            : {}),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    // A voice model that didn't transcribe is reported, not fatal: the other jobs are saved.
    const warning =
      chosen.voice && !voiceWorks ? 'Voice notes didn’t work with this key, so they weren’t changed.' : undefined
    return c.json({ ok: true, settings: await view(row), ...(warning ? { warning } : {}) })
  })

  // Back to separate keys: each job as it was before one key took over (or as it is now, if never), with any jobs
  // changed before saving on top. A job's key: the one typed, its own for the same provider, else (writing) the one
  // kept for the provider; photos, search and voice notes then fall back to the writing or kept key by themselves.
  app.post('/each', can('update', 'Workspace'), zValidator('json', aiEachBody), async (c) => {
    const jobs = c.req.valid('json')
    const saved = await getAiSettings(db)
    const next: AiEachSetup = { ...(saved.eachSetup ?? eachSetupOf(saved)) }
    const typed: JobKey[] = []
    const own = (provider: string | null, apiKey: string | null | undefined, same: JobKey) => {
      if (apiKey) {
        const k = typedKey(provider, apiKey)
        typed.push(k)
        return k
      }
      return provider === same.provider ? same : { provider, encrypted: null, hint: null }
    }
    if (jobs.writing) {
      const { provider, model, baseUrl, apiKey } = jobs.writing
      const k = own(provider, apiKey, {
        provider: next.provider,
        encrypted: next.apiKeyEncrypted,
        hint: next.apiKeyHint,
      })
      const encrypted = k.encrypted ?? savedKeyOf(saved, provider)
      if (provider && provider !== 'custom' && !encrypted) return c.json({ error: 'Writing: paste your API key' }, 400)
      Object.assign(next, {
        provider,
        model: provider ? model : null,
        baseUrl: provider === 'custom' ? (baseUrl ?? null) : null,
        apiKeyEncrypted: encrypted,
        apiKeyHint: k.hint ?? (provider ? (saved.savedKeys[provider]?.hint ?? null) : null),
      })
    }
    if (jobs.photos) {
      const { provider, model, apiKey } = jobs.photos
      const k = own(provider, apiKey, {
        provider: next.photoProvider,
        encrypted: next.photoKeyEncrypted,
        hint: next.photoKeyHint,
      })
      Object.assign(next, {
        photoProvider: provider,
        photoModel: provider ? model : null,
        photoKeyEncrypted: k.encrypted,
        photoKeyHint: k.hint,
      })
    }
    if (jobs.search) {
      const { provider, model, baseUrl, apiKey } = jobs.search
      const k = own(provider, apiKey, {
        provider: next.embeddingProvider,
        encrypted: next.embeddingKeyEncrypted,
        hint: next.embeddingKeyHint,
      })
      Object.assign(next, {
        embeddingProvider: provider,
        embeddingModel: provider ? model : null,
        embeddingBaseUrl: provider === 'custom' ? (baseUrl ?? null) : null,
        embeddingKeyEncrypted: k.encrypted,
        embeddingKeyHint: k.hint,
      })
    }
    if (jobs.voice) {
      const { provider, model, apiKey } = jobs.voice
      const k = own(provider, apiKey, {
        provider: next.voiceProvider,
        encrypted: next.voiceKeyEncrypted,
        hint: next.voiceKeyHint,
      })
      Object.assign(next, {
        voiceProvider: provider,
        voiceModel: provider ? model : null,
        voiceKeyEncrypted: k.encrypted,
        voiceKeyHint: k.hint,
      })
    }
    if (jobs.decisions) next.decisionsModel = jobs.decisions.model
    const typesafeKey = jobs.decisions?.typesafeKey
    if (jobs.decisions && !jobs.decisions.model && !typesafeKey && !saved.checksKeyEncrypted) {
      return c.json({ error: 'Decisions: paste your TypeSafe key' }, 400)
    }
    const savedKeys = keepKeys(
      saved,
      { provider: saved.provider, encrypted: saved.apiKeyEncrypted, hint: saved.apiKeyHint },
      ...typed,
    )
    if (next.photoProvider && !photoKeyOf({ ...saved, ...next, savedKeys })) {
      return c.json({ error: 'Photos: paste your API key' }, 400)
    }
    const [row] = await db
      .update(aiSettings)
      .set({
        ...next,
        savedKeys,
        ...(typesafeKey
          ? { checksKeyEncrypted: encryptSecret(typesafeKey), checksKeyHint: typesafeKey.slice(-4) }
          : {}),
      })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Forgets a kept key. One a job still runs on stays: that job needs moving first.
  app.delete('/keys/:provider', can('update', 'Workspace'), async (c) => {
    const provider = c.req.param('provider')
    const saved = await getAiSettings(db)
    const inUse = [saved.provider, saved.photoProvider, saved.voiceProvider, saved.embeddingProvider].includes(
      provider as never,
    )
    if (inUse) return c.json({ error: 'A model still uses this key' }, 400)
    const [row] = await db
      .update(aiSettings)
      .set({ savedKeys: sql`${aiSettings.savedKeys} - ${provider}::text` })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Photos: the vision model. A key typed here is saved; otherwise a saved key of the same provider is reused.
  app.put('/photos', can('update', 'Workspace'), zValidator('json', aiPhotoBody), async (c) => {
    const { provider, model, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const typed = apiKey ? typedKey(provider, apiKey) : undefined
    const ownKey = typed
      ? { photoKeyEncrypted: typed.encrypted, photoKeyHint: typed.hint }
      : provider === saved.photoProvider
        ? {}
        : { photoKeyEncrypted: null, photoKeyHint: null }
    const savedKeys = keepKeys(
      saved,
      { provider: saved.photoProvider, encrypted: saved.photoKeyEncrypted, hint: saved.photoKeyHint },
      ...(typed ? [typed] : []),
    )
    const next = { ...saved, photoProvider: provider, photoModel: provider ? model : null, ...ownKey, savedKeys }
    if (provider && !photoKeyOf(next)) return c.json({ error: 'Paste your API key' }, 400)
    const [row] = await db
      .update(aiSettings)
      .set({ photoProvider: next.photoProvider, photoModel: next.photoModel, ...ownKey, savedKeys })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Shows the model a tiny picture to check the provider, model and key can read images.
  app.post('/photos/test', can('update', 'Workspace'), zValidator('json', aiPhotoBody), async (c) => {
    const { provider, model, apiKey } = c.req.valid('json')
    if (!provider || !model) return c.json({ ok: false, error: 'Choose a provider and model' })
    const saved = await getAiSettings(db)
    const stored = photoKeyOf({
      ...saved,
      photoProvider: provider,
      photoKeyEncrypted: provider === saved.photoProvider ? saved.photoKeyEncrypted : null,
    })
    const key = apiKey ?? (stored ? decryptSecret(stored) : undefined)
    if (!key) return c.json({ ok: false, error: 'Paste your API key' })
    try {
      const id: `${string}/${string}` = `${provider}/${model}`
      await testPhotoModel({ id, apiKey: key })
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  // Quick checks (Jev): the key is the whole setting. Off clears it; a new key replaces the saved one.
  // Decisions: a model on the writing provider's key, or null for Jev (which needs its own key, saved at /checks).
  app.put('/decisions', can('update', 'Workspace'), zValidator('json', aiDecisionsBody), async (c) => {
    await getAiSettings(db)
    const [row] = await db
      .update(aiSettings)
      .set({ decisionsModel: c.req.valid('json').model })
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Tries a Decisions model on the writing provider's key: Jev on a gateway answers a yes/no question, a chat
  // model answers a short prompt.
  app.post('/decisions/test', can('update', 'Workspace'), zValidator('json', aiDecisionsBody), async (c) => {
    const { model } = c.req.valid('json')
    const saved = await getAiSettings(db)
    if (!model) return c.json({ ok: true })
    try {
      if (isGatewayJev(saved.provider, model)) {
        if (!saved.apiKeyEncrypted) return c.json({ ok: false, error: 'Connect your key first' })
        await decideWithJev(
          { messages: [{ from: 'customer', text: 'thanks!' }] },
          decryptSecret(saved.apiKeyEncrypted),
          AbortSignal.timeout(10_000),
          [],
          false,
          { via: saved.provider as 'openrouter' | 'vercel', model },
        )
      } else {
        await testModel(await resolveModel({ ...saved, model }))
      }
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ ok: false, error: modelError(err) })
    }
  })

  app.put('/checks', can('update', 'Workspace'), zValidator('json', aiChecksBody), async (c) => {
    const { provider, apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    if (provider && !apiKey && !saved.checksKeyEncrypted) return c.json({ error: 'Paste your TypeSafe key' }, 400)
    const [row] = await db
      .update(aiSettings)
      .set(
        !provider
          ? { checksKeyEncrypted: null, checksKeyHint: null }
          : apiKey
            ? { checksKeyEncrypted: encryptSecret(apiKey), checksKeyHint: apiKey.slice(-4) }
            : {},
      )
      .returning()
    if (!row) throw new Error('ai_settings update failed')
    clearAiSettingsCache()
    return c.json(await view(row))
  })

  // Checks a TypeSafe key by listing its models; a typed key is tried, else the saved one.
  app.post('/checks/test', can('update', 'Workspace'), zValidator('json', aiChecksBody), async (c) => {
    const { apiKey } = c.req.valid('json')
    const saved = await getAiSettings(db)
    const key = apiKey ?? (saved.checksKeyEncrypted ? decryptSecret(saved.checksKeyEncrypted) : undefined)
    if (!key) return c.json({ ok: false, error: 'Paste your TypeSafe key' })
    const res = await fetch('https://api.typesafe.ai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined)
    if (!res) return c.json({ ok: false, error: 'Could not reach TypeSafe' })
    return c.json(
      res.ok
        ? { ok: true }
        : { ok: false, error: res.status === 401 ? 'The API key was not accepted' : `TypeSafe answered ${res.status}` },
    )
  })

  // Teammates' copilot: rewrite a draft before sending.
  app.post('/rewrite', can('create', 'Message'), zValidator('json', rewriteBody), async (c) => {
    const { text, mode, conversationId } = c.req.valid('json')
    // "The customer's language": their latest few messages show which language and script they write in.
    const customerWrote =
      mode === 'customer' && conversationId
        ? (
            await db
              .select({ content: messages.content })
              .from(messages)
              .where(and(eq(messages.conversationId, conversationId), eq(messages.direction, 'inbound')))
              .orderBy(desc(messages.createdAt))
              .limit(3)
          ).flatMap((m) => (m.content?.trim() ? [m.content] : []))
        : []
    try {
      return c.json({ text: await rewriteDraft(text, mode, customerWrote) })
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  // Practice chats: an AI customer against the sales AI in test mode, then graded. Takes up to a minute.
  app.post(
    '/practice',
    can('update', 'Workspace'),
    zValidator(
      'json',
      z.object({ persona: z.enum(PRACTICE_PERSONAS.map((p) => p.id) as [PracticePersonaId, ...PracticePersonaId[]]) }),
    ),
    async (c) => {
      try {
        return c.json(await runPracticeChat(c.req.valid('json').persona))
      } catch (err) {
        return c.json({ error: modelError(err) }, 502)
      }
    },
  )

  // A file for the assistant (a supplier's spreadsheet, a PDF list): kept in storage, then copied into the
  // teammate's sandbox when they send it.
  app.post('/assistant/files', assistantFileLimit, async (c) => {
    const body = await c.req.parseBody()
    const file = body.file
    if (!(file instanceof File)) return c.json({ error: 'Attach a file' }, 400)
    if (file.size > MAX_ASSISTANT_FILE) return c.json({ error: 'Files can be up to 20 MB' }, 413)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = assistantFileType(bytes, file.name)
    if (!type) return c.json({ error: 'Use Excel, CSV, PDF or an image' }, 415)
    return c.json({ path: await saveUpload(bytes, type), name: safeFileName(file.name), mediaType: type }, 201)
  })

  // Streamed versions for the chat UI (AI SDK useChat): text, thinking and tool calls arrive as they happen.
  app.post('/assistant/stream', zValidator('json', uiChatBody), async (c) => {
    const user = c.get('user')
    const { id: chatId, trigger, agent, runId, resumeData } = c.req.valid('json')
    // The app sends only the newest message: the chat itself is in the assistant's memory.
    const sent = c.req.valid('json').messages as UIMessage[]
    // Which agent: the one picked for a new chat, else the one this chat was started with.
    const [saved] = chatId
      ? await db
          .select({ agentKey: assistantChats.agentKey, messages: assistantChats.messages })
          .from(assistantChats)
          .where(and(eq(assistantChats.id, chatId), eq(assistantChats.userId, user.id)))
      : []
    const agentKey = saved?.agentKey ?? agent ?? 'assistant'
    if (!(await canRunJobs(db, agentKey))) return c.json({ error: 'That agent isn’t available' }, 400)
    const who = { userId: user.id, userName: user.name, role: user.role, agentKey, chat: chatId ?? 'app' }
    // A chat saved before chats lived in memory goes in whole once; memory keeps it from then on.
    const earlier =
      saved?.messages.length && !(await assistantChatMessages(who)).length
        ? (saved.messages as UIMessage[]).filter((m) => !sent.some((s) => s.id === m.id))
        : []
    const messages = [...earlier, ...sent]
    // Attached files go into the sandbox first, so the AI finds them in data/inbox/.
    const attached = filesIn(messages)
    if (attached.length) {
      const files = await Promise.all(
        attached.map(async (f) => ({ name: f.name, bytes: (await readUpload(f.url)).bytes })),
      )
      await putInSandbox(user.id, files).catch((err) => console.warn('[sandbox] files not copied:', err.message))
    }
    // Attached files are named by where the assistant finds them in its sandbox, not sent to the model as is.
    const forModel = messages.map((m) =>
      m.role !== 'user'
        ? m
        : {
            ...m,
            parts: m.parts.map((p) =>
              p.type === 'file' && p.filename
                ? { type: 'text' as const, text: `[Attached file: data/inbox/${safeFileName(p.filename)}]` }
                : p,
            ),
          },
    )
    const shopId = requireShopId()
    let reply: Awaited<ReturnType<typeof streamShopAssistantChat>>
    try {
      reply = await streamShopAssistantChat(
        forModel as never,
        who,
        trigger,
        runId && resumeData ? { runId, resumeData } : undefined,
      )
    } catch (err) {
      if (err instanceof NotYourRunError) return c.json({ error: err.message }, 409)
      throw err
    }
    // History lists the teammate's chats from here: its title (the first question, until Mastra names it) and when
    // it was last used. Only its owner can write or read it.
    const save = async (title?: string | null, moved = false) => {
      if (!chatId) return
      const first = messages.find((m) => m.role === 'user')
      const asked = (first ? turnsFrom([first])[0]?.content : '')?.replace(/\s+/g, ' ').slice(0, 80) ?? ''
      await db
        .insert(assistantChats)
        .values({ id: chatId, userId: user.id, title: title || asked, agentKey })
        .onConflictDoUpdate({
          target: assistantChats.id,
          set: { updatedAt: new Date(), ...(title ? { title } : {}), ...(moved ? { messages: [] } : {}) },
          setWhere: eq(assistantChats.userId, user.id),
        })
        .catch((err) => console.warn('[assistant] chat not saved:', err instanceof Error ? err.message : err))
    }
    if (chatId) {
      await save()
      replying.set(chatId, { runId: reply.runId, userId: user.id, at: Date.now() })
    }
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        originalMessages: messages,
        execute: ({ writer }) => writer.merge(reply.stream as never),
        onError: (err) => modelError(err),
        onEnd: async ({ messages: all }) => {
          if (!chatId) return
          if (replying.get(chatId)?.runId === reply.runId) replying.delete(chatId)
          // An old chat now in memory: its saved copy goes.
          const moved = earlier.length > 0 && (await assistantChatMessages(who).catch(() => [])).length > 0
          await save(await assistantChatTitle(who).catch(() => null), moved)
          remindIfAskWaits(db, { shopId, userId: user.id, agentKey, chatId, messages: all })
        },
      }),
      // Read to the end even when the owner closed the tab, so the finished reply is still saved.
      consumeSseStream: consumeStream,
    })
  })

  // A chat opened or reloaded while its reply is still being written: that reply from the start, then live.
  // Nothing running (or not this teammate's chat) answers 204, which the chat takes as "nothing to resume".
  app.get('/assistant/chats/:id/stream', async (c) => {
    const live = liveReply(c.req.param('id'), c.get('user').id)
    if (!live) return c.body(null, 204)
    const output = await observeShopAssistantChat(live.runId)
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: async ({ writer }) => {
          for await (const part of toAISdkStream(output as never, {
            from: 'agent',
            version: 'v7',
            sendReasoning: true,
          })) {
            writer.write(part as Parameters<Writer['write']>[0])
          }
        },
        onError: (err) => modelError(err),
      }),
    })
  })

  // The chat's Stop: ends the reply on the server too (a durable run keeps going after its stream closes).
  app.post('/assistant/chats/:id/stop', async (c) => {
    const live = liveReply(c.req.param('id'), c.get('user').id)
    if (live) {
      stopShopAssistantChat(live.runId)
      replying.delete(c.req.param('id'))
    }
    return c.body(null, 204)
  })

  // The teammate's own assistant chats, newest first, for History.
  app.get('/assistant/chats', async (c) => {
    const rows = await db
      .select({
        id: assistantChats.id,
        title: assistantChats.title,
        agentKey: assistantChats.agentKey,
        updatedAt: assistantChats.updatedAt,
      })
      .from(assistantChats)
      .where(eq(assistantChats.userId, c.get('user').id))
      .orderBy(desc(assistantChats.updatedAt))
      .limit(50)
    return c.json(rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })))
  })

  // A chat from the assistant's memory; one saved before chats lived there, as it was saved.
  app.get('/assistant/chats/:id', async (c) => {
    const user = c.get('user')
    const [row] = await db
      .select({ id: assistantChats.id, messages: assistantChats.messages, agentKey: assistantChats.agentKey })
      .from(assistantChats)
      .where(and(eq(assistantChats.id, c.req.param('id')), eq(assistantChats.userId, user.id)))
    if (!row) return c.json({ error: 'Chat not found' }, 404)
    const kept = await assistantChatMessages({ userId: user.id, agentKey: row.agentKey, chat: row.id })
    return c.json({ ...row, messages: kept.length ? kept : row.messages })
  })

  app.delete('/assistant/chats/:id', async (c) => {
    const user = c.get('user')
    const [row] = await db
      .delete(assistantChats)
      .where(and(eq(assistantChats.id, c.req.param('id')), eq(assistantChats.userId, user.id)))
      .returning({ id: assistantChats.id, agentKey: assistantChats.agentKey })
    if (row) await forgetAssistantChat({ userId: user.id, agentKey: row.agentKey, chat: row.id })
    return c.body(null, 204)
  })

  app.post('/playground/stream', can('update', 'Workspace'), zValidator('json', uiChatBody), async (c) => {
    const messages = c.req.valid('json').messages as UIMessage[]
    const { stream, photos } = await streamTestReply(turnsFrom(messages))
    return uiStream(messages, stream, (writer) => {
      if (photos.length) writer.write({ type: 'data-photos', data: photos })
      // A finished test reply ticks off "Try it" in setup.
      void markTried(db).catch((err) => console.warn('[onboarding] try not saved:', err))
    })
  })

  return app
}

/** The chat as useChat sends it: messages with parts. Only text parts matter to the agents. */
const uiChatBody = z.object({
  /** The chat's id from the app, to save it under. */
  id: z.string().min(1).max(100).optional(),
  /** Which agent to talk to (assistant chat only); a saved chat keeps the one it started with. */
  agent: z.string().min(1).max(60).optional(),
  trigger: z.enum(['submit-message', 'regenerate-message']).optional(),
  /** The owner's answer to a plan the run paused on: the run carries on from where it stopped. */
  runId: z.string().min(1).max(100).optional(),
  resumeData: z
    .object({ action: z.enum(['approved', 'rejected']), feedback: z.string().trim().max(1000).optional() })
    .optional(),
  messages: z
    .array(
      z.object({ id: z.string(), role: z.enum(['user', 'assistant', 'system']), parts: z.array(z.unknown()) }).loose(),
    )
    .min(1)
    .max(40),
})

/** The chat as turns; with `files`, a user's attachments are named where the assistant finds them. */
const turnsFrom = (messages: UIMessage[], files = false) =>
  messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.parts
        .flatMap((p) =>
          p.type === 'text'
            ? [p.text]
            : files && p.type === 'file' && m.role === 'user' && p.filename
              ? [`[Attached file: data/inbox/${safeFileName(p.filename)}]`]
              : [],
        )
        .join('\n')
        .slice(0, 4000),
    }))
    .filter((t) => t.content)

const assistantFileLimit = bodyLimit({
  maxSize: MAX_ASSISTANT_FILE + 64 * 1024,
  onError: (c) => c.json({ error: 'Files can be up to 20 MB' }, 413),
})

/** Files attached in the chat so far (only our own /uploads paths). */
function filesIn(messages: UIMessage[]) {
  const seen = new Map<string, { url: string; name: string }>()
  for (const m of messages) {
    if (m.role !== 'user') continue
    for (const p of m.parts) {
      if (p.type === 'file' && p.url.startsWith('/uploads/') && p.filename) {
        seen.set(p.url, { url: p.url, name: safeFileName(p.filename) })
      }
    }
  }
  return [...seen.values()].slice(-10)
}

/**
 * Assistant chats whose reply is being written right now, by chat id: the run to reconnect to or stop. Kept in
 * this process like Mastra's own copy of the run; a reply that never reported its end is dropped after an hour.
 */
const replying = new Map<string, { runId: string; userId: string; at: number }>()
const REPLY_MAX_MS = 60 * 60_000

function liveReply(chatId: string, userId: string) {
  const live = replying.get(chatId)
  if (!live) return undefined
  if (Date.now() - live.at > REPLY_MAX_MS) {
    replying.delete(chatId)
    return undefined
  }
  return live.userId === userId ? live : undefined
}

type Writer = Parameters<NonNullable<Parameters<typeof createUIMessageStream>[0]['execute']>>[0]['writer']

/** A Mastra agent stream as the AI SDK UI stream, with thinking included; `after` adds data parts at the end. */
function uiStream(
  messages: UIMessage[],
  stream: Parameters<typeof toAISdkStream>[0],
  after?: (writer: Writer) => void,
  /** With the whole chat once the reply has finished, e.g. to save it. */
  onEnd?: (messages: UIMessage[]) => Promise<void>,
) {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      originalMessages: messages,
      execute: async ({ writer }) => {
        for await (const part of toAISdkStream(stream, { from: 'agent', version: 'v7', sendReasoning: true })) {
          writer.write(part as Parameters<Writer['write']>[0])
        }
        after?.(writer)
      },
      onError: (err) => modelError(err),
      onEnd: onEnd ? ({ messages: all }) => onEnd(all) : undefined,
    }),
  })
}
