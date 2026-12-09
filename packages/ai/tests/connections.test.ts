/** Every ready-made connection's tools pass the same rules as a tool the owner writes by hand. */
import { ACTION_TEMPLATES, aiToolBody } from '@harbor/shared'
import { expect, it } from 'vitest'

it('every ready-made template tool passes the rules a hand-made tool does', () => {
  const invalid = ACTION_TEMPLATES.flatMap((t) =>
    t.tools.flatMap((tool) => {
      const { summary: _summary, ...body } = tool
      const parsed = aiToolBody.safeParse({ ...body, enabled: true })
      return parsed.success ? [] : [`${t.key}/${tool.name}: ${parsed.error.issues[0]?.message}`]
    }),
  )
  expect(invalid).toEqual([])
})
