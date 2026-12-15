import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SocialCarouselPanel, type CarouselPhotoItem } from '../../components/SocialCarouselPanel'

/* Il pannello carosello è presentazionale: qui si verifica che ordine,
   conteggio e payload rispecchiamo ciò che l'admin ha disposto — l'ordine
   della lista è l'ordine delle slide nel post. */

const PHOTOS: CarouselPhotoItem[] = [
  { id: '1', imageUrl: 'https://example.test/1.jpg', label: '#1' },
  { id: '2', imageUrl: 'https://example.test/2.jpg', label: '#2' },
  { id: '3', imageUrl: 'https://example.test/3.jpg', label: '#3' }
]

function setup(overrides: Partial<Parameters<typeof SocialCarouselPanel>[0]> = {}) {
  const props = {
    photos: PHOTOS,
    config: { facebook: true, instagram: true },
    initialCaption: 'Sagra',
    submitting: false,
    error: '',
    results: null,
    onClose: vi.fn(),
    onRemove: vi.fn(),
    onMove: vi.fn(),
    onPublish: vi.fn(),
    ...overrides
  }
  render(<SocialCarouselPanel {...props} />)
  return props
}

afterEach(() => {
  cleanup()
})

describe('SocialCarouselPanel', () => {
  it('mostra le foto in ordine con conteggio e comandi di riordino/rimozione', () => {
    const props = setup()

    expect(screen.getByText('3/10 foto — l’ordine qui sotto è quello delle slide. Ne servono almeno 2.')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('Sposta giù #1'))
    expect(props.onMove).toHaveBeenCalledWith('1', 1)

    fireEvent.click(screen.getByLabelText('Sposta su #2'))
    expect(props.onMove).toHaveBeenCalledWith('2', -1)

    fireEvent.click(screen.getByLabelText('Togli #3 dal carosello'))
    expect(props.onRemove).toHaveBeenCalledWith('3')

    // La prima foto non può salire, l'ultima non può scendere.
    expect((screen.getByLabelText('Sposta su #1') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Sposta giù #3') as HTMLButtonElement).disabled).toBe(true)
  })

  it('pubblica con piattaforme e didascalia di default', () => {
    const props = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Pubblica carosello' }))

    expect(props.onPublish).toHaveBeenCalledWith({
      platforms: ['facebook', 'instagram'],
      caption: 'Sagra'
    })
  })

  it('con una sola foto la pubblicazione è disabilitata', () => {
    setup({ photos: [PHOTOS[0]!] })

    expect(screen.getByText('1/10 foto — l’ordine qui sotto è quello delle slide. Ne servono almeno 2.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Pubblica carosello' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('disabilita le piattaforme non configurate e le esclude dal payload', () => {
    const props = setup({ config: { facebook: true, instagram: false } })

    expect((screen.getByLabelText(/Instagram/) as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/non configurata/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Pubblica carosello' }))
    expect(props.onPublish).toHaveBeenCalledWith({ platforms: ['facebook'], caption: 'Sagra' })
  })

  it('in modalità esito mostra una riga per piattaforma con permalink ed errori', () => {
    setup({
      results: [
        { id: 'a', platform: 'instagram', status: 'published', permalink: 'https://instagram.com/p/x', lastError: null },
        { id: 'b', platform: 'facebook', status: 'failed', permalink: null, lastError: 'token scaduto' }
      ]
    })

    expect(screen.getByRole('link', { name: 'Visualizza post' }).getAttribute('href')).toBe('https://instagram.com/p/x')
    expect(screen.getByText(/Errore: token scaduto/)).toBeTruthy()
  })
})
