import type { MastraModelConfig } from '@mastra/core/llm'
import { type AiSettingsRow, aiModelReady, decryptSecret, getAiSettingsCached, getDb } from '@omni/db'

/**
 * The chat model saved in Settings → Models, keys & usage, with its key. Keys only ever come from the saved settings: a bare
 * "provider/model" id would make the model router read the provider's env var, so it is never returned alone.
 */
export async function resolveModel(shop: AiSettingsRow, model?: string | null): Promise<MastraModelConfig> {
  // An agent may run another model from the shop's provider, with the same key.
  const settings = model ? { ...shop, model } : shop
  if (!aiModelReady(settings) || !settings.provider || !settings.model) {
    throw new Error('No AI model is set up. Choose one in Settings → Models, keys & usage.')
  }
  const apiKey = settings.apiKeyEncrypted ? decryptSecret(settings.apiKeyEncrypted) : undefined
  if (settings.provider === 'custom') {
    return {
      providerId: 'custom',
      modelId: settings.model,
      url: settings.baseUrl ?? undefined,
      apiKey: apiKey ?? 'none',
    }
  }
  if (!apiKey) throw new Error('No API key is saved for the AI model. Add it in Settings → Models, keys & usage.')
  const id: `${string}/${string}` = `${settings.provider}/${settings.model}`
  return { id, apiKey }
}

/** The current shop's model, for agents' `model` option. */
export const shopModel = async () => resolveModel(await getAiSettingsCached(getDb()))
