import { AGENT_TEMPLATES, type AgentTemplate } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { LibraryBig } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { addAgentFromLibrary, agentsQuery } from '@/lib/api'

/**
 * Ready-made agents that talk to customers (Bik's and Manifest's library): one click adds one as a draft, with its
 * words and tools filled in, to change before it goes live.
 */
export function LibraryButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label="Library">
        <LibraryBig data-icon="inline-start" />
        <span className="max-md:hidden">Library</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Library</DialogTitle>
            <DialogDescription>Ready-made agents. Each starts as a draft you can change.</DialogDescription>
          </DialogHeader>
          <ul className="grid gap-2 sm:grid-cols-2">
            {AGENT_TEMPLATES.map((t) => (
              <TemplateCard key={t.id} template={t} onAdded={() => setOpen(false)} />
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}

function TemplateCard({ template: t, onAdded }: { template: AgentTemplate; onAdded: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { data: agents = [] } = useQuery(agentsQuery)
  const added = agents.some((a) => a.name === t.name)
  const add = useMutation({
    mutationFn: () => addAgentFromLibrary(t.id),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      onAdded()
      void navigate({ to: '/agents/$agentId', params: { agentId: id } })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <li className="flex flex-col gap-2 rounded-xl border p-3.5 text-[13px]">
      <div className="flex flex-col gap-0.5">
        <span className="font-medium text-foreground">{t.name}</span>
        <span className="text-muted-foreground">{t.job}</span>
      </div>
      <p className="line-clamp-2 text-xs text-muted-foreground">Steps in for: {t.topics}</p>
      <Button
        size="sm"
        variant={added ? 'ghost' : 'outline'}
        className="mt-auto self-start"
        disabled={added || add.isPending}
        onClick={() => add.mutate()}
        aria-label={added ? `${t.name} added` : `Add ${t.name}`}
      >
        {added ? 'Added' : 'Add'}
      </Button>
    </li>
  )
}
