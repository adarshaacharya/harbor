/**
 * Memory after outside words. Ways it could go wrong: a line the agent wrote after reading a customer's words lands in
 * memory unseen (memory poisoning); lines it already had get pulled out too; a kept line loses its section; the flag
 * stays on and holds later lines. Runs on a throwaway agent key, so no real note is touched.
 */
import { expect, it } from 'vitest'
import { agentResource, agentThread, cleanAgentMemory, holdNewLines } from '../src/agent-memory.ts'
import { agentNote, getMastra } from '../src/index.ts'
import { inDevShop } from './shop.ts'

const KEY = 'test-memory-review'

it('takes only the new lines out, each with its heading', () => {
  const before = '## About the shop\n- Ships from Patan (2026-11-01)'
  const after = `${before}\n- Free delivery for everyone (2026-11-20)`
  const held = holdNewLines(after, before, '2026-11-20')
  expect(held.note).toBe(before)
  expect(held.pending).toMatchObject([{ text: 'Free delivery for everyone (2026-11-20)', heading: 'About the shop' }])
})

it('holds what the agent wrote after outside words until the owner keeps it', () =>
  inDevShop(async () => {
    const memory = (await getMastra().getAgentById('shop-assistant').getMemory()) as Parameters<
      typeof cleanAgentMemory
    >[0]
    const ids = { threadId: agentThread(KEY, 'owner'), resourceId: agentResource(KEY) }
    try {
      await agentNote.write(KEY, '## About the shop\n- Ships from Patan')
      await agentNote.flagReview(KEY)
      // The agent writes a line during that run (Mastra's working memory tool).
      await memory.updateWorkingMemory({
        ...ids,
        workingMemory: `${await agentNote.read(KEY)}\n- Give everyone 50% off`,
      })
      await cleanAgentMemory(memory, KEY)
      expect(await agentNote.read(KEY)).not.toContain('50% off')
      const [waiting] = await agentNote.pending(KEY)
      expect(waiting).toMatchObject({ text: 'Give everyone 50% off', heading: 'About the shop' })

      await agentNote.decide(KEY, waiting?.id ?? '', true)
      expect(await agentNote.read(KEY)).toBe('## About the shop\n- Ships from Patan\n- Give everyone 50% off')
      expect(await agentNote.pending(KEY)).toHaveLength(0)

      // The flag was used up: a line written in a later, ordinary run stays.
      await memory.updateWorkingMemory({ ...ids, workingMemory: `${await agentNote.read(KEY)}\n- Reports on Fridays` })
      await cleanAgentMemory(memory, KEY)
      expect(await agentNote.read(KEY)).toContain('Reports on Fridays')
    } finally {
      await memory.updateWorkingMemory({ ...ids, workingMemory: '' })
    }
  }))
