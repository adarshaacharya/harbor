import { createApiTokenBody } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { Blocks, ChevronRight, Copy, ExternalLink, Globe, KeyRound, Plus, TriangleAlert } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import claudeLogo from '@/assets/brands/claude.svg'
import geminiLogo from '@/assets/brands/gemini.svg'
import openaiLogo from '@/assets/brands/openai.svg'
import { submitWith, useAppForm } from '@/components/form'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  agentInfoQuery,
  agentTokensQuery,
  connectedAppsQuery,
  createAgentToken,
  disconnectApp,
  revokeAgentToken,
  shopsQuery,
} from '@/lib/api'
import { ContentSection, SettingsBox } from '../components/content-section'

/** Underlined tabs, one per AI app. */
const tabClass =
  'h-full flex-none rounded-none border-0 border-b-2 border-transparent px-2.5 text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent'

const copy = (text: string, what: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`))

const ago = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true })

/** Opens Claude's "Add custom connector" form with this shop filled in. */
const claudeLink = (url: string, shop: string) =>
  `https://claude.ai/customize/connectors?${new URLSearchParams({
    modal: 'add-custom-connector',
    connectorName: shop,
    connectorUrl: url,
  })}`

function Address({ url }: { url: string }) {
  return (
    <button
      type="button"
      onClick={() => copy(url, 'Address')}
      className="rounded bg-muted px-1 py-0.5 font-mono text-xs break-all hover:bg-muted/70"
    >
      {url}
    </button>
  )
}

function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-3 text-[13px]">
      {steps.map((step, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed list
        <li key={i} className="flex gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium">
            {i + 1}
          </span>
          <span className="pt-0.5">{step}</span>
        </li>
      ))}
    </ol>
  )
}

/** One AI app's tab: its main button, then the steps. */
function AppPanel({ action, steps }: { action: ReactNode; steps: ReactNode[] }) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <Steps steps={steps} />
      <div className="flex justify-end border-t pt-3">{action}</div>
    </div>
  )
}

/** Connect Claude, ChatGPT and other AI apps to this shop over MCP. */
export function SettingsAgents() {
  const queryClient = useQueryClient()
  const { data: info } = useQuery(agentInfoQuery)
  const { data: shops } = useQuery(shopsQuery)
  const { data: apps } = useQuery(connectedAppsQuery)
  const disconnect = useMutation({
    mutationFn: disconnectApp,
    onSuccess: () => {
      toast.success('Disconnected. The app can no longer reach this shop.')
      void queryClient.invalidateQueries({ queryKey: connectedAppsQuery.queryKey })
    },
  })
  const url = info?.url ?? ''
  const shopName = shops?.shops.find((s) => s.id === shops.current)?.name ?? 'My shop'
  const copyButton = (
    <Button size="sm" variant="outline" disabled={!url} onClick={() => copy(url, 'Address')}>
      <Copy data-icon="inline-start" />
      Copy address
    </Button>
  )

  return (
    <ContentSection
      back={{ to: '/settings/connectors', label: 'Connectors' }}
      title="Claude & ChatGPT"
      desc="Look up and manage this shop from Claude, ChatGPT and similar apps. They sign in as you and ask before every change."
    >
      <div className="flex flex-col gap-2">
        <SettingsBox>
          <Tabs defaultValue="claude" className="gap-0">
            <TabsList className="h-11 w-full justify-start gap-1 rounded-none border-b bg-transparent px-3 py-0">
              <TabsTrigger value="claude" className={tabClass}>
                <img src={claudeLogo} alt="" className="size-4" />
                Claude
              </TabsTrigger>
              <TabsTrigger value="chatgpt" className={tabClass}>
                <img src={openaiLogo} alt="" className="size-4 dark:invert" />
                ChatGPT
              </TabsTrigger>
              <TabsTrigger value="gemini" className={tabClass}>
                <img src={geminiLogo} alt="" className="size-4" />
                Gemini
              </TabsTrigger>
              <TabsTrigger value="other" className={tabClass}>
                <Blocks />
                Other apps
              </TabsTrigger>
            </TabsList>
            <TabsContent value="claude">
              <AppPanel
                action={
                  <Button size="sm" asChild disabled={!url}>
                    <a href={claudeLink(url, shopName)} target="_blank" rel="noreferrer">
                      Add to Claude
                      <ExternalLink data-icon="inline-end" />
                    </a>
                  </Button>
                }
                steps={[
                  <>
                    Click <b>Add to Claude</b>. Claude (web or desktop) opens <b>Add custom connector</b> with your shop
                    filled in.
                  </>,
                  <>
                    Click <b>Add</b>, then <b>Connect</b>.
                  </>,
                  <>
                    Sign in here, pick the shop and click <b>Allow</b>.
                  </>,
                  <>
                    Form empty? In Claude go to <b>Settings → Connectors → Add custom connector</b> and paste{' '}
                    <Address url={url} />
                  </>,
                ]}
              />
            </TabsContent>
            <TabsContent value="chatgpt">
              <AppPanel
                action={copyButton}
                steps={[
                  <>
                    In ChatGPT open <b>Settings → Apps → Advanced settings</b> and turn on <b>Developer mode</b>.
                  </>,
                  <>
                    Choose <b>Create app</b>, name it after your shop and paste <Address url={url} />
                  </>,
                  <>
                    Pick <b>OAuth</b> for sign-in and create it.
                  </>,
                  <>
                    Sign in here when asked, pick the shop and click <b>Allow</b>. Then turn the app on in a chat.
                  </>,
                ]}
              />
            </TabsContent>
            <TabsContent value="gemini">
              <AppPanel
                action={copyButton}
                steps={[
                  <>
                    In Gemini open <b>Settings → Connected apps</b> and add a <b>custom app</b>.
                  </>,
                  <>
                    Paste <Address url={url} /> and continue.
                  </>,
                  <>
                    Sign in here when asked, pick the shop and click <b>Allow</b>.
                  </>,
                  'Gemini Enterprise or Business: your Google admin adds it as a custom MCP connector with this address.',
                ]}
              />
            </TabsContent>
            <TabsContent value="other">
              <AppPanel
                action={copyButton}
                steps={[
                  <>
                    In the app, add a remote MCP server (connector) with the address <Address url={url} />
                  </>,
                  <>
                    Sign in here when asked, pick the shop and click <b>Allow</b>.
                  </>,
                  'App can’t sign in? Create a personal token under Advanced and use that instead.',
                ]}
              />
            </TabsContent>
          </Tabs>
        </SettingsBox>
        {info && !info.public && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" />
            Claude, ChatGPT and Gemini need the app on a public web address; whoever installed it can set one
            (PUBLIC_URL). Apps on this computer work now.
          </p>
        )}
      </div>

      {apps && apps.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-foreground">Connected</span>
          <SettingsBox className="divide-y">
            {apps.map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-3">
                <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white">
                  {a.icon ? (
                    <img src={a.icon} alt="" className="size-full object-cover" />
                  ) : (
                    <Globe className="size-4 text-muted-foreground" />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    {a.name}
                    {a.scope === 'write' && <Badge variant="warning">Can change</Badge>}
                  </span>
                  <span className="text-xs text-muted-foreground">Connected {ago(a.createdAt)}</span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate(a.id)}
                >
                  Disconnect
                </Button>
              </div>
            ))}
          </SettingsBox>
        </div>
      )}

      <PersonalTokens url={url} />
    </ContentSection>
  )
}

/** Tokens for apps that can't sign in, folded away under Advanced. */
function PersonalTokens({ url }: { url: string }) {
  const queryClient = useQueryClient()
  const { data: tokens } = useQuery(agentTokensQuery)
  const [open, setOpen] = useState(false)
  const [created, setCreated] = useState<string>()
  const revoke = useMutation({
    mutationFn: revokeAgentToken,
    onSuccess: () => {
      toast.success('Token revoked. Apps using it are cut off.')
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
    <Collapsible className="group/advanced flex flex-col gap-2">
      <CollapsibleTrigger className="flex items-center gap-1 self-start text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-4 transition-transform group-data-[state=open]/advanced:rotate-90" />
        Advanced: personal tokens
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <p className="flex-1 text-[13px] text-muted-foreground">
            For apps and scripts that can’t sign in. A token acts as you in this shop.
          </p>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              setOpen(next)
              if (!next) setCreated(undefined)
            }}
          >
            <DialogTrigger asChild>
              <Button size="sm" variant="outline">
                <Plus data-icon="inline-start" />
                New token
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              {created ? (
                <>
                  <DialogHeader>
                    <DialogTitle>Your token</DialogTitle>
                    <DialogDescription>Copy it now; it is shown only once. Keep it secret.</DialogDescription>
                  </DialogHeader>
                  <div className="flex flex-col gap-3 text-[13px]">
                    <div className="flex items-center gap-2 rounded-md bg-muted p-2.5">
                      <code className="flex-1 font-mono text-xs break-all">{created}</code>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Copy token"
                        onClick={() => copy(created, 'Token')}
                      >
                        <Copy />
                      </Button>
                    </div>
                    <p className="text-muted-foreground">
                      Use the address <Address url={url} /> and send the token as{' '}
                      <code className="font-mono text-xs">Authorization: Bearer …</code>
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <DialogHeader>
                    <DialogTitle>New token</DialogTitle>
                    <DialogDescription>Changes always need a preview and your yes in the app first.</DialogDescription>
                  </DialogHeader>
                  <form.AppForm>
                    <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-4">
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
                      <form.SubmitButton className="self-end">
                        <KeyRound data-icon="inline-start" />
                        Create token
                      </form.SubmitButton>
                    </form>
                  </form.AppForm>
                </>
              )}
            </DialogContent>
          </Dialog>
        </div>
        {tokens && tokens.length > 0 && (
          <SettingsBox className="divide-y">
            {tokens.map((t) => (
              <div key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    {t.name}
                    {t.scope === 'write' && <Badge variant="warning">Can change</Badge>}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    …{t.hint} · {t.mine ? 'yours' : t.owner} ·{' '}
                    {t.lastUsedAt ? `used ${ago(t.lastUsedAt)}` : 'never used'}
                  </span>
                </span>
                <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                  Revoke
                </Button>
              </div>
            ))}
          </SettingsBox>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
