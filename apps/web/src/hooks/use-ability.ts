import { defineAbilityFor } from '@harbor/shared/ability'
import { useMemo } from 'react'
import { useCurrentUser } from './use-current-user'

/** The signed-in teammate's permissions, from the same rules the server enforces. */
export function useAbility() {
  const user = useCurrentUser()
  const id = user?.id
  const role = user?.role
  return useMemo(() => defineAbilityFor(id ? { id, role } : null), [id, role])
}
