import type { AiPermissions, Guardrails } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { aiSettingsQuery, permissionsQuery, savePermissions } from '@/lib/api'
import { SettingsBox } from '../components/content-section'

const CHECKS: { key: 'prices' | 'promises' | 'tricks'; title: string; desc: string; needsDecisions?: boolean }[] = [
  { key: 'prices', title: 'Check prices', desc: 'Every price in a reply must match your catalogue.' },
  {
    key: 'promises',
    title: 'Check promises',
    desc: 'Stops replies that promise discounts, delivery or refunds you don’t offer.',
    needsDecisions: true,
  },
  {
    key: 'tricks',
    title: 'Spot tricks',
    desc: 'Chats where a customer tries to trick the AI go to your team.',
    needsDecisions: true,
  },
]

/**
 * Checks on what the AI writes before a customer sees it. A failed check makes the AI fix its reply once; if it
 * still fails, the chat goes to the team. The limits are the owner's; nothing is fixed in the app.
 */
export function GuardrailsPanel({ permissions, canEdit }: { permissions: AiPermissions; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const { data: ai } = useQuery(aiSettingsQuery)
  const g = permissions.guardrails
  const [discount, setDiscount] = useState(String(g.discountMaxPercent || ''))
  const [minOrder, setMinOrder] = useState(String(g.discountMinOrder || ''))
  const [margin, setMargin] = useState(String(g.minMarginPercent || ''))
  const [never, setNever] = useState(g.neverPromise.join('\n'))
  const save = useMutation({
    mutationFn: (next: Guardrails) => savePermissions({ ...permissions, guardrails: next }),
    onSuccess: (saved) => {
      queryClient.setQueryData(permissionsQuery.queryKey, saved)
      toast.success('Guardrails saved')
    },
    onError: (err) => toast.error(err.message),
  })
  const limitsDirty =
    Number(discount || 0) !== g.discountMaxPercent ||
    Number(minOrder || 0) !== g.discountMinOrder ||
    Number(margin || 0) !== g.minMarginPercent ||
    never !== g.neverPromise.join('\n')

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">Guardrails</h3>
        <p className="text-muted-foreground">
          Checked before a customer sees a reply. A reply that fails is fixed once, or the chat goes to your team.
        </p>
      </div>
      <SettingsBox className="divide-y">
        {CHECKS.map((c) => {
          const off = c.needsDecisions && !ai?.checksKeyHint
          return (
            <div key={c.key} className="flex items-center gap-4 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Label htmlFor={`guard-${c.key}`} className="font-medium text-foreground">
                  {c.title}
                </Label>
                <span className="text-xs text-muted-foreground">
                  {off ? 'Needs Decisions, in Settings → Models, keys & usage.' : c.desc}
                </span>
              </div>
              <Switch
                id={`guard-${c.key}`}
                checked={g[c.key] && !off}
                disabled={!canEdit || off || save.isPending}
                onCheckedChange={(on) => save.mutate({ ...g, [c.key]: on })}
              />
            </div>
          )
        })}
        <form
          className="flex flex-col gap-3 px-4 py-3.5"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate({
              ...g,
              discountMaxPercent: Math.min(90, Math.max(0, Number(discount) || 0)),
              discountMinOrder: Math.max(0, Number(minOrder) || 0),
              minMarginPercent: Math.min(500, Math.max(0, Number(margin) || 0)),
              neverPromise: never
                .split('\n')
                .map((s) => s.trim())
                .filter((s) => s.length >= 2)
                .slice(0, 20),
            })
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="guard-discount">Largest discount (%)</Label>
              <Input
                id="guard-discount"
                inputMode="numeric"
                placeholder="0 = none"
                className="w-28"
                disabled={!canEdit}
                value={discount}
                onChange={(e) => setDiscount(e.target.value.replace(/[^0-9.]/g, ''))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="guard-min">On orders from</Label>
              <Input
                id="guard-min"
                inputMode="numeric"
                placeholder="Any amount"
                className="w-36"
                disabled={!canEdit || !Number(discount)}
                value={minOrder}
                onChange={(e) => setMinOrder(e.target.value.replace(/[^0-9]/g, ''))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="guard-margin">Never below cost + (%)</Label>
              <Input
                id="guard-margin"
                inputMode="numeric"
                placeholder="0"
                className="w-28"
                disabled={!canEdit || !Number(discount)}
                value={margin}
                onChange={(e) => setMargin(e.target.value.replace(/[^0-9.]/g, ''))}
              />
            </div>
          </div>
          <p className="-mt-1 text-xs text-muted-foreground">
            The AI bargains down to this a little at a time, and never below cost for items with a cost price.
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="guard-never">Never say or promise</Label>
            <Textarea
              id="guard-never"
              rows={3}
              placeholder={'One per line, e.g.\nFree delivery\nNever share the owner’s personal number'}
              disabled={!canEdit}
              value={never}
              onChange={(e) => setNever(e.target.value)}
            />
          </div>
          {canEdit && (
            <Button type="submit" size="sm" className="self-start" disabled={!limitsDirty || save.isPending}>
              Save limits
            </Button>
          )}
        </form>
      </SettingsBox>
    </section>
  )
}
