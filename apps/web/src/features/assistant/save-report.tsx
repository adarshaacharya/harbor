import { REPORT_TITLE_MAX } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { UIMessage } from 'ai'
import { Bookmark, Check } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { saveReport } from '@/lib/api'
import { isToolPart, messageText, type ToolPart, toolName } from './chat-parts'

const ok = (p: ToolPart) => p.state === 'output-available' && (p.output as { ok?: unknown } | null)?.ok === true
/** A markdown table in the answer: a header row, then its |---| line. */
const hasTable = (text: string) => /^\s*\|.*\|\s*$\n^\s*\|?\s*:?-{3,}/m.test(text)

/**
 * The tool call that makes an answer worth saving as a report: a file it shared, or a look at shop data shown as
 * a table. The server reads the whole turn from it.
 */
export function savableStep(message: UIMessage): string | null {
  const tools = message.parts.filter(isToolPart).filter(ok)
  const shared = tools.find((p) => toolName(p) === 'shareSandboxFile')
  if (shared) return shared.toolCallId
  if (!hasTable(messageText(message))) return null
  return tools.find((p) => ['queryShopData', 'copyToSandbox'].includes(toolName(p)))?.toolCallId ?? null
}

/** What the owner asked, as the report's first name. */
const titleFrom = (asked: string) => {
  const line = asked.trim().split('\n')[0] ?? ''
  const short = line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line
  return short.charAt(0).toUpperCase() + short.slice(1)
}

/** Save as report, under an answer: names it, then saves that turn's recipe (no AI). */
export function SaveReport({
  chat,
  step,
  asked,
  onLink,
}: {
  chat: string
  step: string
  asked: string
  onLink: (href: string) => void
}) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState(() => titleFrom(asked))
  const save = useMutation({
    mutationFn: () => saveReport({ chat, toolCallId: step, title: title.trim() }),
    onSuccess: () => {
      setOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['saved-reports'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (title.trim()) save.mutate()
  }

  if (save.data)
    return (
      <Button
        variant="ghost"
        size="sm"
        className="h-7 self-start px-2 text-xs text-muted-foreground"
        onClick={() => onLink(`/reports/saved/${save.data.id}`)}
      >
        <Check className="size-3.5" />
        Saved to Reports
      </Button>
    )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 self-start px-2 text-xs text-muted-foreground">
          <Bookmark className="size-3.5" />
          Save as report
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        <form onSubmit={submit} className="flex flex-col gap-2">
          <Input
            aria-label="Report name"
            value={title}
            maxLength={REPORT_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="h-8 text-[13px]"
          />
          <Button type="submit" size="sm" disabled={!title.trim() || save.isPending}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
