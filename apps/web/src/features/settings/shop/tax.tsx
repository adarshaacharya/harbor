import type { ShopTax } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { saveShopTax, shopTaxQuery } from '@/lib/api'

/** Sales tax (VAT, GST) on orders and invoices: one rate for the shop, inside the prices or added on top. */
export function ShopTaxCard({ canEdit }: { canEdit: boolean }) {
  const { data } = useQuery(shopTaxQuery)
  if (!data) return <Skeleton className="h-24 w-full" />
  return <TaxForm key={JSON.stringify(data.tax)} tax={data.tax} canEdit={canEdit} />
}

function TaxForm({ tax, canEdit }: { tax: ShopTax | null; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [on, setOn] = useState(Boolean(tax))
  const [name, setName] = useState(tax?.name ?? 'VAT')
  const [rate, setRate] = useState(tax ? String(tax.rate) : '')
  const [pricesInclude, setPricesInclude] = useState(tax?.pricesInclude ?? true)
  const [number, setNumber] = useState(tax?.number ?? '')
  const next: ShopTax | null = on
    ? { name: name.trim(), rate: Number(rate), pricesInclude, number: number.trim() }
    : null
  const valid = !next || (next.name && next.rate > 0 && next.rate <= 50)
  const changed = JSON.stringify(next) !== JSON.stringify(tax)
  const save = useMutation({
    mutationFn: () => saveShopTax(next),
    onSuccess: (saved) => {
      queryClient.setQueryData(shopTaxQuery.queryKey, saved)
      toast.success(saved.tax ? `${saved.tax.name} on new orders` : 'No tax on new orders')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <section aria-label="Tax" className="flex flex-col gap-3 rounded-xl border p-4 text-[13px]">
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Tax</span>
        <Switch checked={on} onCheckedChange={setOn} disabled={!canEdit} aria-label="Charge tax" />
      </div>
      {on && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tax-name">Name</Label>
            <Input
              id="tax-name"
              value={name}
              maxLength={20}
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tax-rate">Rate %</Label>
            <Input
              id="tax-rate"
              inputMode="decimal"
              value={rate}
              placeholder="13"
              disabled={!canEdit}
              onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tax-number">Tax number</Label>
            <Input
              id="tax-number"
              value={number}
              maxLength={40}
              placeholder="Optional"
              disabled={!canEdit}
              onChange={(e) => setNumber(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2 sm:col-span-3">
            <Switch id="tax-included" checked={pricesInclude} onCheckedChange={setPricesInclude} disabled={!canEdit} />
            <Label htmlFor="tax-included" className="font-normal">
              Prices already include it
            </Label>
          </div>
        </div>
      )}
      {canEdit && (
        <Button
          size="sm"
          className="self-start"
          aria-label="Save tax"
          disabled={!changed || !valid || save.isPending}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      )}
    </section>
  )
}
