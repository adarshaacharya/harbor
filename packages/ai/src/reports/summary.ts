import { getAgentCached, getAiSettingsCached, getDb } from '@harbor/db'
import { log } from '@harbor/log'
import type { ReportFigures } from '@harbor/shared'
import { Agent } from '@mastra/core/agent'
import { resolveModel } from '../model.ts'

/**
 * A short note on what changed in a saved report since its last run, from the two runs' figures and the first rows
 * of each table. Only reports set to have one; on the Assistant's cheap model, costed like any agent call.
 */
export const reportSummaryAgent = new Agent({
  id: 'report-summary',
  name: 'Report summary',
  instructions: [
    'You write the note sent with a shop’s saved report: what changed since the last run, in at most two short lines.',
    'Use only the numbers given. Name the biggest moves with their numbers ("Pending orders 6 → 11"). If nothing moved, say so in a few words.',
    'Plain words for a shop owner. No greeting, no advice, no Markdown headings.',
  ].join('\n'),
  model: async () => {
    const db = getDb()
    const agent = await getAgentCached(db, 'assistant')
    return resolveModel(await getAiSettingsCached(db), agent.cheapModel ?? agent.model)
  },
})

const MAX_SAMPLE = 1500

/** First lines of each CSV the run made, kept short. */
const sampleOf = (tables: Record<string, string>) =>
  Object.entries(tables)
    .map(([name, csv]) => `${name}:\n${csv.split('\n').slice(0, 15).join('\n').slice(0, MAX_SAMPLE)}`)
    .join('\n\n')

/** The note, or null when there's nothing to compare yet or the model is unavailable (the run still goes out). */
export async function summarizeChange(input: {
  title: string
  now: ReportFigures
  before: ReportFigures | null
  tables: { now: Record<string, string>; before: Record<string, string> }
}): Promise<string | null> {
  if (!input.before) return null
  const prompt = [
    `Report: ${input.title}`,
    `Figures last run: ${JSON.stringify(input.before)}`,
    `Figures this run: ${JSON.stringify(input.now)}`,
    `Tables last run:\n${sampleOf(input.tables.before) || '(none)'}`,
    `Tables this run:\n${sampleOf(input.tables.now) || '(none)'}`,
  ].join('\n\n')
  try {
    // Through Mastra, so the call is traced and its cost recorded like any agent's. Lazy: index.ts imports this file.
    const { getMastra } = await import('../index.ts')
    const result = await getMastra()
      .getAgentById('report-summary')
      .generate(prompt, {
        tracingOptions: { rootSpanName: `report summary: ${input.title}` },
      })
    return result.text.trim().slice(0, 400) || null
  } catch (err) {
    log.warn('[reports] summary failed', err instanceof Error ? err.message : err)
    return null
  }
}
