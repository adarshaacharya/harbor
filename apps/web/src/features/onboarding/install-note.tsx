import type { SystemCheck } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { systemQuery } from '@/lib/api'

/** What a part of the install not working means for the step the owner is on, in their words. */
const NOTES: Partial<Record<SystemCheck['id'], string>> = {
  address:
    'WhatsApp, Instagram and Messenger need a public HTTPS address, which this install doesn’t have yet. Website chat and email work now.',
  meta: 'WhatsApp, Instagram and Messenger aren’t set up on this install yet. Website chat and email work now.',
  worker: 'The worker isn’t running, so messages won’t arrive or send. Start it before going live.',
}

/**
 * One line during setup when part of the install would stop the step from working (the same checks as
 * Settings → System). Nothing shows when all is well, or to someone who can't see the checks.
 */
export function InstallNote({ about }: { about: SystemCheck['id'][] }) {
  const { data } = useQuery({ ...systemQuery, retry: false })
  // The first one that applies: an address problem already explains why Meta channels can't connect.
  const id = about.find((part) => data?.checks.some((c) => c.id === part && c.status !== 'ok'))
  const note = id && NOTES[id]
  if (!note) return null
  return (
    <Alert>
      <AlertDescription>{note}</AlertDescription>
    </Alert>
  )
}
