import { describe, expect, it } from 'vitest'

import { customerRouter } from '../../customer-router'

/* I link dall'area admin vengono risolti nella PWA (vedi public-app-path):
   se una di queste rotte manca, il link finisce nel catch-all → home e
   l'id evento/stand si perde di nuovo. */
const layoutPaths = [
  'events/:eventId',
  'events/:eventId/stands/:standId',
  'events/:eventId/stands/:standId/ordersqueue',
  'events/:eventId/stands/:standId/review',
  'events/:eventId/contests',
  'events/:eventId/flyer',
  'events/:eventId/slideshow',
  'guide/:role',
]
const standalonePaths = [
  '/flyer',
  '/orders/station/:stationId',
  '/events/:eventId/stands/:standId/tracking',
  '/events/:eventId/adhesion-form',
]

describe('customer-router — rotte usate dai link operatore', () => {
  const top = customerRouter.routes
  const publicChildren = (top.find((r) => r.path === '/')?.children ?? []).map((r) => r.path)
  const standalone = top.filter((r) => r.path !== '/').map((r) => r.path)

  it('ha tutte le rotte pubbliche con layout richiamate dall’area admin', () => {
    for (const path of layoutPaths) {
      expect(publicChildren).toContain(path)
    }
  })

  it('ha le rotte standalone richiamate dall’area admin', () => {
    for (const path of standalonePaths) {
      expect(standalone).toContain(path)
    }
  })

  it('monta la PWA sotto /customers', () => {
    expect(customerRouter.basename).toBe('/customers')
  })
})
