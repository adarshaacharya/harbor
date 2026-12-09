import { type ActionTemplate, type AiTool, COURIER_INFO, COURIERS, type CourierId } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ExternalLink, Plus, Search, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import aftershipLogo from '@/assets/brands/aftership.svg'
import easypostLogo from '@/assets/brands/easypost.svg'
import loopLogo from '@/assets/brands/loop.svg'
import loyaltylionLogo from '@/assets/brands/loyaltylion.png'
import razorpayLogo from '@/assets/brands/razorpay.svg'
import shippoLogo from '@/assets/brands/shippo.png'
import shipstationLogo from '@/assets/brands/shipstation.png'
import smileLogo from '@/assets/brands/smile.png'
import stripeLogo from '@/assets/brands/stripe.svg'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { Switch } from '@/components/ui/switch'
import { actionTemplatesQuery, addActionTemplate, couriersQuery, deleteAiTool, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CourierDialog, CourierLogo } from '../connectors/couriers'
import { ToolRow } from '.'

type Template = ActionTemplate & { fits: boolean; added: boolean }

const AGENT_NAME = { sales: 'Shop assistant', assistant: 'Operations agent' } as const

/** Each provider's logo, by template key (from Simple Icons, or the provider's own site). */
export const LOGOS: Record<string, string> = {
  aftership: aftershipLogo,
  shippo: shippoLogo,
  easypost: easypostLogo,
  shipstation: shipstationLogo,
  stripe: stripeLogo,
  razorpay: razorpayLogo,
  loop: loopLogo,
  smile: smileLogo,
  loyaltylion: loyaltylionLogo,
}

export function Logo({ template, className }: { template: ActionTemplate; className?: string }) {
  const src = LOGOS[template.key]
  return src ? (
    <img src={src} alt="" className={cn('size-5 shrink-0 rounded object-contain', className)} />
  ) : (
    <span
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-semibold text-muted-foreground',
        className,
      )}
    >
      {template.name.charAt(0)}
    </span>
  )
}

/** Ready-made apps not yet connected, the shop's country first; each opens its setup box. */
export function AppCards({ open, onOpen }: { open?: string; onOpen: (key?: string) => void }) {
  const { data: templates = [] } = useQuery(actionTemplatesQuery)
  const { data: couriers = [] } = useQuery(couriersQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const [category, setCategory] = useState<string>()
  const [search, setSearch] = useState('')
  const chosen = templates.find((t) => t.key === open)
  const country = workspace?.country ?? null
  // Apps and couriers not connected yet, one catalogue, the ones for the shop's country first.
  const left = [
    ...templates
      .filter((t) => !t.added)
      .map((t) => ({
        key: t.key,
        name: t.name,
        category: t.category as string,
        description: t.description,
        logo: <Logo template={t} />,
        fits: t.fits,
      })),
    ...COURIERS.filter((id) => !couriers.find((c) => c.courier === id)?.hasKeys).map((id) => ({
      key: id,
      name: COURIER_INFO[id].label,
      category: 'Couriers',
      description: COURIER_INFO[id].description,
      logo: <CourierLogo courier={id} />,
      fits: Boolean(country && COURIER_INFO[id].countries.includes(country)),
    })),
  ].sort((a, b) => Number(b.fits) - Number(a.fits))
  const categories = [...new Set(left.map((t) => t.category))]
  const shown = left.filter(
    (t) =>
      (!category || t.category === category) &&
      `${t.name} ${t.category} ${t.description}`.toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[undefined, ...categories].map((c) => (
            <button
              key={c ?? 'all'}
              type="button"
              onClick={() => setCategory(c)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                category === c
                  ? 'border-foreground bg-foreground text-background'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {c ?? 'All'}
            </button>
          ))}
        </div>
        <div className="relative ms-auto w-full sm:w-52">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search apps"
            aria-label="Search apps"
            className="h-8 ps-8 text-[13px]"
          />
        </div>
      </div>
      {shown.length === 0 && (
        <p className="py-6 text-center text-xs text-muted-foreground">
          No app found. Add your own API from the menu at the top.
        </p>
      )}
      {/* About three rows, then the catalogue scrolls inside itself so the page stays short. */}
      <div className="-m-1 grid max-h-[27rem] gap-2.5 overflow-y-auto p-1 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => onOpen(t.key)}
            className="group flex flex-col gap-2.5 rounded-xl border bg-card p-4 text-start transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex items-center justify-between">
              <span className="flex size-9 items-center justify-center rounded-[9px] border bg-background">
                {t.logo}
              </span>
              <Plus className="size-4 text-faint-foreground transition-colors group-hover:text-foreground" />
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="flex items-baseline gap-1.5 font-medium text-foreground">
                {t.name}
                <span className="text-xs font-normal text-muted-foreground">{t.category}</span>
              </span>
              <span className="text-pretty text-xs text-muted-foreground">{t.description}</span>
            </span>
          </button>
        ))}
      </div>
      <TemplateDialog template={chosen} onClose={() => onOpen(undefined)} />
      <CourierDialog
        courier={(COURIERS as readonly string[]).includes(open ?? '') ? (open as CourierId) : undefined}
        onClose={() => onOpen(undefined)}
      />
    </>
  )
}

/** One template: what it lets the AI do, the shop's key, and whether the AI answers on its own. */
function TemplateDialog({ template, onClose }: { template?: Template; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [secret, setSecret] = useState('')
  const [addSkill, setAddSkill] = useState(true)
  const add = useMutation({
    mutationFn: () => addActionTemplate(template?.key ?? '', { secret: secret.trim(), addSkill }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['ai-tools'] })
      toast.success(`${template?.name} connected`)
      setSecret('')
      onClose()
    },
  })
  return (
    <Dialog open={Boolean(template)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {template && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (secret.trim()) add.mutate()
            }}
          >
            <div className="flex items-center gap-3 px-5 pt-5 pb-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background">
                <Logo template={template} className="size-6" />
              </span>
              <div className="flex min-w-0 flex-col">
                <DialogTitle className="text-base">Connect {template.name}</DialogTitle>
                <DialogDescription className="text-[13px]">{template.description}</DialogDescription>
              </div>
            </div>

            <ul className="flex flex-col gap-2 border-y bg-muted/40 px-5 py-3.5 text-[13px]">
              {template.tools.map((tool) => (
                <li key={tool.name} className="flex items-center gap-2.5">
                  {tool.kind === 'action' ? (
                    <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <Check className="size-4 shrink-0 text-success" />
                  )}
                  {tool.summary}
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-4 px-5 py-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="template-key">{template.name} API key</Label>
                <PasswordInput
                  id="template-key"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  autoComplete="off"
                  autoFocus
                />
                <a
                  href={template.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  Find it in {template.keyHelp}
                  <ExternalLink className="size-3" />
                </a>
              </div>
              <div className="flex items-start gap-3 rounded-lg border px-3.5 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Label htmlFor="template-skill">{template.skill.offer}</Label>
                  <span className="text-xs text-muted-foreground">
                    Adds the skill “{template.skill.name}” to the{' '}
                    {template.skill.agents.map((a) => AGENT_NAME[a]).join(' and ')}. Change it any time in Skills.
                  </span>
                </div>
                <Switch id="template-skill" checked={addSkill} onCheckedChange={setAddSkill} className="mt-0.5" />
              </div>
              {add.error && (
                <Alert variant="destructive">
                  <AlertDescription>{add.error.message}</AlertDescription>
                </Alert>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t px-5 py-3">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!secret.trim() || add.isPending}>
                {add.isPending ? 'Connecting…' : 'Connect'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A connected app: its tools (each can be switched off or edited) and a way to disconnect it. */
export function AppDialog({
  template,
  tools,
  canEdit,
  onEdit,
  onClose,
}: {
  template?: ActionTemplate
  tools: AiTool[]
  canEdit: boolean
  onEdit: (tool: AiTool) => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const disconnect = useMutation({
    mutationFn: () => Promise.all(tools.map((t) => deleteAiTool(t.id))),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['ai-tools'] })
      toast.success(`${template?.name} disconnected`)
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Dialog open={Boolean(template)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {template && (
          <>
            <div className="flex items-center gap-3 px-5 pt-5 pb-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background">
                <Logo template={template} className="size-6" />
              </span>
              <div className="flex min-w-0 flex-col">
                <DialogTitle className="text-base">{template.name}</DialogTitle>
                <DialogDescription className="text-[13px]">{template.description}</DialogDescription>
              </div>
            </div>
            <div className="border-t">
              {tools.map((tool) => (
                <ToolRow
                  key={tool.id}
                  tool={tool}
                  canEdit={canEdit}
                  onEdit={() => onEdit(tool)}
                  icon={<Logo template={template} className="size-4" />}
                />
              ))}
            </div>
            <div className="flex justify-between gap-2 border-t px-5 py-3">
              {canEdit ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate()}
                >
                  Disconnect
                </Button>
              ) : (
                <span />
              )}
              <Button type="button" variant="outline" onClick={onClose}>
                Done
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
