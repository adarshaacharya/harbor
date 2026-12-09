import type { RoutineOutcome } from '@harbor/shared'

/** How a routine run went, as its label and badge tone. */
export const OUTCOME: Record<RoutineOutcome, { label: string; tone: 'warning' | 'outline' | 'muted' | 'danger' }> = {
  needs_you: { label: 'Needs you', tone: 'warning' },
  found: { label: 'Found something', tone: 'outline' },
  nothing: { label: 'Nothing to do', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
}
