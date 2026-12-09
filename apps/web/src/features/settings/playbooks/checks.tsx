import { SKILL_CHECK_ACTIONS, type SkillCheck, type SkillCheckAction } from '@harbor/shared'
import { useMutation } from '@tanstack/react-query'
import { Check, Lightbulb, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { suggestSkillChecks } from '@/lib/api'
import { cn } from '@/lib/utils'

/** A line while editing: suggested ones wait for the owner's tick and are dropped on save if not kept. */
export type DraftLine = { text: string; suggested?: boolean }
export type DraftCheck = { action: SkillCheckAction; needs: DraftLine[] }

export const toDraft = (checks: SkillCheck[]): DraftCheck[] =>
  checks.map((c) => ({ action: c.action, needs: c.needs.map((text) => ({ text })) }))

/** What gets saved: kept, non-empty lines, and only actions that still have one. */
export const fromDraft = (draft: DraftCheck[]): SkillCheck[] =>
  draft
    .map((c) => ({
      action: c.action,
      needs: c.needs
        .filter((l) => !l.suggested)
        .map((l) => l.text.trim())
        .filter((t) => t.length >= 3),
    }))
    .filter((c) => c.needs.length > 0)

/** "Before the AI can… place order: customer confirmed the address". Optional; most skills have none. */
export function SkillChecks({
  value,
  onChange,
  skill,
}: {
  value: DraftCheck[]
  onChange: (next: DraftCheck[]) => void
  /** The skill's words so far, for Suggest. */
  skill: { name: string; trigger: string; instructions: string }
}) {
  const unused = (Object.keys(SKILL_CHECK_ACTIONS) as SkillCheckAction[]).filter(
    (a) => !value.some((c) => c.action === a),
  )
  const update = (action: SkillCheckAction, needs: DraftLine[]) =>
    onChange(value.map((c) => (c.action === action ? { ...c, needs } : c)))
  const suggest = useMutation({
    mutationFn: () => suggestSkillChecks(skill),
    onSuccess: ({ checks }) => {
      if (!checks.length) return void toast.info('Nothing in this skill needs to happen first')
      // Suggestions join what's there, faded until kept; an action already listed gets the new lines added.
      const next = [...value]
      for (const c of checks) {
        const lines = c.needs.map((text) => ({ text, suggested: true }))
        const at = next.findIndex((x) => x.action === c.action)
        if (at === -1) next.push({ action: c.action, needs: lines })
        else {
          const have = new Set(next[at]?.needs.map((l) => l.text.trim().toLowerCase()))
          next[at] = {
            action: c.action,
            needs: [...(next[at]?.needs ?? []), ...lines.filter((l) => !have.has(l.text.toLowerCase()))],
          }
        }
      }
      onChange(next)
    },
    onError: (err) => toast.error(err.message),
  })
  const canSuggest = skill.instructions.trim().length >= 3

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-0.5 text-sm font-medium text-foreground">Before the AI can…</legend>
      <p className="-mt-1 text-xs text-muted-foreground">Optional. It waits until the chat shows these.</p>
      {value.map((c) => (
        <div key={c.action} className="flex flex-col gap-1.5 rounded-lg border px-3 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-foreground">{SKILL_CHECK_ACTIONS[c.action]}</span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-6 text-muted-foreground"
              aria-label={`Remove ${SKILL_CHECK_ACTIONS[c.action]}`}
              onClick={() => onChange(value.filter((x) => x.action !== c.action))}
            >
              <X />
            </Button>
          </div>
          {c.needs.map((line, i) => (
            // Lines have no ids; the index is stable while editing one skill.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <div key={i} className="flex items-center gap-1.5">
              <Input
                value={line.text}
                maxLength={200}
                placeholder="Customer confirmed the delivery address"
                aria-label={`What must happen before: ${SKILL_CHECK_ACTIONS[c.action]}`}
                onChange={(e) =>
                  update(
                    c.action,
                    c.needs.map((l, j) => (j === i ? { ...l, text: e.target.value } : l)),
                  )
                }
                className={cn('h-8 text-[13px]', line.suggested && 'border-dashed text-muted-foreground')}
              />
              {line.suggested && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="size-7 shrink-0"
                  aria-label="Keep"
                  onClick={() =>
                    update(
                      c.action,
                      c.needs.map((l, j) => (j === i ? { text: l.text } : l)),
                    )
                  }
                >
                  <Check />
                </Button>
              )}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="size-7 shrink-0 text-muted-foreground"
                aria-label={line.suggested ? 'Drop' : 'Remove line'}
                onClick={() =>
                  update(
                    c.action,
                    c.needs.filter((_, j) => j !== i),
                  )
                }
              >
                <X />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={c.needs.length >= 6}
            className="h-7 self-start px-1.5 text-xs text-muted-foreground"
            onClick={() => update(c.action, [...c.needs, { text: '' }])}
          >
            <Plus data-icon="inline-start" />
            Add
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={unused.length === 0}>
              <Plus data-icon="inline-start" />
              Add action
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {unused.map((a) => (
              <DropdownMenuItem key={a} onClick={() => onChange([...value, { action: a, needs: [{ text: '' }] }])}>
                {SKILL_CHECK_ACTIONS[a]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!canSuggest || suggest.isPending}
          onClick={() => suggest.mutate()}
        >
          {suggest.isPending ? <Spinner data-icon="inline-start" /> : <Lightbulb data-icon="inline-start" />}
          {suggest.isPending ? 'Reading…' : 'Suggest from “Do”'}
        </Button>
      </div>
    </fieldset>
  )
}
