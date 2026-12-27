import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AdminEventContext } from '../../layouts/AdminEventContext'
import { EventPoisManagePage } from '../../pages/EventPoisManagePage'
import type { Poi } from '../../lib/pois'

const event = { id: 'e1', name: 'Sagra di prova', startDate: null, endDate: null }

const poi: Poi = {
  id: 'p1',
  eventId: 'e1',
  name: 'Bagni',
  description: '<p>Lato <strong>sud</strong></p>',
  location: { type: 'Point', coordinates: [12.5, 41.9] },
  iconType: 'toilet',
  iconImage: null,
  coverImage: null,
  gallery: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const apiRequest = vi.fn(async (path: string, options?: RequestInit & { bodyJson?: unknown }): Promise<unknown> => {
  if (path === '/auth/me/roles') {
    return { isPlatformAdmin: false, roles: [{ slug: 'contest-admin', scope: 'event', eventId: 'e1' }] }
  }
  if (path === '/events/e1') {
    return { item: { name: 'Sagra di prova', location: { coordinates: { coordinates: [12.5, 41.9] } } } }
  }
  if (path === '/pois?eventId=e1' && !options?.method) {
    return { items: [poi] }
  }
  if (path === '/pois' && options?.method === 'POST') {
    return { item: poi }
  }
  if (path === '/pois/p1' && options?.method === 'PATCH') {
    return { item: poi }
  }
  return null
})

vi.mock('../../lib/api', () => ({
  apiRequest: (path: string, options?: RequestInit & { bodyJson?: unknown }) => apiRequest(path, options),
}))

vi.mock('../../components/MapPicker', () => ({
  MapPicker: ({ lat, lng, onChange }: { lat: string; lng: string; onChange: (a: string, b: string) => void }) => (
    <div>
      <button type="button" onClick={() => onChange('41.901234', '12.501234')}>Seleziona posizione</button>
      <span data-testid="coords">{lat},{lng}</span>
    </div>
  ),
}))

vi.mock('../../components/ImageUploader', () => ({
  ImageUploader: ({ label }: { label?: string }) => <div>{label}</div>,
}))

vi.mock('../../components/RichEditor', () => ({
  RichEditor: ({ value, onChange }: { value: string; onChange: (html: string) => void }) => (
    <textarea
      data-testid="poi-description-editor"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}))

function renderPage() {
  return render(
    <AdminEventContext.Provider value={{ selectedEventId: 'e1', selectedEvent: event, events: [event] }}>
      <EventPoisManagePage />
    </AdminEventContext.Provider>
  )
}

describe('EventPoisManagePage', () => {
  beforeEach(() => {
    apiRequest.mockClear()
    apiRequest.mockImplementation(async (path: string, options?: RequestInit & { bodyJson?: unknown }) => {
      if (path === '/auth/me/roles') {
        return { isPlatformAdmin: false, roles: [{ slug: 'contest-admin', scope: 'event', eventId: 'e1' }] }
      }
      if (path === '/events/e1') {
        return { item: { name: 'Sagra di prova', location: { coordinates: { coordinates: [12.5, 41.9] } } } }
      }
      if (path === '/pois?eventId=e1' && !options?.method) {
        return { items: [poi] }
      }
      if (path === '/pois' && options?.method === 'POST') {
        return { item: poi }
      }
      if (path === '/pois/p1' && options?.method === 'PATCH') {
        return { item: poi }
      }
      return null
    })
  })

  afterEach(() => cleanup())

  it('mostra i POI dell’evento attivo e invia coordinate [lng, lat] in creazione', async () => {
    renderPage()

    expect((await screen.findAllByText('Bagni')).length).toBeGreaterThan(0)
    expect(apiRequest.mock.calls.some(([path]) => path === '/pois?eventId=e1')).toBe(true)
    /* La descrizione dell'elenco è HTML sanificato, reso come markup. */
    expect(screen.getByText('sud').tagName).toBe('STRONG')

    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ingresso nord' } })
    fireEvent.change(screen.getByTestId('poi-description-editor'), {
      target: { value: '<p>Ingresso <strong>nord</strong></p>' },
    })
    fireEvent.click(screen.getByText('Seleziona posizione'))
    fireEvent.click(screen.getByRole('button', { name: 'Crea POI' }))

    await waitFor(() => {
      const createCall = apiRequest.mock.calls.find(
        ([path, opts]) => path === '/pois' && (opts as { method?: string } | undefined)?.method === 'POST'
      )
      expect(createCall).toBeTruthy()
      expect((createCall![1] as { bodyJson: Record<string, unknown> }).bodyJson).toMatchObject({
        eventId: 'e1',
        name: 'Ingresso nord',
        description: '<p>Ingresso <strong>nord</strong></p>',
        location: { type: 'Point', coordinates: [12.501234, 41.901234] },
      })
    })
  })

  it('invia null quando il RichEditor è vuoto (<p></p>)', async () => {
    renderPage()
    await screen.findByTestId('poi-description-editor')
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Ingresso nord' } })
    fireEvent.change(screen.getByTestId('poi-description-editor'), { target: { value: '<p></p>' } })
    fireEvent.click(screen.getByText('Seleziona posizione'))
    fireEvent.click(screen.getByRole('button', { name: 'Crea POI' }))

    await waitFor(() => {
      const createCall = apiRequest.mock.calls.find(
        ([path, opts]) => path === '/pois' && (opts as { method?: string } | undefined)?.method === 'POST'
      )
      expect((createCall![1] as { bodyJson: Record<string, unknown> }).bodyJson.description).toBeNull()
    })
  })

  it('precompila il form alla modifica di un POI esistente', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Modifica' }))

    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe('Bagni')
    expect((screen.getByTestId('poi-description-editor') as HTMLTextAreaElement).value).toBe(poi.description)
    expect(await screen.findByRole('button', { name: 'Salva modifiche' })).toBeTruthy()
  })

  it('nega l’accesso a chi non ha un ruolo sull’evento attivo', async () => {
    apiRequest.mockImplementation(async (path: string) => {
      if (path === '/auth/me/roles') return { isPlatformAdmin: false, roles: [] }
      if (path === '/events/e1') return { item: { name: 'Sagra di prova' } }
      return null
    })

    renderPage()
    expect(await screen.findByText(/Accesso negato/)).toBeTruthy()
  })
})
