import { useQuery } from '@tanstack/react-query'
import { agentsQuery } from '@/lib/api'

/** The shop's agents (built-in and made by the owner) and a way to name one by its key. */
export function useAgents() {
  const { data: agents = [] } = useQuery(agentsQuery)
  const nameOf = (key: string) => agents.find((a) => a.id === key)?.name ?? key
  return { agents, nameOf }
}
