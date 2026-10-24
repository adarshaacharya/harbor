import { toast } from 'sonner'
import { ApiError } from './api'

export function handleServerError(error: unknown) {
  if (import.meta.env.DEV) console.error(error)
  const message = error instanceof ApiError ? error.message : 'Something went wrong!'
  toast.error(message)
}
