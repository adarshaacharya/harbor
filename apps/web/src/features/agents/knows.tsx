import type { AgentsKnows } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Skeleton } from '@/components/ui/skeleton'
import { agentsKnowsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const STATUS: Record<AgentsKnows['topics'][number]['status'], { label: string; className: string }> = {
  covered: { label: 'Answered', className: 'bg-success/12 text-success-foreground' },
  unknown: { label: 'Didn’t know', className: 'bg-warning/12 text-warning-foreground' },
  handed: { label: 'Often handed over', className: 'bg-warning/12 text-warning-foreground' },
}

/**
 * What the AI has to work with (Manifest's knowledge model): what it reads, at a glance, and what customers asked
 * about in the last 30 days, each with a real quote, whether the AI handled it, and its chats.
 */
export function WhatTheAiKnows() {
  const { data } = useQuery(agentsKnowsQuery)
  if (!data) return <Skeleton className="h-40 rounded-[10px]" />
  const n = (v: number) => v.toLocaleString('en')
  const stats: Stat[] = [
    {
      label: 'Products for sale',
      value: n(data.products.forSale),
      hint: data.products.forSale ? `${n(data.products.withDetails)} with details` : 'None for sale yet',
    },
    { label: 'Pages', value: n(data.pages), hint: 'Policies, FAQs, your notes' },
    { label: 'Skills', value: n(data.skills.total), hint: `${n(data.skills.on)} on` },
    {
      label: 'Customer fields',
      value: n(data.fields.total),
      hint: data.fields.private ? `${n(data.fields.private)} private` : 'The AI fills them in',
    },
    { label: 'Remembered', value: n(data.remembered), hint: 'customers' },
  ]
  return (
    <section aria-labelledby="ai-knows" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <h2 id="ai-knows" className="font-semibold text-foreground">
          What the AI knows
        </h2>
        <StatStrip stats={stats} className="mx-0 mt-0 md:mx-0" />
      </div>
      <div className="flex flex-col gap-2.5">
        <h2 className="font-semibold text-foreground">
          What customers ask about <span className="font-normal text-muted-foreground">· last 30 days</span>
        </h2>
        {data.topics.length ? (
          <ul aria-label="What customers ask about" className="divide-y rounded-[10px] border">
            {data.topics.map((t) => (
              <Topic key={t.title} topic={t} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Grouped each night from the day’s chats.</p>
        )}
      </div>
    </section>
  )
}

function Topic({ topic: t }: { topic: AgentsKnows['topics'][number] }) {
  const [open, setOpen] = useState(false)
  const status = STATUS[t.status]
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid w-full grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3rem_auto_1rem] items-center gap-3 px-3.5 py-2.5 text-start hover:bg-muted/40"
      >
        <span className="truncate font-medium text-foreground">{t.title}</span>
        <span className="hidden h-1.5 overflow-hidden rounded-full bg-muted sm:block">
          <span className="block h-full rounded-full bg-ai" style={{ width: `${Math.round(t.share * 100)}%` }} />
        </span>
        <span className="text-end text-xs text-muted-foreground tabular-nums">{Math.round(t.share * 100)}%</span>
        <span className={cn('rounded px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap', status.className)}>
          {status.label}
        </span>
        <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="flex flex-col gap-2 px-3.5 pb-3">
          {t.quote && <p className="border-l-2 pl-2.5 text-[12.5px] text-muted-foreground">“{t.quote}”</p>}
          <div className="flex flex-wrap gap-1.5">
            <span className="text-xs text-muted-foreground">{t.chats} chats:</span>
            {t.conversationIds.map((id, i) => (
              <Link key={id} to="/inbox/$conversationId" params={{ conversationId: id }} className="text-xs underline">
                Chat {i + 1}
              </Link>
            ))}
          </div>
        </div>
      )}
    </li>
  )
}
