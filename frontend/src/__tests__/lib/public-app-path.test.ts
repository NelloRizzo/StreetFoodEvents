import { afterEach, describe, expect, it, vi } from 'vitest'

import { publicAppPath } from '../../lib/public-app-path'

describe('publicAppPath', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('in produzione porta i deep link pubblici nella PWA, che ha il fallback SPA', () => {
    vi.stubEnv('PROD', true)
    expect(publicAppPath('/events/abc')).toBe('/customers/events/abc')
    expect(publicAppPath('/guide/event-cashier')).toBe('/customers/guide/event-cashier')
    expect(publicAppPath('/flyer')).toBe('/customers/flyer')
    expect(publicAppPath('events/abc')).toBe('/customers/events/abc')
  })

  it('non raddoppia il prefisso su link già nella PWA', () => {
    vi.stubEnv('PROD', true)
    expect(publicAppPath('/customers')).toBe('/customers')
    expect(publicAppPath('/customers/events/abc')).toBe('/customers/events/abc')
  })

  it('in sviluppo lascia il path storico (fallback SPA di Vite)', () => {
    vi.stubEnv('PROD', false)
    expect(publicAppPath('/events/abc')).toBe('/events/abc')
  })

  it('non prefissa su un deploy con base diversa dalla radice (GitHub Pages)', () => {
    vi.stubEnv('PROD', true)
    vi.stubEnv('BASE_URL', '/streetfoodevents/')
    expect(publicAppPath('/events/abc')).toBe('/events/abc')
  })
})
