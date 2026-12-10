import { type MessageTemplate, sendTemplateBody, templateVariables } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowLeft, FileText, Search } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { invalidateConversations, sendTemplate, templatesQuery } from '@/lib/api'
import { blankLabel, templateLabel } from './names'
import { TemplatePreview } from './template-preview'

/** Choose an approved WhatsApp template, fill in its variables and send it. */
export function TemplatePicker({
  conversationId,
  contactName,
  open,
  onOpenChange,
}: {
  conversationId: string
  contactName: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [chosen, setChosen] = useState<MessageTemplate | null>(null)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) setChosen(null)
      }}
    >
      <DialogContent className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-xl">
        {chosen ? (
          <FillTemplate
            key={chosen.id}
            template={chosen}
            conversationId={conversationId}
            contactName={contactName}
            onBack={() => setChosen(null)}
            onSent={() => {
              onOpenChange(false)
              setChosen(null)
            }}
          />
        ) : (
          <ChooseTemplate onChoose={setChosen} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChooseTemplate({ onChoose, onClose }: { onChoose: (t: MessageTemplate) => void; onClose: () => void }) {
  const { data } = useQuery(templatesQuery)
  const [q, setQ] = useState('')
  const approved = (data?.items ?? []).filter((t) => t.status === 'APPROVED')
  const shown = approved.filter((t) => {
    const body = t.components.find((c) => c.type === 'BODY')?.text ?? ''
    return `${t.name} ${body}`.toLowerCase().includes(q.toLowerCase())
  })

  return (
    <>
      <DialogHeader className="border-b p-5 pb-4">
        <DialogTitle>Send a template</DialogTitle>
        <DialogDescription>Only templates WhatsApp has approved can be sent.</DialogDescription>
      </DialogHeader>
      {approved.length > 0 && (
        <div className="relative border-b px-5 py-3">
          <Search className="pointer-events-none absolute start-8 top-1/2 size-3.5 -translate-y-1/2 text-faint-foreground" />
          <Input
            autoFocus
            aria-label="Search templates"
            placeholder="Search templates"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="ps-8"
          />
        </div>
      )}
      {data && approved.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-8 py-10 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <FileText className="size-4.5" />
          </span>
          <p className="font-medium">No approved templates yet</p>
          <p className="text-muted-foreground">Create one and WhatsApp will review it, usually within minutes.</p>
          <Button asChild variant="outline" size="sm" className="mt-2">
            <Link to="/broadcasts" search={{ tab: 'templates' }} onClick={onClose}>
              Go to templates
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="max-h-[60vh] divide-y overflow-y-auto">
          {shown.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onChoose(t)}
                className="flex w-full flex-col gap-0.5 px-5 py-3 text-start transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="text-[13px] font-medium">
                  {templateLabel(t.name)} <span className="font-normal text-faint-foreground">· {t.language}</span>
                </span>
                <span className="line-clamp-2 text-[13px] text-muted-foreground">
                  {t.components.find((c) => c.type === 'BODY')?.text}
                </span>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="px-5 py-6 text-center text-muted-foreground">No match</li>}
        </ul>
      )}
    </>
  )
}

// The server's rules for the values.
const fillForm = z.object({
  header: sendTemplateBody.shape.header.unwrap(),
  body: sendTemplateBody.shape.body.unwrap(),
})

function FillTemplate({
  template,
  conversationId,
  contactName,
  onBack,
  onSent,
}: {
  template: MessageTemplate
  conversationId: string
  contactName: string | null
  onBack: () => void
  onSent: () => void
}) {
  const queryClient = useQueryClient()
  const part = (type: string) => template.components.find((c) => c.type === type)
  const headerVars = part('HEADER')?.format === 'TEXT' ? templateVariables(part('HEADER')?.text) : 0
  const bodyVars = templateVariables(part('BODY')?.text)
  const firstName = contactName?.trim().split(/\s+/)[0] ?? ''

  const send = useMutation({
    mutationFn: (params: z.infer<typeof fillForm>) =>
      sendTemplate(conversationId, { templateId: template.id, ...params }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
      invalidateConversations(queryClient)
      onSent()
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: {
      header: Array<string>(headerVars).fill(''),
      // {{1}} is nearly always the customer's name.
      body: Array.from({ length: bodyVars }, (_, i) => (i === 0 ? firstName : '')),
    },
    validators: { onChange: fillForm },
    onSubmit: ({ value }) => send.mutateAsync(value),
  })
  const params = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  const input = (name: `header[${number}]` | `body[${number}]`, label: string, id: string) => (
    <form.Field key={id} name={name}>
      {(field) => {
        const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
        return (
          <label htmlFor={id} className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            {label}
            <Input
              id={id}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
              aria-invalid={invalid}
              className="text-sm font-normal"
            />
            {invalid && <FieldError errors={field.state.meta.errors} />}
          </label>
        )
      }}
    </form.Field>
  )

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate>
        <DialogHeader className="flex-row items-center gap-2 border-b p-5 pb-4">
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Back to templates" onClick={onBack}>
            <ArrowLeft className="rtl:rotate-180" />
          </Button>
          <div className="flex flex-col gap-0.5">
            <DialogTitle className="text-sm">{templateLabel(template.name)}</DialogTitle>
            <DialogDescription>
              {headerVars + bodyVars > 0 ? 'Fill in the blanks, then send.' : 'Nothing to fill in. Check it and send.'}
            </DialogDescription>
          </div>
        </DialogHeader>
        <div className="grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-3">
            {params.header.map((_, i) => input(`header[${i}]`, blankLabel('header', i), `tpl-h-${i}`))}
            {params.body.map((_, i) => input(`body[${i}]`, blankLabel('body', i), `tpl-b-${i}`))}
          </div>
          <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
            <TemplatePreview components={template.components} params={params} />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t px-5 py-3">
          <Button type="button" variant="ghost" onClick={onBack}>
            Back
          </Button>
          <form.SubmitButton>Send template</form.SubmitButton>
        </div>
      </form>
    </form.AppForm>
  )
}
