import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { UserX } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { optOutsQuery } from '@/lib/api'

/**
 * Who stopped or restarted broadcasts, and how (Delyt's audited opt-out register): a customer replying STOP or
 * START, or a teammate changing it on their profile, with who and when. Nothing here can be edited.
 */
export function OptOutsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <UserX data-icon="inline-start" />
        Opt-outs
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b px-4 py-3.5">
            <SheetTitle>Opt-outs</SheetTitle>
            <SheetDescription>Who stopped or restarted broadcasts, and how.</SheetDescription>
          </SheetHeader>
          {open && <Entries />}
        </SheetContent>
      </Sheet>
    </>
  )
}

function Entries() {
  const { data: entries = [], isPending } = useQuery(optOutsQuery)
  if (isPending) return null
  if (!entries.length) {
    return (
      <Empty className="m-4 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <UserX />
          </EmptyMedia>
          <EmptyTitle>Nobody has opted out</EmptyTitle>
          <EmptyDescription>Customers who reply STOP show here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <ul className="flex flex-col divide-y overflow-y-auto text-[13px]">
      {entries.map((e) => (
        <li key={e.id} className="flex flex-col gap-0.5 px-4 py-2.5">
          <span className="flex items-baseline gap-2">
            <Link
              to="/customers"
              search={{ segment: 'all', customer: e.contact.id }}
              className="font-medium hover:underline"
            >
              {e.contact.name}
            </Link>
            <span className={e.optedOut ? 'text-destructive' : 'text-success'}>
              {e.optedOut ? 'stopped broadcasts' : 'back in'}
            </span>
          </span>
          <span className="text-xs text-muted-foreground">
            {e.how}
            {e.teammate && ` · ${e.teammate}`} · {formatDistanceToNowStrict(new Date(e.at), { addSuffix: true })}
          </span>
        </li>
      ))}
    </ul>
  )
}
