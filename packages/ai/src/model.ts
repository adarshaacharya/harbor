import { type MastraModelConfig, ModelRouterLanguageModel } from '@mastra/core/llm'
import { type AiSettingsRow, aiModelReady, decryptSecret, getAiSettingsCached, getDb } from '@omni/db'
import type { AiRouting } from '@omni/shared'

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
  const sort = settings.provider === 'openrouter' ? OPENROUTER_SORT[settings.routing] : undefined
  return sort ? withOpenRouterSort(new ModelRouterLanguageModel({ id, apiKey }), sort) : { id, apiKey }
}

/** OpenRouter's `provider.sort` for each choice; balanced leaves the pick to OpenRouter. */
const OPENROUTER_SORT: Record<AiRouting, 'price' | 'throughput' | undefined> = {
  balanced: undefined,
  cheapest: 'price',
  fastest: 'throughput',
}

/**
 * The same model, with OpenRouter's routing preference on every call. Sent as a call option rather than a model
 * name suffix (`:floor`), so the model id, and with it the cost estimate, stays the plain one.
 */
type CallOptions = Parameters<ModelRouterLanguageModel['doGenerate']>[0]

function withOpenRouterSort(model: ModelRouterLanguageModel, sort: 'price' | 'throughput') {
  const routed = (options: CallOptions): CallOptions => ({
    ...options,
    providerOptions: {
      ...options.providerOptions,
      openrouter: { ...options.providerOptions?.openrouter, provider: { sort } },
    },
  })
  return new Proxy(model, {
    get(target, key) {
      if (key === 'doGenerate') return (options: CallOptions) => target.doGenerate(routed(options))
      if (key === 'doStream') return (options: CallOptions) => target.doStream(routed(options))
      // The model keeps private fields, so its own methods run on it, not on the proxy.
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** The current shop's model, for agents' `model` option. */
export const shopModel = async () => resolveModel(await getAiSettingsCached(getDb()))
