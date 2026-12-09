import { MAX_SKILL_HAND_OVERS, MAX_SKILL_USES } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { StepsEditor } from '@/components/agents/steps-editor'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { knowledgeQuery } from '@/lib/api'

export type SkillExtrasValue = { uses: string[]; handOver: string[]; tone: string }

/**
 * A skill's optional lines, in the owner's words (Manifest's typed skill rows): the knowledge entries it reads, when
 * to hand the chat over while following it, and how to sound.
 */
export function SkillExtras({
  value,
  onChange,
  disabled,
}: {
  value: SkillExtrasValue
  onChange: (next: SkillExtrasValue) => void
  disabled?: boolean
}) {
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const titleOf = (id: string) => knowledge.find((k) => k.id === id)?.title ?? 'Removed entry'
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="pb-2 text-sm font-medium text-foreground">
        Also <span className="font-normal text-muted-foreground">· optional</span>
      </legend>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-foreground">Uses</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {value.uses.map((id) => (
            <span key={id} className="flex items-center gap-1 rounded-md bg-muted py-0.5 ps-2 pe-1 text-xs">
              {titleOf(id)}
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Stop using ${titleOf(id)}`}
                  className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => onChange({ ...value, uses: value.uses.filter((u) => u !== id) })}
                >
                  <X className="size-3" />
                </button>
              )}
            </span>
          ))}
          {!disabled && value.uses.length < MAX_SKILL_USES && (
            <PickKnowledge
              options={knowledge.filter((k) => !value.uses.includes(k.id)).map((k) => ({ id: k.id, title: k.title }))}
              onPick={(id) => onChange({ ...value, uses: [...value.uses, id] })}
            />
          )}
          {!value.uses.length && disabled && <span className="text-xs text-muted-foreground">Nothing</span>}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-foreground">Hand over when</span>
        <StepsEditor
          label="Hand-over reason"
          numbered={false}
          addLabel="Add a reason"
          value={value.handOver}
          onChange={(handOver) => onChange({ ...value, handOver })}
          disabled={disabled}
          max={MAX_SKILL_HAND_OVERS}
          placeholder="They want money back for something that isn’t damaged."
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="skill-tone" className="text-[13px] font-medium text-foreground">
          Tone
        </label>
        <Input
          id="skill-tone"
          value={value.tone}
          onChange={(e) => onChange({ ...value, tone: e.target.value.slice(0, 200) })}
          disabled={disabled}
          placeholder="Sorry first, then the fix. Two short messages."
        />
      </div>
    </fieldset>
  )
}

function PickKnowledge({
  options,
  onPick,
}: {
  options: { id: string; title: string }[]
  onPick: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-xs">
          <Plus data-icon="inline-start" />
          From Knowledge
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder="Search knowledge" />
          <CommandList>
            <CommandEmpty>Nothing in Knowledge yet</CommandEmpty>
            {options.map((o) => (
              <CommandItem
                key={o.id}
                value={o.title}
                onSelect={() => {
                  onPick(o.id)
                  setOpen(false)
                }}
              >
                <span className="truncate">{o.title}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
