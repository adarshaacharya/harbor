import { createApiTokenBody } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { agentTokensQuery, createAgentToken, revokeAgentToken } from '@/lib/api'
import { ago, CopyBlock, Part } from './parts'

/** Personal tokens, for AI apps and scripts that can't sign in. Each acts as the teammate who made it. */
export function PersonalTokens({ url }: { url: string }) {
  const queryClient = useQueryClient()
  const { data: tokens } = useQuery(agentTokensQuery)
  const [making, setMaking] = useState(false)
  const [created, setCreated] = useState<string>()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: agentTokensQuery.queryKey })
  const revoke = useMutation({
    mutationFn: revokeAgentToken,
    onSuccess: () => {
      toast.success('Token revoked. Apps using it are cut off.')
      refresh()
    },
  })
  const create = useMutation({
    mutationFn: createAgentToken,
    onSuccess: ({ token }) => {
      setCreated(token)
      setMaking(false)
      form.reset()
      refresh()
    },
  })
  const form = useAppForm({
    defaultValues: { name: '', scope: 'read' as 'read' | 'write' },
    validators: { onSubmit: createApiTokenBody },
    onSubmit: ({ value }) => create.mutateAsync(value),
  })

  return (
    <Part
      title="Personal tokens"
      action={
        !making && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setCreated(undefined)
              setMaking(true)
            }}
          >
            <Plus data-icon="inline-start" />
            New token
          </Button>
        )
      }
    >
      <p className="text-[13px] text-muted-foreground">
        For apps that can’t sign in. A token acts as you in this shop.
      </p>
      {created && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-warning/40 bg-warning/5 p-3 text-[13px]">
          <span className="font-medium text-foreground">Copy it now; it’s shown only once.</span>
          <CopyBlock text={created} what="Token" />
          <span className="text-muted-foreground">
            Send it as <code className="font-mono text-xs">Authorization: Bearer …</code> to {url}
          </span>
        </div>
      )}
      {making && (
        <form.AppForm>
          <form
            onSubmit={submitWith(form)}
            noValidate
            className="flex flex-col gap-3 rounded-[10px] border p-3.5"
            aria-label="New token"
          >
            <FieldGroup>
              <form.AppField name="name">
                {(field) => <field.TextField label="Name" placeholder="e.g. Cursor on my laptop" />}
              </form.AppField>
              <form.AppField name="scope">
                {(field) => (
                  <field.SelectField
                    label="Can"
                    options={[
                      { value: 'read', label: 'Look things up' },
                      { value: 'write', label: 'Look up and make changes' },
                    ]}
                  />
                )}
              </form.AppField>
            </FieldGroup>
            <form.FormError error={create.error} />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setMaking(false)}>
                Cancel
              </Button>
              <form.SubmitButton size="sm">
                <KeyRound data-icon="inline-start" />
                Create token
              </form.SubmitButton>
            </div>
          </form>
        </form.AppForm>
      )}
      {tokens && tokens.length > 0 && (
        <ul className="flex flex-col divide-y rounded-[10px] border">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <KeyRound className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 text-foreground">
                  <span className="truncate">{t.name}</span>
                  {t.scope === 'write' && <Badge variant="warning">Can change</Badge>}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  …{t.hint} · {t.mine ? 'yours' : t.owner} · {t.lastUsedAt ? `used ${ago(t.lastUsedAt)}` : 'never used'}
                </span>
              </span>
              <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}
