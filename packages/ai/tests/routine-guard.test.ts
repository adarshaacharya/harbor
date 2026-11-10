/**
 * A connected service's money tools never run on Auto: saved as Auto they count as Ask, and other tools keep their
 * mode. (Finding which tools move money, and what a routine asks for, is the routine-guard eval.)
 */
import { expect, it } from 'vitest'
import { modeOf } from '../src/connectors.ts'

it('treats a money tool saved on Auto as Ask, and leaves other tools on Auto', () => {
  const row = { modes: { create_refund: 'auto', add_order_tag: 'auto' } as const, moneyTools: ['create_refund'] }
  expect(modeOf(row, 'create_refund')).toBe('ask')
  expect(modeOf(row, 'add_order_tag')).toBe('auto')
})
