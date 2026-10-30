import { createFileRoute } from '@tanstack/react-router'
import { SheetPage } from '@/features/settings/connectors/sheet-page'

export const Route = createFileRoute('/_authenticated/settings/connectors/sheet')({
  component: SheetPage,
})
