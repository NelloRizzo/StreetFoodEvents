import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiRequest = vi.fn()

vi.mock('../../lib/api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}))

import { EventComparePage } from '../../pages/EventComparePage'

function makeCompareEvent(eventId: string, eventName: string, orders: number, revenue: number) {
  return {
    eventId,
    eventName,
    currencyName: 'Euro',
    exchangeRate: 1,
    feeBands: [],
    window: { from: '2026-08-11T00:00:00.000Z', to: '2026-08-13T23:59:59.999Z' },
    totals: {
      orders,
      quantity: orders,
      revenue,
      orderRevenue: revenue,
      creditRevenue: 0,
      posRevenue: 0,
      cashRevenue: revenue,
      avgOrderValue: orders > 0 ? revenue / orders : 0,
      distinctCustomers: 0,
      giftOrders: 0,
      cancelledOrders: 0,
      prepOrders: 0,
      avgPrepSeconds: null,
      settlements: {
        earnedCredits: 0,
        settledCredits: 0,
        payoutEuro: 0,
        feeEuro: 0,
        grossEuro: 0,
        remainingEarnedCredits: 0,
        standsNeverSettled: 0,
        settlementCount: 0,
      },
    },
  }
}

const evtA = makeCompareEvent('eA', 'Evento Passato A', 12, 240)
const evtB = makeCompareEvent('eB', 'Evento Passato B', 0, 0)

beforeEach(() => {
  vi.clearAllMocks()
  apiRequest.mockImplementation(async (path: string) => {
    if (path === '/events') {
      return {
        items: [
          { id: 'eA', name: 'Evento Passato A', startDate: '2026-08-11T00:00:00.000Z' },
          { id: 'eB', name: 'Evento Passato B', startDate: '2026-08-11T00:00:00.000Z' },
        ],
      }
    }
    if (path.startsWith('/events/compare')) return { events: [evtA, evtB] }
    if (path.includes('/visitors')) {
      return { totals: { productEstimated: 0, tokenBasedEstimated: null, settlementBasedEstimated: null } }
    }
    throw new Error(`unexpected ${path}`)
  })
})

afterEach(() => {
  cleanup()
})

describe('EventComparePage — eventi senza dati registrati', () => {
  it('segnala esplicitamente l\'evento a 0 ordini e mostra comunque i dati dell\'altro', async () => {
    render(<EventComparePage />)

    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/events'))
    fireEvent.change(screen.getByLabelText('Evento A'), { target: { value: 'eA' } })
    fireEvent.change(screen.getByLabelText('Evento B'), { target: { value: 'eB' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confronta' }))

    const notice = await screen.findByRole('status')
    expect(notice.textContent).toContain('Evento Passato B')
    expect(notice.textContent).not.toContain('Evento Passato A')
    expect(notice.textContent).toContain('nessun ordine né liquidazione risulta registrato')

    /* La riga Fatturato mostra 240 € per A e 0,00 € per B: il confronto non
       azzera l'evento con dati anche se l'altro e' vuoto. */
    const revenueRow = screen.getByText('Fatturato', { selector: 'tbody td' }).closest('tr')!
    const cells = revenueRow.querySelectorAll('td')
    expect(cells[1].textContent).toBe('240 €')
    expect(cells[2].textContent).toBe('0 €')
  })

  it('non mostra l\'avviso quando entrambi gli eventi hanno dati', async () => {
    apiRequest.mockImplementation(async (path: string) => {
      if (path === '/events') {
        return {
          items: [
            { id: 'eA', name: 'Evento Passato A' },
            { id: 'eB', name: 'Evento Passato B' },
          ],
        }
      }
      if (path.startsWith('/events/compare')) {
        return { events: [evtA, makeCompareEvent('eB', 'Evento Passato B', 5, 90)] }
      }
      return { totals: { productEstimated: 10, tokenBasedEstimated: null, settlementBasedEstimated: null } }
    })

    render(<EventComparePage />)
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/events'))
    fireEvent.change(screen.getByLabelText('Evento A'), { target: { value: 'eA' } })
    fireEvent.change(screen.getByLabelText('Evento B'), { target: { value: 'eB' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confronta' }))

    expect(await screen.findByText('Fatturato')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
