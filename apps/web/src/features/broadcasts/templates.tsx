import {
  type CreateTemplateBody,
  createTemplateBody,
  type MessageTemplate,
  templateVariables,
  whatsAppStep,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronRight, FileText, MoreHorizontal, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ContentSection } from '@/features/settings/components/content-section'
import { templateLabel } from '@/features/templates/names'
import { TemplatePreview, templateStatus } from '@/features/templates/template-preview'
import { useAbility } from '@/hooks/use-ability'
import { createTemplate, deleteTemplate, inboxesQuery, syncTemplates, templatesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const ROW =
  'grid grid-cols-[16px_minmax(0,1fr)_auto_28px] items-center gap-3 md:grid-cols-[16px_minmax(0,1fr)_140px_96px_28px]'

/** Broadcasts›Templates: the WhatsApp templates broadcasts send, made and synced here. */
export function TemplatesTab() {
  const queryClient = useQueryClient()
  const canManage = useAbility().can('manage', 'Template')
  const { data, isPending } = useQuery(templatesQuery)
  // The same rule as Settings › Channels and Broadcasts: a WhatsApp inbox with sample chats isn't connected.
  const { data: inboxes } = useQuery(inboxesQuery)
  const step = inboxes ? whatsAppStep(inboxes) : null
  const ready = step === 'ready'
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
      desc="Messages WhatsApp approves in advance. They are the only way to reach a customer more than 24 hours after their last message."
      action={
        canManage && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending || !ready}>
              {sync.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
              Sync
            </Button>
            <Button onClick={() => setCreating(true)} disabled={!ready}>
              <Plus data-icon="inline-start" />
              New template
            </Button>
          </div>
        )
      }
    >
      {step && step !== 'ready' && (
        <div className="rounded-xl border border-dashed px-4 py-3.5 text-muted-foreground">
          <p className="font-medium text-foreground">
            {step === 'connect' ? 'WhatsApp isn’t connected yet' : 'Add your WhatsApp Business Account ID'}
          </p>
          <p className="mt-0.5">
            {step === 'connect' ? 'Replies and templates can’t be sent until it is. Connect it in ' : 'Add it in '}
            <Link to="/settings/channels" className="text-foreground underline underline-offset-2">
              Settings → Channels
            </Link>
            , then press Sync to bring in templates you made in WhatsApp Manager.
          </p>
        </div>
      )}
      {isPending && <Skeleton className="h-40 w-full" />}
      {data && ready && items.length === 0 && (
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
          <span className="truncate font-medium text-foreground">{templateLabel(t.name)}</span>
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

const serverButton = createTemplateBody.shape.buttons.unwrap().element.shape

// The server's rules. Header and footer may be left empty; each variable needs a sample value.
const templateForm = z
  .object({
    name: createTemplateBody.shape.name,
    category: createTemplateBody.shape.category,
    language: createTemplateBody.shape.language,
    header: createTemplateBody.shape.header.unwrap(),
    body: createTemplateBody.shape.body,
    footer: createTemplateBody.shape.footer.unwrap(),
    buttons: z
      .array(
        z.object({ type: serverButton.type, text: serverButton.text, url: z.string() }).superRefine((b, ctx) => {
          if (b.type !== 'URL') return
          for (const issue of serverButton.url.unwrap().safeParse(b.url.trim()).error?.issues ?? [])
            ctx.addIssue({ code: 'custom', message: issue.message, path: ['url'] })
        }),
      )
      .max(3),
    examples: z.object({ header: z.array(z.string()), body: z.array(z.string()) }),
  })
  .superRefine((v, ctx) => {
    for (const part of ['header', 'body'] as const) {
      for (let i = 0; i < templateVariables(v[part]); i++) {
        if (!v.examples[part][i]?.trim())
          ctx.addIssue({ code: 'custom', message: 'Add a sample value', path: ['examples', part, i] })
      }
    }
  })

const pad = (values: string[], length: number) => Array.from({ length }, (_, i) => values[i] ?? '')

function TemplateForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const save = useMutation({
    mutationFn: createTemplate,
    onSuccess: () => {
      toast.success('Sent to WhatsApp for review. Most templates are reviewed within minutes.')
      void queryClient.invalidateQueries({ queryKey: ['templates'] })
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: {
      name: '',
      category: 'UTILITY' as 'UTILITY' | 'MARKETING',
      language: 'en',
      header: '',
      body: '',
      footer: '',
      buttons: [] as ButtonDraft[],
      examples: { header: [] as string[], body: [] as string[] },
    },
    validators: { onChange: templateForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name,
        language: value.language,
        category: value.category,
        header: value.header.trim() || undefined,
        body: value.body.trim(),
        footer: value.footer.trim() || undefined,
        buttons: value.buttons.map((b) => ({
          type: b.type,
          text: b.text.trim(),
          url: b.type === 'URL' ? b.url.trim() : undefined,
        })),
        examples: {
          header: pad(value.examples.header, templateVariables(value.header)),
          body: pad(value.examples.body, templateVariables(value.body)),
        },
      } satisfies CreateTemplateBody),
  })
  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const headerVars = templateVariables(values.header)
  const bodyVars = templateVariables(values.body)
  const examples = {
    header: pad(values.examples.header, headerVars),
    body: pad(values.examples.body, bodyVars),
  }

  function addVariable() {
    const el = bodyRef.current
    const body = form.getFieldValue('body')
    const token = `{{${bodyVars + 1}}}`
    const at = el?.selectionStart ?? body.length
    form.setFieldValue('body', body.slice(0, at) + token + body.slice(at))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>New WhatsApp template</DialogTitle>
          <DialogDescription>
            WhatsApp reviews it before you can send it. Variables like {'{{1}}'} are filled in each time you send.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_280px]">
          <FieldGroup>
            <form.AppField
              name="name"
              listeners={{
                onChange: ({ value, fieldApi }) => {
                  const name = value
                    .toLowerCase()
                    .replace(/[\s-]+/g, '_')
                    .replace(/[^a-z0-9_]/g, '')
                  if (name !== value) fieldApi.setValue(name)
                },
              }}
            >
              {(field) => (
                <field.TextField
                  label="Name"
                  required
                  maxLength={512}
                  placeholder="order_shipped"
                  className="[&_input]:font-mono [&_input]:text-xs"
                  description="Only your team sees it. Lowercase, with underscores."
                />
              )}
            </form.AppField>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="category">
                {(field) => (
                  <field.SelectField
                    label="Type"
                    options={[
                      { value: 'UTILITY', label: 'Utility · orders, delivery, payments' },
                      { value: 'MARKETING', label: 'Marketing · offers, new arrivals' },
                    ]}
                  />
                )}
              </form.AppField>
              <form.AppField
                name="language"
                listeners={{
                  onChange: ({ value, fieldApi }) => {
                    if (value.trim() !== value) fieldApi.setValue(value.trim())
                  },
                }}
              >
                {(field) => (
                  <field.TextField
                    label="Language code"
                    required
                    list="tpl-languages"
                    className="[&_input]:font-mono [&_input]:text-xs"
                  />
                )}
              </form.AppField>
              <datalist id="tpl-languages">
                {LANGUAGES.map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
            </div>
            <form.AppField name="header">
              {(field) => (
                <field.TextField
                  label={
                    <>
                      Header <span className="font-normal text-faint-foreground">· optional</span>
                    </>
                  }
                  maxLength={60}
                  placeholder="Order {{1}} is on its way"
                />
              )}
            </form.AppField>
            <form.Field name="body">
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <div className="flex items-center justify-between">
                      <FieldLabel htmlFor={field.name}>Message</FieldLabel>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={addVariable}
                        className="text-muted-foreground"
                      >
                        <Plus />
                        Variable
                      </Button>
                    </div>
                    <Textarea
                      ref={bodyRef}
                      id={field.name}
                      name={field.name}
                      required
                      rows={5}
                      maxLength={1024}
                      placeholder="Hi {{1}}, your order #{{2}} has been sent and should reach you in 1–2 days."
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      aria-invalid={invalid}
                    />
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>
            {(headerVars > 0 || bodyVars > 0) && (
              <Field>
                <FieldLabel>Sample values</FieldLabel>
                <FieldDescription>WhatsApp reviews the template with these. Use realistic examples.</FieldDescription>
                <div className="grid gap-2 sm:grid-cols-2">
                  {examples.header.map((_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: template variables are positional ({{1}}, {{2}})
                    <form.Field key={`h${i}`} name={`examples.header[${i}]`}>
                      {(field) => (
                        <Input
                          aria-label={`Header {{${i + 1}}} sample`}
                          placeholder={`Header {{${i + 1}}}`}
                          value={field.state.value ?? ''}
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value)}
                          aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                        />
                      )}
                    </form.Field>
                  ))}
                  {examples.body.map((_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: template variables are positional ({{1}}, {{2}})
                    <form.Field key={`b${i}`} name={`examples.body[${i}]`}>
                      {(field) => (
                        <Input
                          aria-label={`Message {{${i + 1}}} sample`}
                          placeholder={`{{${i + 1}}}, e.g. ${i === 0 ? 'Alex' : '1004'}`}
                          value={field.state.value ?? ''}
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value)}
                          aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                        />
                      )}
                    </form.Field>
                  ))}
                </div>
              </Field>
            )}
            <form.AppField name="footer">
              {(field) => (
                <field.TextField
                  label={
                    <>
                      Footer <span className="font-normal text-faint-foreground">· optional</span>
                    </>
                  }
                  maxLength={60}
                  placeholder="Reply STOP to opt out"
                />
              )}
            </form.AppField>
            <form.Field name="buttons" mode="array">
              {(buttons) => (
                <Field>
                  <FieldLabel>
                    Buttons <span className="font-normal text-faint-foreground">· up to 3</span>
                  </FieldLabel>
                  {buttons.state.value.map((b, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: buttons have no id until saved
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <form.Field name={`buttons[${i}].type`}>
                        {(field) => (
                          <Select
                            value={field.state.value}
                            onValueChange={(type) => field.handleChange(type as ButtonDraft['type'])}
                          >
                            <SelectTrigger aria-label="Button type" className="w-32">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="QUICK_REPLY">Quick reply</SelectItem>
                              <SelectItem value="URL">Link</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </form.Field>
                      <form.Field name={`buttons[${i}].text`}>
                        {(field) => (
                          <Input
                            aria-label="Button text"
                            maxLength={25}
                            placeholder={b.type === 'URL' ? 'Track order' : 'Yes, interested'}
                            value={field.state.value}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value)}
                            aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                            className="w-40 flex-1"
                          />
                        )}
                      </form.Field>
                      {b.type === 'URL' && (
                        <form.Field name={`buttons[${i}].url`}>
                          {(field) => (
                            <Input
                              aria-label="Link address"
                              type="url"
                              placeholder="https://"
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                              aria-invalid={(field.state.meta.isBlurred || submitted) && !field.state.meta.isValid}
                              className="w-full"
                            />
                          )}
                        </form.Field>
                      )}
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Remove button"
                        onClick={() => buttons.removeValue(i)}
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  {buttons.state.value.length < 3 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-fit"
                      onClick={() => buttons.pushValue({ type: 'QUICK_REPLY', text: '', url: '' })}
                    >
                      <Plus data-icon="inline-start" />
                      Add button
                    </Button>
                  )}
                </Field>
              )}
            </form.Field>
          </FieldGroup>
          <div className="flex flex-col gap-2 md:sticky md:top-0 md:self-start">
            <span className="text-xs font-medium text-muted-foreground">Preview</span>
            <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
              <TemplatePreview
                params={examples}
                components={[
                  ...(values.header ? [{ type: 'HEADER', format: 'TEXT', text: values.header }] : []),
                  { type: 'BODY', text: values.body || 'Your message' },
                  ...(values.footer ? [{ type: 'FOOTER', text: values.footer }] : []),
                  ...(values.buttons.length
                    ? [
                        {
                          type: 'BUTTONS',
                          buttons: values.buttons.map((b) => ({ type: b.type, text: b.text || 'Button' })),
                        },
                      ]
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
          <form.SubmitButton>Submit for review</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
