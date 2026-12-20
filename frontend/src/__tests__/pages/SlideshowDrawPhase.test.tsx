import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveDraw } from '../../lib/draws'

/* Fasi della lotteria nella slideshow: una registrazione già aperta all'avvio
   va mostrata subito (è il motivo per cui lo schermo è acceso), mentre un
   biglietto già estratto non deve riapparire da solo dopo un refresh. */

const drawFixture: ActiveDraw = {
  id: 'd1',
  name: 'Lotteria di Natale',
  date: '2026-12-24T00:00:00.000Z',
  phase: 'registration',
  drawnTicketCode: null,
  drawnAt: null,
  drawnScope: null,
  drawnClaimed: false,
  counts: { total: 4, inPlay: 2, drawn: 0, available: 2, locked: 0, availableAll: 2 },
}

const fetchActiveDraw = vi.fn(async () => ({ item: drawFixture as ActiveDraw | null }))
const fetchLotteryQrCode = vi.fn(async () => ({ qrCode: 'data:image/png;base64,AAAA' }))

vi.mock('react-router-dom', () => ({ useParams: () => ({ eventId: 'e1' }) }))
vi.mock('../../hooks/useKeepAlive', () => ({ useKeepAlive: () => {} }))
vi.mock('../../lib/tracking', () => ({
  useTrackingEnabled: () => ({ enabled: false, toggle: vi.fn() }),
}))
vi.mock('../../lib/app-mode', () => ({ isCustomersPwa: () => false }))
vi.mock('../../components/OrderTrackingModal', () => ({ OrderTrackingModal: () => null }))
vi.mock('../../components/DrawReveal', () => ({ DrawReveal: () => null }))

vi.mock('../../lib/draws', () => ({
  fetchActiveDraw: () => fetchActiveDraw(),
  fetchLotteryQrCode: () => fetchLotteryQrCode(),
}))

vi.mock('../../lib/api', () => ({
  apiRequest: async (path: string) => {
    if (path === '/events/e1') return { item: { name: 'Festa', slideshowTitle: null } }
    return { items: [] }
  },
}))

import { SlideshowPage } from '../../pages/SlideshowPage'

beforeEach(() => {
  vi.clearAllMocks()
  fetchActiveDraw.mockResolvedValue({ item: drawFixture })
  fetchLotteryQrCode.mockResolvedValue({ qrCode: 'data:image/png;base64,AAAA' })
})

afterEach(() => {
  cleanup()
})

describe('slideshow — fasi della lotteria', () => {
  it('mostra subito il QR se la registrazione è già aperta all avvio', async () => {
    render(<SlideshowPage />)

    expect(await screen.findByText('Registrazione aperta')).toBeInTheDocument()
    expect(await screen.findByAltText('QR della pagina per registrare il biglietto')).toBeInTheDocument()
    expect(fetchLotteryQrCode).toHaveBeenCalled()
  })

  it('non apre da solo il pannello in fase estrazione', async () => {
    fetchActiveDraw.mockResolvedValue({ item: { ...drawFixture, phase: 'draw' } })
    render(<SlideshowPage />)

    expect(await screen.findByRole('button', { name: 'Estrazione' })).toBeInTheDocument()
    expect(screen.queryByText('Registrazione aperta')).toBeNull()
    expect(fetchLotteryQrCode).not.toHaveBeenCalled()
  })
})
