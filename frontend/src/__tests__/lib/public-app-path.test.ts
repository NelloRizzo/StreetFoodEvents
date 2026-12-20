import { describe, expect, it } from 'vitest'

import { publicAppPath } from '../../lib/public-app-path'

describe('publicAppPath', () => {
  it('mantiene i path pubblici della build operatore (niente prefisso /customers)', () => {
    expect(publicAppPath('/events/abc')).toBe('/events/abc')
    expect(publicAppPath('/guide/event-cashier')).toBe('/guide/event-cashier')
    expect(publicAppPath('/flyer')).toBe('/flyer')
  })

  it('normalizza i path senza slash iniziale', () => {
    expect(publicAppPath('events/abc')).toBe('/events/abc')
  })

  it('non riscrive i path già sotto /customers', () => {
    expect(publicAppPath('/customers/events/abc')).toBe('/customers/events/abc')
  })
})
