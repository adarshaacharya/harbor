import { PAYMENT_METHOD_KINDS } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { paymentSettingsQuery, workspaceQuery } from '@/lib/api'
import { ContentSection } from '../components/content-section'
import { KindSection } from './methods'
import { PaymentPreview } from './preview'
import { OnlineSection } from './providers'

/**
 * Every way customers can pay, one section each: cash, QR code, bank, wallet (paid to the shop; the shop
 * confirms) and online payment apps (marked paid by themselves). Turn on any number; the AI offers them all.
 */
export function SettingsPayments() {
  const { data } = useQuery(paymentSettingsQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const canEdit = useAbility().can('update', 'Workspace')

  return (
    <ContentSection title="Payments" desc="Turn on every way you take money. The AI offers them all with the total.">
      {!data && <Skeleton className="h-96" />}
      {data && (
        <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-12">
          <div className="flex min-w-0 flex-col gap-2.5">
            {PAYMENT_METHOD_KINDS.map((kind) => (
              <KindSection
                key={kind}
                kind={kind}
                methods={data.methods.filter((m) => m.kind === kind)}
                canEdit={canEdit}
              />
            ))}
            <OnlineSection
              providers={data.providers}
              country={data.country}
              canEdit={canEdit}
              publicUrl={data.publicUrl}
            />
          </div>
          <aside className="xl:sticky xl:top-6">
            <PaymentPreview settings={data} currency={workspace?.currency ?? 'USD'} />
          </aside>
        </div>
      )}
    </ContentSection>
  )
}
