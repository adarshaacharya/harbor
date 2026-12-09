import { getAiSettingsCached, getDb } from '@harbor/db'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { triageWithChatModel } from './chat-model.ts'
import { checksKeyOf, triageWithJev } from './jev.ts'
import { triageInput, triageResult } from './questions.ts'

/** Mastra workflows around the two ways of answering the quick checks, so the eval can run them as experiments. */
export const triageJevWorkflow = createWorkflow({
  id: 'triage-jev',
  inputSchema: triageInput,
  outputSchema: triageResult,
  // Eval runs: one cut off by a restart is not run again on its own (it calls a paid model).
  options: { autoRestartActiveRuns: false },
})
  .then(
    createStep({
      id: 'ask-jev',
      inputSchema: triageInput,
      outputSchema: triageResult,
      execute: async ({ inputData }) => {
        const key = checksKeyOf(await getAiSettingsCached(getDb()))
        if (!key) throw new Error('Quick checks are off: add a TypeSafe key in Settings → Models, keys & usage')
        return triageWithJev(inputData, key)
      },
    }),
  )
  .commit()

export const triageChatModelWorkflow = createWorkflow({
  id: 'triage-chat-model',
  inputSchema: triageInput,
  outputSchema: triageResult,
  // Eval runs: one cut off by a restart is not run again on its own (it calls a paid model).
  options: { autoRestartActiveRuns: false },
})
  .then(
    createStep({
      id: 'ask-chat-model',
      inputSchema: triageInput,
      outputSchema: triageResult,
      execute: async ({ inputData }) => triageWithChatModel(inputData, { eval: true }),
    }),
  )
  .commit()
