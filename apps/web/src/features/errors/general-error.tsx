import { useRouter } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type GeneralErrorProps = React.HTMLAttributes<HTMLDivElement> & {
  minimal?: boolean
}

export function GeneralError({ className, minimal = false }: GeneralErrorProps) {
  const { history } = useRouter()
  return (
    <div className={cn('h-svh w-full', className)}>
      <div className="m-auto flex h-full w-full flex-col items-center justify-center gap-2">
        <h1 className="text-[15px] font-semibold text-foreground">Something went wrong</h1>
        <p className="text-center text-[13px] text-muted-foreground">Check your connection, then try again.</p>
        {!minimal && (
          <div className="mt-4 flex gap-2">
            <Button size="sm" variant="outline" onClick={() => history.go(-1)}>
              Go back
            </Button>
            <Button size="sm" onClick={() => window.location.reload()}>
              Try again
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
