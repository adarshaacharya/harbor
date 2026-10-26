import type { CreateTemplateBody, MessageTemplate } from '@omni/shared'
import { templateVariables } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, FileText, MoreHorizontal, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { TemplatePreview, templateStatus } from '@/features/templates/template-preview'
import { useAbility } from '@/hooks/use-ability'
import { createTemplate, deleteTemplate, syncTemplates, templatesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

const ROW =
  'grid grid-cols-[16px_minmax(0,1fr)_auto_28px] items-center gap-3 md:grid-cols-[16px_minmax(0,1fr)_140px_96px_28px]'

export function SettingsTemplates() {
  const queryClient = useQueryClient()
  const canManage = useAbility().can('manage', 'Template')
  const { data, isPending } = useQuery(templatesQuery)
  const [creating, setCreating] = useState(false)
  const sync = useMutation({
    mutationFn: syncTemplates,
    onSuccess: ({ synced }) => {
      toast.success(synced === 1 ? '1 template synced from WhatsApp' : `${synced} templates synced from WhatsApp`)
      void queryClient.invalidateQueries({ queryKey: ['templates'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const items = data?.items ?? []

  return (
    <ContentSection
      title="WhatsApp templates"
      desc="Messages WhatsApp approves in advance. They are the only way to reach a customer more than 24 hours after their last message."
      action={
        canManage && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending || !data?.connected}>
              {sync.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
              Sync
            </Button>
            <Button onClick={() => setCreating(true)} disabled={!data?.connected}>
              <Plus data-icon="inline-start" />
              New template
            </Button>
          </div>
        )
      }
    >
      {data && !data.connected && (
        <div className="rounded-xl border border-dashed px-4 py-3.5 text-muted-foreground">
          <p className="font-medium text-foreground">WhatsApp is not connected yet</p>
          <p className="mt-0.5">
            Add <code className="rounded bg-muted px-1 font-mono text-xs">WHATSAPP_ACCESS_TOKEN</code> and{' '}
            <code className="rounded bg-muted px-1 font-mono text-xs">WHATSAPP_BUSINESS_ACCOUNT_ID</code> to the
            server’s .env, restart, then press Sync. Templates you already made in WhatsApp Manager will show up here.
          </p>
        </div>
      )}
      {isPending && <Skeleton className="h-40 w-full" />}
      {data && items.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>No templates yet</EmptyTitle>
            <EmptyDescription>
              Start with order updates, delivery notices or a “still interested?” follow-up. WhatsApp reviews each one,
              usually within minutes.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {items.length > 0 && (
        <div className="overflow-hidden rounded-xl border">
          <div className={cn(ROW, 'h-9 border-b bg-muted/40 px-4 text-xs text-muted-foreground')}>
            <span />
            <span>Template</span>
            <span className="max-md:hidden">Language · type</span>
            <span>Status</span>
            <span />
          </div>
          <ul className="divide-y">
            {items.map((t) => (
              <TemplateRow key={t.id} template={t} canManage={canManage} />
            ))}
          </ul>
        </div>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {creating && <TemplateForm onDone={() => setCreating(false)} />}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function TemplateRow({ template: t, canManage }: { template: MessageTemplate; canManage: boolean }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const status = templateStatus[t.status] ?? { label: t.status.toLowerCase(), tone: 'bg-muted text-muted-foreground' }
  const body = t.components.find((c) => c.type === 'BODY')?.text ?? ''
  const remove = useMutation({
    mutationFn: () => deleteTemplate(t.id),
    onSuccess: () => {
      toast.success(`Deleted ${t.name}`)
      void queryClient.invalidateQueries({ queryKey: ['templates'] })
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <li>
      <div className={cn(ROW, 'px-4 py-3')}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} preview of ${t.name}`}
          onClick={() => setOpen((o) => !o)}
          className="flex text-faint-foreground outline-none focus-visible:text-foreground"
        >
          <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} />
        </button>
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-col text-start">
          <span className="truncate font-mono text-xs font-medium text-foreground">{t.name}</span>
          <span className="truncate text-muted-foreground">{body}</span>
        </button>
        <span className="text-muted-foreground max-md:hidden">
          {t.language} · {t.category.charAt(0) + t.category.slice(1).toLowerCase()}
        </span>
        <span className={cn('justify-self-start rounded-full px-2 py-0.5 text-xs font-medium', status.tone)}>
          {status.label}
        </span>
        {canManage ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${t.name}`} className="size-7">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onClick={() => remove.mutate()}>
                <Trash2 />
                Delete from WhatsApp
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span />
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-2 bg-muted/40 px-4 pt-1 pb-4 ps-11">
          {t.rejectedReason && (
            <p className="text-xs text-destructive">
              Rejected: {t.rejectedReason.toLowerCase().replaceAll('_', ' ')}. Edit the wording and submit a new one.
            </p>
          )}
          <TemplatePreview components={t.components} />
        </div>
      )}
    </li>
  )
}

const LANGUAGES = ['en', 'en_US', 'en_GB', 'hi', 'ne', 'bn', 'ur', 'ar', 'es', 'fr', 'pt_BR', 'id']

type ButtonDraft = { type: 'QUICK_REPLY' | 'URL'; text: string; url: string }

function TemplateForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<'UTILITY' | 'MARKETING'>('UTILITY')
  const [language, setLanguage] = useState('en')
  const [header, setHeader] = useState('')
  const [body, setBody] = useState('')
  const [footer, setFooter] = useState('')
  const [buttons, setButtons] = useState<ButtonDraft[]>([])
  const [headerExamples, setHeaderExamples] = useState<string[]>([])
  const [bodyExamples, setBodyExamples] = useState<string[]>([])
  const headerVars = templateVariables(header)
  const bodyVars = templateVariables(body)
  const examples = {
    header: Array.from({ length: headerVars }, (_, i) => headerExamples[i] ?? ''),
    body: Array.from({ length: bodyVars }, (_, i) => bodyExamples[i] ?? ''),
  }

  const save = useMutation({
    mutationFn: () => {
      const payload: CreateTemplateBody = {
        name,
        language,
        category,
        header: header.trim() || undefined,
        body: body.trim(),
        footer: footer.trim() || undefined,
        buttons: buttons.map((b) => ({
          type: b.type,
          text: b.text.trim(),
          url: b.type === 'URL' ? b.url.trim() : undefined,
        })),
        examples,
      }
      return createTemplate(payload)
    },
    onSuccess: () => {
      toast.success('Sent to WhatsApp for review. Most templates are reviewed within minutes.')
      void queryClient.invalidateQueries({ queryKey: ['templates'] })
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })

  function addVariable() {
    const el = bodyRef.current
    const token = `{{${bodyVars + 1}}}`
    const at = el?.selectionStart ?? body.length
    setBody(body.slice(0, at) + token + body.slice(at))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  const ready =
    name &&
    body.trim() &&
    [...examples.header, ...examples.body].every((v) => v.trim()) &&
    buttons.every((b) => b.text.trim() && (b.type !== 'URL' || b.url.trim()))

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>New WhatsApp template</DialogTitle>
        <DialogDescription>
          WhatsApp reviews it before you can send it. Variables like {'{{1}}'} are filled in each time you send.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="tpl-name">Name</FieldLabel>
            <Input
              id="tpl-name"
              required
              maxLength={512}
              placeholder="order_shipped"
              value={name}
              onChange={(e) =>
                setName(
                  e.target.value
                    .toLowerCase()
                    .replace(/[\s-]+/g, '_')
                    .replace(/[^a-z0-9_]/g, ''),
                )
              }
              className="font-mono text-xs"
            />
            <FieldDescription>Only your team sees it. Lowercase, with underscores.</FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="tpl-category">Type</FieldLabel>
              <Select value={category} onValueChange={(v) => setCategory(v as typeof category)}>
                <SelectTrigger id="tpl-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="UTILITY">Utility · orders, delivery, payments</SelectItem>
                  <SelectItem value="MARKETING">Marketing · offers, new arrivals</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="tpl-language">Language code</FieldLabel>
              <Input
                id="tpl-language"
                required
                list="tpl-languages"
                value={language}
                onChange={(e) => setLanguage(e.target.value.trim())}
                className="font-mono text-xs"
              />
              <datalist id="tpl-languages">
                {LANGUAGES.map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="tpl-header">
              Header <span className="font-normal text-faint-foreground">· optional</span>
            </FieldLabel>
            <Input
              id="tpl-header"
              maxLength={60}
              placeholder="Order {{1}} is on its way"
              value={header}
              onChange={(e) => setHeader(e.target.value)}
            />
          </Field>
          <Field>
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="tpl-body">Message</FieldLabel>
              <Button type="button" size="xs" variant="ghost" onClick={addVariable} className="text-muted-foreground">
                <Plus />
                Variable
              </Button>
            </div>
            <Textarea
              ref={bodyRef}
              id="tpl-body"
              required
              rows={5}
              maxLength={1024}
              placeholder="Hi {{1}}, your order #{{2}} has been sent and should reach you in 1–2 days."
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>
          {(headerVars > 0 || bodyVars > 0) && (
            <Field>
              <FieldLabel>Sample values</FieldLabel>
              <FieldDescription>WhatsApp reviews the template with these. Use realistic examples.</FieldDescription>
              <div className="grid gap-2 sm:grid-cols-2">
                {examples.header.map((v, i) => (
                  <Input
                    // biome-ignore lint/suspicious/noArrayIndexKey: one input per variable position
                    key={`h${i}`}
                    aria-label={`Header {{${i + 1}}} sample`}
                    placeholder={`Header {{${i + 1}}}`}
                    value={v}
                    onChange={(e) => setHeaderExamples(examples.header.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                ))}
                {examples.body.map((v, i) => (
                  <Input
                    // biome-ignore lint/suspicious/noArrayIndexKey: one input per variable position
                    key={`b${i}`}
                    aria-label={`Message {{${i + 1}}} sample`}
                    placeholder={`{{${i + 1}}}, e.g. ${i === 0 ? 'Ram' : '1004'}`}
                    value={v}
                    onChange={(e) => setBodyExamples(examples.body.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                ))}
              </div>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="tpl-footer">
              Footer <span className="font-normal text-faint-foreground">· optional</span>
            </FieldLabel>
            <Input
              id="tpl-footer"
              maxLength={60}
              placeholder="Reply STOP to opt out"
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel>
              Buttons <span className="font-normal text-faint-foreground">· up to 3</span>
            </FieldLabel>
            {buttons.map((b, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: buttons have no id until saved
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select
                  value={b.type}
                  onValueChange={(type) =>
                    setButtons(buttons.map((x, j) => (j === i ? { ...x, type: type as ButtonDraft['type'] } : x)))
                  }
                >
                  <SelectTrigger aria-label="Button type" className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="QUICK_REPLY">Quick reply</SelectItem>
                    <SelectItem value="URL">Link</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  aria-label="Button text"
                  maxLength={25}
                  placeholder={b.type === 'URL' ? 'Track order' : 'Yes, interested'}
                  value={b.text}
                  onChange={(e) => setButtons(buttons.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  className="w-40 flex-1"
                />
                {b.type === 'URL' && (
                  <Input
                    aria-label="Link address"
                    type="url"
                    placeholder="https://"
                    value={b.url}
                    onChange={(e) => setButtons(buttons.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))}
                    className="w-full"
                  />
                )}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remove button"
                  onClick={() => setButtons(buttons.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </div>
            ))}
            {buttons.length < 3 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setButtons([...buttons, { type: 'QUICK_REPLY', text: '', url: '' }])}
              >
                <Plus data-icon="inline-start" />
                Add button
              </Button>
            )}
          </Field>
        </FieldGroup>
        <div className="flex flex-col gap-2 md:sticky md:top-0 md:self-start">
          <span className="text-xs font-medium text-muted-foreground">Preview</span>
          <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
            <TemplatePreview
              params={examples}
              components={[
                ...(header ? [{ type: 'HEADER', format: 'TEXT', text: header }] : []),
                { type: 'BODY', text: body || 'Your message' },
                ...(footer ? [{ type: 'FOOTER', text: footer }] : []),
                ...(buttons.length
                  ? [{ type: 'BUTTONS', buttons: buttons.map((b) => ({ type: b.type, text: b.text || 'Button' })) }]
                  : []),
              ]}
            />
          </div>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Submit for review
        </Button>
      </DialogFooter>
    </form>
  )
}
