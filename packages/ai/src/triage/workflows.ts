import { createStep, createWorkflow } from '@mastra/core/workflows'
import { triageWithChatModel } from './chat-model.ts'
import { triageWithJev } from './jev.ts'
import { triageInput, triageResult } from './questions.ts'

/** Mastra workflows around the two ways of answering the quick checks, so the eval can run them as experiments. */
export const triageJevWorkflow = createWorkflow({
  id: 'triage-jev',
  inputSchema: triageInput,
  outputSchema: triageResult,
})
  .then(
    createStep({
      id: 'ask-jev',
      inputSchema: triageInput,
      outputSchema: triageResult,
      execute: async ({ inputData }) => {
        const key = process.env.TYPESAFE_API_KEY
        if (!key) throw new Error('TYPESAFE_API_KEY is not set')
        return triageWithJev(inputData, key)
      },
    }),
  )
  .commit()

export const triageChatModelWorkflow = createWorkflow({
  id: 'triage-chat-model',
  inputSchema: triageInput,
  outputSchema: triageResult,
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
