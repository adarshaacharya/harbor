import { type AiSettingsRow, aiModelReady, decryptSecret, getAiSettingsCached, getDb } from '@harbor/db'
import type { AiRouting, AiThinking } from '@harbor/shared'
import { type MastraModelConfig, ModelRouterLanguageModel } from '@mastra/core/llm'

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
  return withCallDefaults(new ModelRouterLanguageModel({ id, apiKey }), THINKING[settings.thinking], sort)
}

/** The shop's writing model, for helper agents a caller gave no model (a chat in Studio). */
export async function shopWritingModel(): Promise<MastraModelConfig> {
  return resolveModel(await getAiSettingsCached(getDb()))
}

/** OpenRouter's `provider.sort` for each choice; balanced leaves the pick to OpenRouter. */
const OPENROUTER_SORT: Record<AiRouting, 'price' | 'throughput' | undefined> = {
  balanced: undefined,
  cheapest: 'price',
  fastest: 'throughput',
}

/**
 * How much the model thinks before answering, for models that think by default (DeepSeek V4 thinks at high effort).
 * Each provider reads only its own key; others ignore both. Thinking is billed as output.
 * https://api-docs.deepseek.com/guides/thinking_mode · https://openrouter.ai/docs/use-cases/reasoning-tokens
 */
export const THINKING = {
  /** The default: enough for tool use and prices, without paying for high. */
  low: { deepseek: { reasoningEffort: 'low' }, openrouter: { reasoning: { effort: 'low' } } },
  /** The provider's own default, which is high for DeepSeek V4. */
  high: {},
  /** The cheapest; yes/no checks always use it, since a one-line reason is enough. */
  off: { deepseek: { thinking: { type: 'disabled' } }, openrouter: { reasoning: { effort: 'none' } } },
} as const satisfies Record<AiThinking, object>

type CallOptions = Parameters<ModelRouterLanguageModel['doGenerate']>[0]

/**
 * A model can get stuck repeating itself until the provider's own limit (once 131k tokens on a yes/no check). The
 * longest real answers are ~17k (tidying memory, with thinking), so this never cuts one off. A call may set its own.
 */
const MAX_OUTPUT_TOKENS = 32_000

/**
 * The same model with the shop's defaults on every call: its thinking choice, an output cap, and OpenRouter's routing
 * preference. A call's own options replace the defaults. Routing goes as a call option rather than a model name suffix
 * (`:floor`), so the model id, and with it the cost estimate, stays the plain one.
 */
function withCallDefaults(
  model: ModelRouterLanguageModel,
  thinking: (typeof THINKING)[AiThinking],
  sort?: 'price' | 'throughput',
) {
  const withDefaults = (options: CallOptions): CallOptions => {
    const providerOptions: NonNullable<CallOptions['providerOptions']> = { ...thinking, ...options.providerOptions }
    return {
      ...options,
      maxOutputTokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
      providerOptions: sort
        ? { ...providerOptions, openrouter: { ...providerOptions.openrouter, provider: { sort } } }
        : providerOptions,
    }
  }
  return new Proxy(model, {
    get(target, key) {
      if (key === 'doGenerate') return (options: CallOptions) => target.doGenerate(withDefaults(options))
      if (key === 'doStream') return (options: CallOptions) => target.doStream(withDefaults(options))
      // The model keeps private fields, so its own methods run on it, not on the proxy.
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/** The current shop's model, for agents' `model` option. */
export const shopModel = async () => resolveModel(await getAiSettingsCached(getDb()))
