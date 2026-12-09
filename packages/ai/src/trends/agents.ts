import { getAiSettingsCached, getDb } from '@harbor/db'
import { Agent, type ToolsInput } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'
import { webSearchTool } from '@mastra/core/tools'
import { resolveModel } from '../model.ts'

let modelOverride: MastraModelConfig | null = null
/** For checks: answer the workflow's model calls with a scripted model instead of the shop's (no AI is called). */
export const setTrendsModel = (model: MastraModelConfig | null) => {
  modelOverride = model
}
async function trendsModel(): Promise<MastraModelConfig> {
  if (modelOverride) return modelOverride
  return resolveModel(await getAiSettingsCached(getDb()))
}

/**
 * The market trends workflow's model calls, as registered agents so each is traced and its cost lands in AI usage
 * under "Market trends" (usage.ts). Instructions come with each step; the shop's own model does the work.
 */
export const trendsAgent = new Agent({
  id: 'trends',
  durable: false,
  name: 'Market trends',
  instructions: ({ requestContext }) => String(requestContext.get('instructions') ?? ''),
  model: trendsModel,
})

/**
 * Finds pages for one search: with the provider's own web search (Mastra's webSearchTool, OpenAI, Anthropic, Google,
 * xAI), or an OpenRouter `:online` model that searches before it answers. Only the pages it found are used.
 */
export const trendsSearcher = new Agent({
  id: 'trends-searcher',
  durable: false,
  name: 'Market trends search',
  instructions: 'You search the web for a small shop. Find recent, relevant pages and list them with their links.',
  model: async ({ requestContext }) =>
    resolveModel(await getAiSettingsCached(getDb()), String(requestContext.get('searchModel') ?? '') || null),
  tools: ({ requestContext }): ToolsInput =>
    requestContext.get('searchKind') === 'native' ? { web_search: webSearchTool } : {},
})
