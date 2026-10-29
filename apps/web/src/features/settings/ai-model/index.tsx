import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { ViewTabs } from '@/components/data/view-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery } from '@/lib/api'
import { AiUsage } from '../ai-usage'
import { ContentSection } from '../components/content-section'
import { AiConnection } from './connection'

const route = getRouteApi('/_authenticated/settings/ai-model')

/** The AI model, and for owners and admins a Usage tab with what it costs. */
export function SettingsAiModel() {
  const { data } = useQuery(aiSettingsQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const navigate = route.useNavigate()
  const search = route.useSearch()
  const tab = canManage ? (search.tab ?? 'model') : 'model'
  return (
    <ContentSection
      title="Models, keys & usage"
      desc={
        tab === 'usage'
          ? 'What the AI costs this shop, estimated from each model’s price or the price you set. Your AI provider’s bill is the final word.'
          : 'The models the AI uses, with your own keys. You pay each provider directly.'
      }
    >
      {canManage && (
        <ViewTabs
          label="Models, keys & usage"
          className="self-start"
          tabs={[
            { value: 'model', label: 'Models & keys' },
            { value: 'usage', label: 'Usage' },
          ]}
          value={tab}
          onChange={(next) => void navigate({ search: next === 'usage' ? { tab: next } : {}, replace: true })}
        />
      )}
      {tab === 'usage' ? (
        <AiUsage />
      ) : data ? (
        <AiConnection settings={data} canEdit={canManage} />
      ) : (
        <Skeleton className="h-44 rounded-xl" />
      )}
    </ContentSection>
  )
}

export { type Job, ModelList } from './model-list'
