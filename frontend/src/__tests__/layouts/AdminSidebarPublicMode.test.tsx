import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/api', () => ({
  apiRequest: vi.fn(async () => ({ stands: [], roles: [], isPlatformAdmin: false })),
}))

vi.mock('../../features/auth/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u1', firstName: 'Ada', lastName: 'B' },
    logout: vi.fn(),
  }),
}))

import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AdminSidebar } from '../../layouts/AdminSidebar'
import { AdminEventContext } from '../../layouts/AdminEventContext'

function renderSidebar(selectedEventId: string | null) {
  return render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <AdminEventContext.Provider
        value={{
          selectedEventId,
          selectedEvent: selectedEventId ? { id: selectedEventId, name: 'Festa' } : null,
          events: selectedEventId ? [{ id: selectedEventId, name: 'Festa' }] : [],
        }}
      >
        <AdminSidebar isMobileOpen={false} onMobileClose={vi.fn()} onSelectEvent={vi.fn()} />
      </AdminEventContext.Provider>
    </MemoryRouter>,
  )
}

async function openUserMenu() {
  fireEvent.click(screen.getByRole('button', { name: /Ada/i }))
}

describe('AdminSidebar — Modalità pubblica', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('apre la pagina dell’evento selezionato, non la home', async () => {
    renderSidebar('evt123')
    await openUserMenu()

    const link = await screen.findByRole('link', { name: /pagina pubblica evento/i })
    expect(link).toHaveAttribute('href', '/events/evt123')
    expect(screen.queryByRole('link', { name: /^Modalità pubblica$/ })).toBeNull()
  })

  it('senza evento selezionato resta disponibile la home pubblica', async () => {
    renderSidebar(null)
    await openUserMenu()

    const link = await screen.findByRole('link', { name: /nessun evento selezionato/i })
    expect(link).toHaveAttribute('href', '/')
  })
})
