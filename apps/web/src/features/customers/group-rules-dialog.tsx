import { DEFAULT_SEGMENT_RULES, type SegmentRules, segmentRulesSchema } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Star } from 'lucide-react'
import { type ReactNode, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { saveSegmentRules, segmentRulesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { STAGE_DOT } from './insights-card'

/** Late thresholds are stored as a share of the usual gap (0.5) and shown as a percentage (50). */
type Draft = Omit<SegmentRules, 'atRiskLate' | 'lapsedLate'> & { atRiskLatePct: number; lapsedLatePct: number }

const toDraft = ({ atRiskLate, lapsedLate, ...rest }: SegmentRules): Draft => ({
  ...rest,
  atRiskLatePct: Math.round(atRiskLate * 100),
  lapsedLatePct: Math.round(lapsedLate * 100),
})
const fromDraft = ({ atRiskLatePct, lapsedLatePct, ...rest }: Draft): SegmentRules => ({
  ...rest,
  atRiskLate: atRiskLatePct / 100,
  lapsedLate: lapsedLatePct / 100,
})

/**
 * Each shop's thresholds for VIP and customer stages, opened from the Customers page. Most shops keep the
 * defaults, so only VIP and at risk show at first.
 */
export function GroupRulesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useQuery({ ...segmentRulesQuery, enabled: open })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Group rules</DialogTitle>
          <DialogDescription>
            How customers are grouped from their orders. The AI and routines treat each group differently.
          </DialogDescription>
        </DialogHeader>
        {data ? <RulesForm saved={data} onDone={() => onOpenChange(false)} /> : <Skeleton className="h-40" />}
      </DialogContent>
    </Dialog>
  )
}

function RulesForm({ saved, onDone }: { saved: SegmentRules; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(() => toDraft(saved))
  const parsed = segmentRulesSchema.safeParse(fromDraft(draft))
  const bad = new Set(parsed.error?.issues.map((i) => String(i.path[0])) ?? [])
  const dirty = JSON.stringify(fromDraft(draft)) !== JSON.stringify(saved)
  const isDefault = JSON.stringify(fromDraft(draft)) === JSON.stringify(DEFAULT_SEGMENT_RULES)

  const save = useMutation({
    mutationFn: saveSegmentRules,
    onSuccess: (next) => {
      queryClient.setQueryData(segmentRulesQuery.queryKey, next)
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      toast.success('Rules saved. Customers have been sorted again.')
      onDone()
    },
    onError: (err) => toast.error(err.message),
  })

  type Row = { key: keyof Draft; rule?: keyof SegmentRules; when: string; unit: string }
  const groups: { title: string; icon: ReactNode; rows: Row[] }[] = [
    {
      title: 'VIP',
      icon: <Star className="size-3.5 fill-warning text-warning" />,
      rows: [
        { key: 'vipTopPercent', when: 'Top spenders', unit: '% of buyers' },
        { key: 'vipMinOrders', when: 'or orders at least', unit: 'orders' },
      ],
    },
    {
      title: 'At risk',
      icon: <Dot className={STAGE_DOT.at_risk} />,
      rows: [
        { key: 'atRiskLatePct', rule: 'atRiskLate', when: 'Late for next order by', unit: '% of usual gap' },
        { key: 'atRiskDays', when: 'Bought once, no return after', unit: 'days' },
      ],
    },
    {
      title: 'Lapsed',
      icon: <Dot className={STAGE_DOT.lapsed} />,
      rows: [
        { key: 'lapsedLatePct', rule: 'lapsedLate', when: 'Late for next order by', unit: '% of usual gap' },
        { key: 'lapsedDays', when: 'or no order for', unit: 'days' },
      ],
    },
    {
      title: 'New',
      icon: <Dot className={STAGE_DOT.new} />,
      rows: [{ key: 'newDays', when: 'First order within', unit: 'days' }],
    },
    {
      title: 'Window shopper',
      icon: <Dot className={STAGE_DOT.window_shopper} />,
      rows: [{ key: 'windowShopperMessages', when: 'No order, messages at least', unit: 'messages' }],
    },
  ]

  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-normal">Group</th>
              <th className="px-3 py-2 text-start font-normal">When</th>
              <th className="px-3 py-2 text-start font-normal">Value</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.title} className="border-t">
              {g.rows.map((r, n) => (
                <tr key={r.key}>
                  {n === 0 && (
                    <th
                      scope="rowgroup"
                      rowSpan={g.rows.length}
                      className="w-36 px-3 py-1.5 text-start align-top font-medium whitespace-nowrap"
                    >
                      <span className="flex h-7 items-center gap-2">
                        {g.icon}
                        {g.title}
                      </span>
                    </th>
                  )}
                  <td className="px-3 py-1.5 text-muted-foreground">{r.when}</td>
                  <td className="px-3 py-1.5">
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <Input
                        type="number"
                        inputMode="numeric"
                        aria-label={`${g.title}: ${r.when}`}
                        aria-invalid={bad.has(r.rule ?? (r.key as keyof SegmentRules))}
                        value={Number.isFinite(draft[r.key]) ? draft[r.key] : ''}
                        onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.valueAsNumber }))}
                        className="h-7 w-16 px-2 text-end tabular-nums"
                      />
                      <span className="text-xs text-muted-foreground">{r.unit}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      {parsed.error && <p className="text-destructive">Some numbers are outside the allowed range.</p>}
      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" disabled={isDefault} onClick={() => setDraft(toDraft(DEFAULT_SEGMENT_RULES))}>
          Use defaults
        </Button>
        <Button
          disabled={!dirty || !parsed.success || save.isPending}
          onClick={() => parsed.data && save.mutate(parsed.data)}
        >
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </DialogFooter>
    </div>
  )
}

const Dot = ({ className }: { className: string }) => <span className={cn('size-2 rounded-full', className)} />
