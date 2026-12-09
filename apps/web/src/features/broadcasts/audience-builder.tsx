import {
  type AudienceCondition,
  BROADCAST_GROUPS,
  type BroadcastGroup,
  type CustomerFieldItem,
  type matchAudience,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { customerFieldsQuery, labelsQuery } from '@/lib/api'

export type MatchAudience = z.infer<typeof matchAudience>
type Field = AudienceCondition['field']

/** What each kind of condition starts as when picked. */
const FRESH: Record<Field, AudienceCondition> = {
  group: { field: 'group', is: 'vip' },
  label: { field: 'label', is: '' },
  custom: { field: 'custom', fieldId: '', is: '' },
  city: { field: 'city', is: '' },
  orders: { field: 'orders', atLeast: 2 },
  'ordered-within': { field: 'ordered-within', days: 30 },
  'not-ordered-for': { field: 'not-ordered-for', days: 90 },
}

/** The first words of each condition, as the owner picks it. */
const FIELD_WORDS: Record<Exclude<Field, 'custom'>, string> = {
  group: 'Group is',
  label: 'Has the label',
  city: 'City is',
  orders: 'Ordered at least',
  'ordered-within': 'Ordered in the last',
  'not-ordered-for': 'Hasn’t ordered for',
}

/** One condition as a sentence: "Skin type is oily", "Ordered at least 3 times". */
export function conditionText(c: AudienceCondition, fields: CustomerFieldItem[] = []) {
  switch (c.field) {
    case 'group':
      return `Group is ${BROADCAST_GROUPS[c.is]}`
    case 'label':
      return `Has the label ${c.is}`
    case 'custom':
      return `${fields.find((f) => f.id === c.fieldId)?.name ?? 'A field'} is ${c.is}`
    case 'city':
      return `City is ${c.is}`
    case 'orders':
      return `Ordered at least ${c.atLeast} ${c.atLeast === 1 ? 'time' : 'times'}`
    case 'ordered-within':
      return `Ordered in the last ${c.days} days`
    case 'not-ordered-for':
      return `Hasn’t ordered for ${c.days} days`
  }
}

/** The whole audience as one line: "Group is VIP and City is Pokhara". */
export const matchText = (a: MatchAudience, fields: CustomerFieldItem[] = []) =>
  a.conditions.map((c) => conditionText(c, fields)).join(a.match === 'all' ? ' and ' : ' or ')

/**
 * Who a broadcast reaches, as conditions that read like sentences (Klaviyo's segment builder): one row each, joined
 * by "all" or "any". The count of who matches is shown by the caller.
 */
export function AudienceBuilder({
  value,
  onChange,
}: {
  value: MatchAudience
  onChange: (next: MatchAudience) => void
}) {
  const { data: fields = [] } = useQuery(customerFieldsQuery)
  const set = (i: number, c: AudienceCondition) =>
    onChange({ ...value, conditions: value.conditions.map((x, j) => (j === i ? c : x)) })
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      {value.conditions.length > 1 && (
        <div className="flex items-center gap-2 text-muted-foreground">
          Match
          <Select value={value.match} onValueChange={(m) => onChange({ ...value, match: m as 'all' | 'any' })}>
            <SelectTrigger aria-label="Match" size="sm" className="w-20">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">all</SelectItem>
              <SelectItem value="any">any</SelectItem>
            </SelectContent>
          </Select>
          of these
        </div>
      )}
      <ul className="flex flex-col gap-1.5">
        {value.conditions.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: conditions are edited in place, by position
          <li key={i} className="flex flex-wrap items-center gap-1.5">
            <ConditionRow condition={c} fields={fields} onChange={(next) => set(i, next)} />
            {value.conditions.length > 1 && (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove “${conditionText(c, fields)}”`}
                className="size-7"
                onClick={() => onChange({ ...value, conditions: value.conditions.filter((_, j) => j !== i) })}
              >
                <X />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {value.conditions.length < 10 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => onChange({ ...value, conditions: [...value.conditions, FRESH.group] })}
        >
          <Plus data-icon="inline-start" />
          Add a condition
        </Button>
      )}
    </div>
  )
}

/** One condition: what it's about, then its value, reading left to right like the sentence. */
function ConditionRow({
  condition: c,
  fields,
  onChange,
}: {
  condition: AudienceCondition
  fields: CustomerFieldItem[]
  onChange: (c: AudienceCondition) => void
}) {
  const { data: labels = [] } = useQuery(labelsQuery)
  // The kind picker lists the shop's own fields by name, after the built-in kinds.
  const kind = c.field === 'custom' ? `custom:${c.fieldId}` : c.field
  const pickKind = (v: string) => {
    if (v.startsWith('custom:')) onChange({ field: 'custom', fieldId: v.slice(7), is: '' })
    else onChange(FRESH[v as Field])
  }
  const number = (n: number, set: (n: number) => void, unit: string) => (
    <span className="flex items-center gap-1.5">
      <Input
        type="number"
        min={1}
        aria-label={unit}
        value={n}
        onChange={(e) => set(Math.max(1, Number(e.target.value) || 1))}
        className="h-8 w-20"
      />
      <span className="text-muted-foreground">{unit}</span>
    </span>
  )
  return (
    <>
      <Select value={kind} onValueChange={pickKind}>
        <SelectTrigger aria-label="Condition" size="sm" className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(FIELD_WORDS) as (keyof typeof FIELD_WORDS)[]).map((f) => (
            <SelectItem key={f} value={f}>
              {FIELD_WORDS[f]}
            </SelectItem>
          ))}
          {fields.map((f) => (
            <SelectItem key={f.id} value={`custom:${f.id}`}>
              {f.name} is
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {c.field === 'group' && (
        <Select value={c.is} onValueChange={(v) => onChange({ ...c, is: v as BroadcastGroup })}>
          <SelectTrigger aria-label="Group" size="sm" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.entries(BROADCAST_GROUPS) as [BroadcastGroup, string][]).map(([v, label]) => (
              <SelectItem key={v} value={v}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {c.field === 'label' && (
        <Select value={c.is} onValueChange={(v) => onChange({ ...c, is: v })}>
          <SelectTrigger aria-label="Label" size="sm" className="w-48">
            <SelectValue placeholder="Choose a label" />
          </SelectTrigger>
          <SelectContent>
            {labels.map((l) => (
              <SelectItem key={l.id} value={l.name}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {c.field === 'custom' && (
        <CustomValue condition={c} field={fields.find((f) => f.id === c.fieldId)} onChange={onChange} />
      )}
      {c.field === 'city' && (
        <Input
          aria-label="City"
          value={c.is}
          maxLength={80}
          placeholder="Pokhara"
          onChange={(e) => onChange({ ...c, is: e.target.value })}
          className="h-8 w-48"
        />
      )}
      {c.field === 'orders' && number(c.atLeast, (atLeast) => onChange({ ...c, atLeast }), 'times')}
      {c.field === 'ordered-within' && number(c.days, (days) => onChange({ ...c, days }), 'days')}
      {c.field === 'not-ordered-for' && number(c.days, (days) => onChange({ ...c, days }), 'days')}
    </>
  )
}

/** A customer field's value: one of its choices, or typed when it has none. */
function CustomValue({
  condition: c,
  field,
  onChange,
}: {
  condition: Extract<AudienceCondition, { field: 'custom' }>
  field: CustomerFieldItem | undefined
  onChange: (c: AudienceCondition) => void
}) {
  if (field?.options.length) {
    return (
      <Select value={c.is} onValueChange={(v) => onChange({ ...c, is: v })}>
        <SelectTrigger aria-label={field.name} size="sm" className="w-48">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  return (
    <Input
      aria-label={field?.name ?? 'Value'}
      value={c.is}
      maxLength={200}
      onChange={(e) => onChange({ ...c, is: e.target.value })}
      className="h-8 w-48"
    />
  )
}
