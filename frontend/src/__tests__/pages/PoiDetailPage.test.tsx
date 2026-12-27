import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { PoiDetailPage } from '../../pages/PoiDetailPage'

const apiRequest = vi.fn(async (path: string): Promise<unknown> => {
  if (path === '/pois/p1') {
    return {
      item: {
        id: 'p1',
        eventId: 'e1',
        name: 'Info Point',
        description: '<p>Orari <strong>aperti</strong></p><ul><li>Lunedì</li></ul>',
        location: { type: 'Point', coordinates: [12.5, 41.9] },
        iconType: 'info',
        iconImage: null,
        coverImage: null,
        gallery: [],
      },
    }
  }
  if (path === '/events/e1') return { item: { id: 'e1', name: 'Sagra di prova' } }
  return null
})

vi.mock('../../lib/api', () => ({
  apiRequest: (path: string) => apiRequest(path),
}))

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/events/e1/pois/p1']}>
      <Routes>
        <Route path="/events/:eventId/pois/:poiId" element={<PoiDetailPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('PoiDetailPage', () => {
  afterEach(() => cleanup())

  it('renderizza la descrizione richtext come markup', async () => {
    renderPage()

    expect(await screen.findByText('Info Point')).toBeTruthy()
    expect(screen.getByText('aperti').tagName).toBe('STRONG')
    expect(screen.getByText('Lunedì').tagName).toBe('LI')
    expect(screen.queryByText(/<strong>/)).toBeNull()
  })
})
