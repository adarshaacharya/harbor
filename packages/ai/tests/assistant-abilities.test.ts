/** "What can you do?" stays true: the abilities list names only the Assistant's tools, and every change it can make. */
import { describe, expect, it } from 'vitest'

// Through the package entry first: the agents import each other.
await import('../src/index.ts')
const { assistantToolNames } = await import('../src/agents/shop-assistant.ts')
const { ABILITIES } = await import('../src/agents/abilities.ts')
const { closeness } = await import('../src/agents/build-tools.ts')

describe('the abilities list', () => {
  const named = new Set(ABILITIES.flatMap((a) => a.tools))

  it('names only tools the Assistant has', () => {
    expect([...named].filter((t) => !assistantToolNames.all.includes(t))).toEqual([])
  })

  it('names every change the Assistant can make', () => {
    const changes = assistantToolNames.changes.filter((t) => t !== 'planChanges')
    expect(changes.filter((t) => !named.has(t))).toEqual([])
  })

  it('keeps removing a skill out of plans: it gets its own card', () => {
    expect(assistantToolNames.plan).not.toContain('removeSkill')
    expect(assistantToolNames.plan).toEqual(expect.arrayContaining(['createAgent', 'updateSkill', 'addKnowledge']))
  })
})

describe('finding a close match before making a new one', () => {
  it('ranks the shop’s returns skill above an unrelated one', () => {
    const asked = 'I want a skill for returns and exchanges'
    const returns = closeness(asked, 'Returns helper', 'A customer wants to return or exchange an item')
    const upi = closeness(asked, 'UPI payments', 'A customer asks how to pay by UPI')
    expect(returns).toBeGreaterThan(upi)
    expect(upi).toBe(0)
  })

  it('counts a word in the name more than one in what it does', () => {
    expect(closeness('wholesale', 'Wholesale enquiries', '')).toBeGreaterThan(
      closeness('wholesale', 'Bulk', 'wholesale'),
    )
  })
})
