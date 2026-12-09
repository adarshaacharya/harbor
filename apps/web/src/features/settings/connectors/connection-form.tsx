import { type ConnectorBody, type ConnectorItem, connectorBody } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { SecretValue } from '@/components/secret-value'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { createConnector, updateConnector } from '@/lib/api'

const AUTH = [
  { value: 'none', label: 'No key' },
  { value: 'bearer', label: 'Key (bearer token)' },
  { value: 'header', label: 'Key in a header' },
]

const form = connectorBody.extend({ authHeader: z.string().max(80), secret: z.string().max(4000) })

/**
 * The address and key of a connector. Saving connects to the server and lists its tools, so a wrong address or
 * key shows up here, not later in a chat.
 */
export function ConnectionForm({ connector, onSaved }: { connector?: ConnectorItem; onSaved?: () => void }) {
  const [editingKey, setEditingKey] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const save = useMutation({
    mutationFn: (body: ConnectorBody) => (connector ? updateConnector(connector.id, body) : createConnector(body)),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['connectors'] })
      toast.success(connector ? 'Saved and reconnected' : `Connected ${saved.name} · ${saved.tools.length} tools found`)
      if (connector) onSaved?.()
      else void navigate({ to: '/settings/connectors/$connectorId', params: { connectorId: saved.id } })
    },
  })
  const f = useAppForm({
    defaultValues: {
      name: connector?.name ?? '',
      url: connector?.url ?? '',
      auth: connector?.auth ?? 'none',
      authHeader: connector?.authHeader ?? '',
      secret: '',
    } as z.input<typeof form>,
    validators: { onSubmit: form },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name,
        url: value.url,
        auth: value.auth,
        authHeader: value.auth === 'header' ? value.authHeader || 'X-Api-Key' : null,
        ...(value.secret ? { secret: value.secret } : {}),
      }),
  })
  const auth = useStore(f.store, (s) => s.values.auth)

  return (
    <f.AppForm>
      <form onSubmit={submitWith(f)} noValidate className="flex max-w-xl flex-col gap-4">
        <f.AppField name="name">
          {(field) => <field.TextField label="Name" placeholder="e.g. Google Sheets" maxLength={60} />}
        </f.AppField>
        <f.AppField name="url">
          {(field) => (
            <field.TextField
              label="Server address"
              placeholder="https://example.com/mcp"
              description={
                connector
                  ? 'Keys in the address are hidden. Leave it as is to keep the saved one.'
                  : 'The MCP address the service gives you, even if it has a key in it: it’s kept encrypted.'
              }
            />
          )}
        </f.AppField>
        <f.AppField name="auth">{(field) => <field.SelectField label="Sign-in" options={AUTH} />}</f.AppField>
        {auth === 'header' && (
          <f.AppField name="authHeader">
            {(field) => <field.TextField label="Header name" placeholder="X-Api-Key" maxLength={80} />}
          </f.AppField>
        )}
        {auth !== 'none' && connector?.hasSecret && !editingKey && (
          <div className="flex flex-col gap-1.5">
            <Label>Key</Label>
            <SecretValue
              secret={{ name: 'connector.key', id: connector.id }}
              label="key"
              onEdit={(current) => {
                f.setFieldValue('secret', current)
                setEditingKey(true)
              }}
            />
          </div>
        )}
        {auth !== 'none' && (!connector?.hasSecret || editingKey) && (
          <f.AppField name="secret">
            {(field) => <field.PasswordField label="Key" placeholder="Paste the key" />}
          </f.AppField>
        )}
        <f.FormError error={save.error} />
        <div className="flex gap-2">
          <f.SubmitButton>{connector ? 'Save and reconnect' : 'Connect'}</f.SubmitButton>
          {!connector && (
            <Button asChild variant="ghost">
              <Link to="/settings/connectors">Cancel</Link>
            </Button>
          )}
        </div>
      </form>
    </f.AppForm>
  )
}

/** Settings → Connectors → Add connector. */
export function NewConnector() {
  return (
    <div className="flex flex-col gap-5.5">
      <div className="flex flex-col gap-2">
        <Link
          to="/settings/connectors"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Connectors
        </Link>
        <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground md:text-[17px]">Add connector</h2>
        <p className="text-muted-foreground">
          Paste the MCP address of a service. We connect once to list what it can do; you choose what the AI may use.
        </p>
      </div>
      <ConnectionForm />
    </div>
  )
}
