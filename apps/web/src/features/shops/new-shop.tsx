import { AuthShell } from '@/features/auth/auth-shell'
import { CreateShopForm } from './create-shop-form'
import { useSwitchShop } from './use-switch-shop'

/** For someone signed in but in no shop yet: start one, or wait to be added to one. */
export function NewShop() {
  const switchShop = useSwitchShop()
  return (
    <AuthShell>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">Create your shop</h1>
        <p className="text-sm text-muted-foreground">
          You are not in a shop yet. Start your own, or ask a shop owner to add you to their team.
        </p>
      </div>
      <CreateShopForm onCreated={(id) => void switchShop(id)} />
    </AuthShell>
  )
}
