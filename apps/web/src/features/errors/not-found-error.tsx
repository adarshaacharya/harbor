import { useNavigate, useRouter } from '@tanstack/react-router'
import { Compass } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** A page that isn't there: the same quiet card as the error screen, with the two ways back. */
export function NotFoundError() {
  const navigate = useNavigate()
  const { history } = useRouter()
  return (
    <div className="flex min-h-svh w-full flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <span className="mb-5 flex size-12 items-center justify-center rounded-xl border bg-background text-muted-foreground shadow-xs">
          <Compass className="size-5" />
        </span>
        <h1 className="text-[15px] font-semibold text-foreground">Page not found</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">The link may be old, or the page was moved.</p>
        <div className="mt-5 flex gap-2">
          <Button size="sm" variant="outline" onClick={() => history.go(-1)}>
            Go back
          </Button>
          <Button size="sm" onClick={() => navigate({ to: '/' })}>
            Go home
          </Button>
        </div>
      </div>
    </div>
  )
}
