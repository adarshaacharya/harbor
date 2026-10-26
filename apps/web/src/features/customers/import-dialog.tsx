import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { importContacts } from '@/lib/api'
import { cn } from '@/lib/utils'
import { guessColumns, type ImportField, parseCsv } from './csv'

const MAX_ROWS = 5000
const FIELDS: { field: ImportField; label: string }[] = [
  { field: 'name', label: 'Name' },
  { field: 'phone', label: 'Phone' },
  { field: 'email', label: 'Email' },
  { field: 'city', label: 'City' },
  { field: 'labels', label: 'Labels' },
]
const SAMPLE =
  'name,phone,email,city,labels\nSita Sharma,9841234567,sita@example.com,Kathmandu,vip\nRam Thapa,+9779801234567,,Pokhara,"wholesale; vip"\n'

type Parsed = { fileName: string; header: string[]; rows: string[][] }
type Result = Awaited<ReturnType<typeof importContacts>>

export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {open && <ImportFlow onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function ImportFlow({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [columns, setColumns] = useState<Partial<Record<ImportField, number>>>({})
  const [countryCode, setCountryCode] = useState('977')
  const [dragging, setDragging] = useState(false)
  const [result, setResult] = useState<Result | null>(null)

  async function read(file: File | undefined) {
    if (!file) return
    const rows = parseCsv(await file.text())
    const [header, ...body] = rows
    if (!header || body.length === 0) {
      toast.error('That file has no rows under the header')
      return
    }
    if (body.length > MAX_ROWS) toast.error(`Only the first ${MAX_ROWS} rows will be imported`)
    setParsed({ fileName: file.name, header, rows: body.slice(0, MAX_ROWS) })
    setColumns(guessColumns(header))
  }

  const cell = (row: string[], field: ImportField) => {
    const index = columns[field]
    return index === undefined ? '' : (row[index] ?? '').trim()
  }

  const run = useMutation({
    mutationFn: () =>
      importContacts({
        countryCode,
        rows: (parsed?.rows ?? []).map((row) => ({
          name: cell(row, 'name') || undefined,
          phone: cell(row, 'phone') || undefined,
          email: cell(row, 'email') || undefined,
          city: cell(row, 'city') || undefined,
          labels: cell(row, 'labels')
            .split(/[;,|]/)
            .map((l) => l.trim().toLowerCase())
            .filter(Boolean)
            .slice(0, 20),
        })),
      }),
    onSuccess: (r) => {
      setResult(r)
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      void queryClient.invalidateQueries({ queryKey: ['labels'] })
    },
    onError: (err) => toast.error(err.message),
  })

  if (result) {
    return (
      <div className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-success" />
            Import finished
          </DialogTitle>
          <DialogDescription>
            {result.created} added · {result.updated} already known and updated · {result.skipped.length} skipped
          </DialogDescription>
        </DialogHeader>
        {result.skipped.length > 0 && (
          <ul className="max-h-60 overflow-y-auto rounded-lg border text-[13px]">
            {result.skipped.slice(0, 100).map((s) => (
              <li key={s.row} className="flex gap-3 border-b px-3 py-2 last:border-b-0">
                <span className="w-14 shrink-0 text-muted-foreground tabular-nums">Row {s.row + 1}</span>
                <span>{s.reason}</span>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button onClick={onDone}>Done</Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>Import customers</DialogTitle>
        <DialogDescription>
          A CSV with a header row. Customers already here (same number or email) are updated, not duplicated.
        </DialogDescription>
      </DialogHeader>

      {!parsed ? (
        <>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              void read(e.dataTransfer.files[0])
            }}
            className={cn(
              'flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center transition-colors hover:bg-accent',
              dragging && 'border-ring bg-accent',
            )}
          >
            <FileUp className="size-6 text-muted-foreground" />
            <span className="font-medium">Choose a CSV file or drop it here</span>
            <span className="text-xs text-muted-foreground">
              Name, phone, email, city and labels columns are found by their header.
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) => void read(e.target.files?.[0])}
          />
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`}
            download="customers-sample.csv"
            className="self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            Download a sample file
          </a>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span>
              <span className="font-medium">{parsed.fileName}</span>{' '}
              <span className="text-muted-foreground">· {parsed.rows.length} rows</span>
            </span>
            <Button size="sm" variant="ghost" onClick={() => setParsed(null)}>
              Choose another file
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {FIELDS.map(({ field, label }) => (
              <div key={field} className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                <label htmlFor={`import-${field}`}>{label}</label>
                <Select
                  value={columns[field] === undefined ? 'none' : String(columns[field])}
                  onValueChange={(v) => setColumns({ ...columns, [field]: v === 'none' ? undefined : Number(v) })}
                >
                  <SelectTrigger
                    id={`import-${field}`}
                    size="sm"
                    className="w-full text-[13px] font-normal text-foreground"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not in this file</SelectItem>
                    {parsed.header.map((h, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: columns are identified by position
                      <SelectItem key={i} value={String(i)}>
                        {h.trim() || `Column ${i + 1}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
            <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <label htmlFor="import-country">Country code for local numbers</label>
              <span className="relative flex">
                <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-[13px] text-muted-foreground">
                  +
                </span>
                <Input
                  id="import-country"
                  value={countryCode}
                  inputMode="numeric"
                  onChange={(e) => setCountryCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="h-8 ps-6 text-[13px] font-normal"
                />
              </span>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-[13px]">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  {FIELDS.map((f) => (
                    <th key={f.field} className="px-3 py-2 text-start font-medium">
                      {f.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {parsed.rows.slice(0, 5).map((row, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: preview rows have no id
                  <tr key={i} className="border-t">
                    {FIELDS.map((f) => (
                      <td key={f.field} className="max-w-40 truncate px-3 py-2">
                        {cell(row, f.field) || <span className="text-faint-foreground">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {columns.phone === undefined && columns.email === undefined && (
            <p className="text-xs text-destructive">Pick the column with phone numbers or emails.</p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button
              onClick={() => run.mutate()}
              disabled={run.isPending || !countryCode || (columns.phone === undefined && columns.email === undefined)}
            >
              {run.isPending && <Spinner data-icon="inline-start" />}
              Import {parsed.rows.length} {parsed.rows.length === 1 ? 'customer' : 'customers'}
            </Button>
          </DialogFooter>
        </>
      )}
    </div>
  )
}
