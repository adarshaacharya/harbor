/**
 * A specialist working in the background never gets a tool that pauses for the owner (a background task that pauses
 * fails on our durable operations agent, Mastra bug #30182): it prepares changes instead. Inline it works as usual.
 */
import type { ProcessInputStepArgs } from '@mastra/core/processors'
import { RequestContext } from '@mastra/core/request-context'
import { withoutPreparedId } from '@omni/shared'
import { describe, expect, it } from 'vitest'
import { IN_BACKGROUND, PREPARE_TOOL, TeamWork } from '../src/agents/specialists.ts'

const tools = {
  stockLevels: { id: 'stock-levels', requireApproval: false },
  updateStock: { id: 'update-stock', requireApproval: true },
  connector_send: { id: 'connector_send', requireApproval: true },
  submitPlan: { id: 'submit_plan' },
  prepareChanges: { id: PREPARE_TOOL },
}

function toolsFor(background: boolean) {
  const requestContext = new RequestContext()
  requestContext.set(IN_BACKGROUND, background)
  const out = new TeamWork().processInputStep({ requestContext, tools } as unknown as ProcessInputStepArgs)
  return Object.keys(out?.tools ?? {})
}

describe('team work', () => {
  it('prepares changes in the background, with nothing that pauses', () => {
    expect(toolsFor(true)).toEqual(['stockLevels', 'prepareChanges'])
  })

  it('changes things as usual inline', () => {
    expect(toolsFor(false)).toEqual(['stockLevels', 'updateStock', 'connector_send', 'submitPlan'])
  })
})

describe('a prepared answer as the owner reads it', () => {
  const id = 'd16b104f-7e7b-483a-aa3f-f4800771d0cd'
  it('drops the id line', () => {
    expect(withoutPreparedId(`Prepared stock 9 → 11 for your OK.\n\npreparedId: ${id}`)).toBe(
      'Prepared stock 9 → 11 for your OK.',
    )
  })
  it('drops an id in the sentence', () => {
    expect(withoutPreparedId(`Default: 9 → 11; prepared for your approval (preparedId \`${id}\`).`)).toBe(
      'Default: 9 → 11; prepared for your approval.',
    )
  })
})
