import { brokenBy, type PlaybookBody, type TestChatRunSummary, testsForSkill } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { checkSkill, playbooksQuery, savePlaybook, testChatsQuery } from '@/lib/api'

/**
 * Saving a skill (`id` when it exists), checked first with the tests its words can change. New words that broke a
 * test wait in `broke` until the owner saves anyway or goes back; nothing is saved meanwhile. `onSaved` gets the
 * run when one passed.
 */
export function useCheckedSkillSave({
  id,
  onSaved,
}: {
  id?: string
  onSaved: (run: TestChatRunSummary | null) => void
}) {
  const queryClient = useQueryClient()
  const { data: allTests = [] } = useQuery(testChatsQuery)
  const [broke, setBroke] = useState<{ body: PlaybookBody; run: TestChatRunSummary } | null>(null)
  const save = useMutation({
    mutationFn: ({ body }: { body: PlaybookBody; run: TestChatRunSummary | null }) => savePlaybook(body, id),
    onSuccess: (_saved, { run }) => {
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      onSaved(run)
    },
  })
  const check = useMutation({ mutationFn: checkSkill })
  // A skill's own tests when it has some (they belong to it); otherwise the tests of the agents using it.
  const own = id ? allTests.filter((t) => t.playbookId === id) : []
  const testsFor = (agents: string[]) => (own.length ? own : testsForSkill(allTests, agents))

  /** Saves `body`; with `checked`, runs the tests first when the skill is on and some can show the change. */
  const submit = async (body: PlaybookBody, { checked }: { checked: boolean }) => {
    if (!checked || !body.enabled || !testsFor(body.agents).length) return save.mutateAsync({ body, run: null })
    const run = await check.mutateAsync({ id, ...body })
    if (brokenBy(run).length) return setBroke({ body, run })
    return save.mutateAsync({ body, run })
  }

  return {
    submit,
    broke,
    back: () => setBroke(null),
    saveAnyway: () => broke && save.mutate({ body: broke.body, run: null }),
    save,
    check,
    allTests,
    testsFor,
  }
}
