import { createApiTokenBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Bot, Copy, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { agentTokensQuery, createAgentToken, revokeAgentToken } from '@/lib/api'
import { ContentSection, SettingsBox } from '../components/content-section'

// In development the app runs on Vite, but the MCP endpoint is on the server.
const mcpUrl = () => `${import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin}/mcp`

const copy = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`))

/** Connect Claude, ChatGPT, Hermes and other AI agents to this shop over MCP, with personal tokens. */
export function SettingsAgents() {
  const queryClient = useQueryClient()
  const { data: tokens, isPending } = useQuery(agentTokensQuery)
  const [created, setCreated] = useState<string>()
  const revoke = useMutation({
    mutationFn: revokeAgentToken,
    onSuccess: () => {
      toast.success('Token revoked. Agents using it are cut off.')
      void queryClient.invalidateQueries({ queryKey: agentTokensQuery.queryKey })
    },
  })
  const create = useMutation({
    mutationFn: createAgentToken,
    onSuccess: ({ token }) => {
      setCreated(token)
      form.reset()
      void queryClient.invalidateQueries({ queryKey: agentTokensQuery.queryKey })
    },
  })
  const form = useAppForm({
    defaultValues: { name: '', scope: 'read' as 'read' | 'write' },
    validators: { onSubmit: createApiTokenBody },
    onSubmit: ({ value }) => create.mutateAsync(value),
  })

  return (
    <ContentSection
      title="AI agents (MCP)"
      desc="Let your own AI agent (Claude, ChatGPT, Hermes, or any MCP client) look up and manage this shop for you. Each token acts as you, with your role, in this shop only."
    >
      <SettingsBox className="flex flex-col gap-3 p-4">
        <span className="font-medium text-foreground">New token</span>
        <form.AppForm>
          <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-3">
            <FieldGroup className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
              <form.AppField name="name">
                {(field) => <field.TextField label="Name" placeholder="e.g. Claude on my laptop" />}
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
            <p className="text-xs text-muted-foreground">
              Changes (stock, prices, orders, messaging customers) always need a preview and a clear yes from you in
              your agent first.
            </p>
            <form.FormError error={create.error} />
            <form.SubmitButton className="self-start">
              <KeyRound data-icon="inline-start" />
              Create token
            </form.SubmitButton>
          </form>
        </form.AppForm>
      </SettingsBox>

      {isPending && <Skeleton className="h-24 rounded-xl" />}
      {tokens && tokens.length > 0 && (
        <SettingsBox className="divide-y">
          {tokens.map((t) => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-3">
              <Bot className="size-4 shrink-0 text-ai" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  {t.name}
                  <Badge variant={t.scope === 'write' ? 'warning' : 'muted'}>
                    {t.scope === 'write' ? 'Can change' : 'Look up only'}
                  </Badge>
                </span>
                <span className="text-xs text-muted-foreground">
                  …{t.hint} · {t.mine ? 'yours' : t.owner} ·{' '}
                  {t.lastUsedAt
                    ? `used ${formatDistanceToNowStrict(new Date(t.lastUsedAt), { addSuffix: true })}`
                    : 'never used'}
                </span>
              </span>
              <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                Revoke
              </Button>
            </div>
          ))}
        </SettingsBox>
      )}

      <Dialog open={Boolean(created)} onOpenChange={(open) => !open && setCreated(undefined)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Your token</DialogTitle>
            <DialogDescription>Copy it now; it is shown only once. Keep it secret like a password.</DialogDescription>
          </DialogHeader>
          {created && <Setup token={created} />}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

/** The token, and how to add the shop to common agents. */
function Setup({ token }: { token: string }) {
  const url = mcpUrl()
  const claudeCode = `claude mcp add --transport http shop ${url} --header "Authorization: Bearer ${token}"`
  const json = JSON.stringify(
    { mcpServers: { shop: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  )
  const block = (text: string, what: string) => (
    <div className="relative">
      <pre className="max-h-48 overflow-auto rounded-md bg-muted p-3 pe-10 font-mono text-[11px] break-all whitespace-pre-wrap">
        {text}
      </pre>
      <Button
        size="icon-sm"
        variant="ghost"
        className="absolute end-1.5 top-1.5"
        aria-label={`Copy ${what}`}
        onClick={() => copy(text, what)}
      >
        <Copy />
      </Button>
    </div>
  )
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      {block(token, 'Token')}
      <Tabs defaultValue="claude-code">
        <TabsList>
          <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
          <TabsTrigger value="json">Claude Desktop, Cursor, others</TabsTrigger>
          <TabsTrigger value="raw">Any MCP client</TabsTrigger>
        </TabsList>
        <TabsContent value="claude-code" className="flex flex-col gap-2 pt-2">
          <span className="text-muted-foreground">Run this in your terminal:</span>
          {block(claudeCode, 'Command')}
        </TabsContent>
        <TabsContent value="json" className="flex flex-col gap-2 pt-2">
          <span className="text-muted-foreground">Add this to the app’s MCP settings file:</span>
          {block(json, 'Settings')}
        </TabsContent>
        <TabsContent value="raw" className="flex flex-col gap-2 pt-2">
          <span className="text-muted-foreground">
            Streamable HTTP, MCP revision 2026-07-28. Send the token as a bearer header.
          </span>
          {block(`URL: ${url}\nHeader: Authorization: Bearer ${token}`, 'Details')}
        </TabsContent>
      </Tabs>
      <p className="text-xs text-muted-foreground">
        Agents outside your network need this server’s public address (for example through Cloudflare Tunnel).
      </p>
    </div>
  )
}
