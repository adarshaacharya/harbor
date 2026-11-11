import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'

type Message = ProcessInputStepArgs['messages'][number]

/** What a person wrote: a user message's text, not a signal (a finished task, a note) or a tool result. */
const wordsOf = (m: Message) => {
  if (m.role !== 'user') return ''
  if ((m.content as { metadata?: { signal?: unknown } }).metadata?.signal) return ''
  const text = (m.content.parts ?? [])
    .flatMap((p) => (p.type === 'text' ? [p.text] : []))
    .join(' ')
    .trim()
  // Our own notes reach the model as user-side XML (<current-time>, <system-reminder>…): not the owner's words.
  return text.startsWith('<') ? '' : text
}

/**
 * Which language to answer in, as a short note before a run's first model call (a transient Mastra signal, never
 * saved): the language of the latest message a person wrote in this chat, quoted, so a run started by a finished
 * task, or one where the agent's memory says "writes in Nepali", still answers in the language the owner just used.
 * Language is never a memory rule (agent-memory.ts drops such bullets); it follows each message.
 */
export class ReplyLanguage implements Processor<'reply-language'> {
  readonly id = 'reply-language'
  readonly name = 'Reply language'

  async processInputStep({ messages, sendSignal, stepNumber }: ProcessInputStepArgs) {
    if (stepNumber > 0) return
    const latest = messages.map(wordsOf).findLast(Boolean)
    const contents = latest
      ? `Answer in the language of the latest message a person wrote here, whatever your memory note says: "${latest.slice(0, 120)}${latest.length > 120 ? '…' : ''}"`
      : 'Answer in English unless the person writes in another language.'
    await sendSignal?.({ type: 'reactive', tagName: 'reply-language', contents, transient: true })
  }
}
