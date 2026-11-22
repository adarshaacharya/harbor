import { createFileRoute } from '@tanstack/react-router'
import { Suppliers } from '@/features/products/suppliers'

export const Route = createFileRoute('/_authenticated/products/suppliers')({
  component: Suppliers,
})
