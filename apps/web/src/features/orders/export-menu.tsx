import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const day = (d: Date) => d.toISOString().slice(0, 10)

/** The orders on the open tab as a spreadsheet, for the accountant or a courier. */
export function ExportOrders({ status }: { status: string }) {
  const now = new Date()
  const firstThis = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1))
  const firstLast = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))
  const lastOfLast = new Date(firstThis.getTime() - 24 * 60 * 60 * 1000)
  const link = (range?: { from: Date; to: Date }) => {
    const q = new URLSearchParams()
    if (status !== 'all') q.set('status', status)
    if (range) {
      q.set('from', day(range.from))
      q.set('to', day(range.to))
    }
    return `/api/orders/export.csv${q.size ? `?${q}` : ''}`
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Download data-icon="inline-start" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <a href={link({ from: firstThis, to: now })} download>
            This month
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={link({ from: firstLast, to: lastOfLast })} download>
            Last month
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={link()} download>
            All orders
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
