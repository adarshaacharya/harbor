/**
 * The owner gets answers in the language they just wrote in: each run is told to match their latest message
 * (signals such as a finished task don't count), and memory never keeps a reply-language rule.
 */
import type { ProcessInputStepArgs } from '@mastra/core/processors'
import { describe, expect, it } from 'vitest'
import { tidy } from '../src/agent-memory.ts'
import { ReplyLanguage } from '../src/reply-language.ts'

type Messages = ProcessInputStepArgs['messages']
const user = (text: string, signal = false) =>
  ({
    role: 'user',
    content: { format: 2, parts: [{ type: 'text', text }], ...(signal ? { metadata: { signal: {} } } : {}) },
  }) as unknown as Messages[number]

async function noteFor(messages: Messages, stepNumber = 0) {
  const sent: string[] = []
  await new ReplyLanguage().processInputStep({
    messages,
    stepNumber,
    sendSignal: async (s: { contents: string }) => void sent.push(s.contents),
  } as unknown as ProcessInputStepArgs)
  return sent
}

describe('reply language', () => {
  it('quotes the latest message a person wrote', async () => {
    const [note] = await noteFor([user('मेरो अर्डर कहाँ पुग्यो?'), user('How many orders today?')])
    expect(note).toContain('How many orders today?')
  })

  it('skips signals and our own notes, so a finished task keeps the chat’s language', async () => {
    const [note] = await noteFor([
      user('Check low stock in the background'),
      user('Background task completed', true),
      user('<current-time>It is Monday</current-time>'),
    ])
    expect(note).toContain('Check low stock in the background')
  })

  it('says it once, before the first model call', async () => {
    expect(await noteFor([user('Hi')], 1)).toEqual([])
  })
})

describe('agent memory', () => {
  it('drops a remembered reply language but keeps how the owner likes answers', () => {
    const note = [
      '## About you',
      '- Owner wants money in NPR, in short bullet lists',
      '- Writes in Nepali; reply in Nepali (but reply in English when the request comes in English)',
      '- Owner writes in short bullet lists',
    ].join('\n')
    expect(tidy(note)).toBe(
      [
        '## About you',
        '- Owner wants money in NPR, in short bullet lists',
        '- Owner writes in short bullet lists',
      ].join('\n'),
    )
  })
})
