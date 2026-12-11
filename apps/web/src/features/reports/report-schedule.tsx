import {
  type ReportItem,
  type ReportSchedule,
  ROUTINE_EVERY_HOURS,
  type RoutineChannel,
  reportScheduleSchema,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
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
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Chips } from '@/features/routines/routine-form'
import { scheduleSavedReport } from '@/lib/api'
import { fetchAuthConfig } from '@/lib/auth-client'

type Often = 'daily' | 'weekly' | 'hourly'
type Hours = (typeof ROUTINE_EVERY_HOURS)[number]
const DAYS: [string, string][] = [
  ['1', 'Mon'],
  ['2', 'Tue'],
  ['3', 'Wed'],
  ['4', 'Thu'],
  ['5', 'Fri'],
  ['6', 'Sat'],
  ['0', 'Sun'],
]

/** The dialog's fields from a report's schedule, or a weekly Monday-morning one to start. */
function start(schedule: ReportItem['schedule']) {
  const t = schedule?.trigger
  return {
    often: (t && t.type !== 'once' ? t.type : 'weekly') as Often,
    time: t && 'time' in t ? t.time : '08:00',
    days: (t?.type === 'weekly' ? t.days : [1]).map(String),
    hours: (t?.type === 'hourly' ? t.hours : 6) as Hours,
    channels: schedule?.channels ?? (['inbox'] as RoutineChannel[]),
    changed: schedule?.sendWhen === 'changed',
    summarize: schedule?.summarize ?? false,
  }
}

/** Runs a saved report by itself and sends it (the bell, Telegram, email); Stop takes the schedule off. */
export function ReportScheduleDialog({
  report,
  open,
  onOpenChange,
}: {
  report: Pick<ReportItem, 'id' | 'title' | 'schedule'>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { data: canEmail = false } = useQuery({
    queryKey: ['auth-config'],
    queryFn: fetchAuthConfig,
    select: (c) => c.email,
  })
  const [v, setV] = useState(() => start(report.schedule))
  const set = (patch: Partial<typeof v>) => setV((old) => ({ ...old, ...patch }))
  const save = useMutation({
    mutationFn: (schedule: ReportSchedule | null) => scheduleSavedReport(report.id, schedule),
    onSuccess: (_, schedule) => {
      toast.success(schedule ? 'Scheduled' : 'Stopped')
      void queryClient.invalidateQueries({ queryKey: ['saved-reports'] })
      onOpenChange(false)
    },
    onError: (err) => toast.error(err.message),
  })
  const parsed = reportScheduleSchema.safeParse({
    trigger:
      v.often === 'daily'
        ? { type: 'daily', time: v.time }
        : v.often === 'weekly'
          ? { type: 'weekly', time: v.time, days: v.days.map(Number) }
          : { type: 'hourly', hours: v.hours },
    channels: v.channels,
    sendWhen: v.changed ? 'changed' : 'always',
    summarize: v.summarize,
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setV(start(report.schedule))
        onOpenChange(next)
      }}
    >
      <DialogContent className="text-[13px] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send “{report.title}”</DialogTitle>
          <DialogDescription>Runs by itself on fresh data, with no AI.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="report-often">How often</Label>
              <Select value={v.often} onValueChange={(often) => set({ often: often as Often })}>
                <SelectTrigger id="report-often" size="sm" className="w-36 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Every day</SelectItem>
                  <SelectItem value="weekly">Every week</SelectItem>
                  <SelectItem value="hourly">Every few hours</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {v.often === 'hourly' ? (
              <Select value={String(v.hours)} onValueChange={(h) => set({ hours: Number(h) as Hours })}>
                <SelectTrigger aria-label="Hours" size="sm" className="w-32 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROUTINE_EVERY_HOURS.map((h) => (
                    <SelectItem key={h} value={String(h)}>
                      {h === 1 ? 'Every hour' : `Every ${h} hours`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                type="time"
                aria-label="At"
                value={v.time}
                onChange={(e) => set({ time: e.target.value })}
                className="h-8 w-28"
              />
            )}
          </div>
          {v.often === 'weekly' && <Chips options={DAYS} value={v.days} onChange={(days) => set({ days })} />}
          <div className="grid gap-1.5">
            <Label>Send to</Label>
            <Chips<RoutineChannel>
              options={[
                ['inbox', 'The bell'],
                ['telegram', 'Telegram'],
                ...(canEmail ? [['email', 'Email'] as [RoutineChannel, string]] : []),
              ]}
              value={v.channels}
              onChange={(channels) => set({ channels })}
            />
          </div>
          <Label className="flex items-center justify-between gap-3 font-normal">
            Only when its numbers change
            <Switch checked={v.changed} onCheckedChange={(changed) => set({ changed })} />
          </Label>
          <Label className="flex items-center justify-between gap-3 font-normal">
            <span className="flex flex-col gap-0.5">
              Add a note on what changed
              <span className="text-xs text-muted-foreground">Uses AI. Very cheap.</span>
            </span>
            <Switch checked={v.summarize} onCheckedChange={(summarize) => set({ summarize })} />
          </Label>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {report.schedule ? (
            <Button variant="ghost" size="sm" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Stop sending
            </Button>
          ) : (
            <span />
          )}
          <Button
            size="sm"
            disabled={!parsed.success || save.isPending}
            onClick={() => parsed.success && save.mutate(parsed.data)}
          >
            {parsed.success ? 'Save' : (parsed.error.issues[0]?.message ?? 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
