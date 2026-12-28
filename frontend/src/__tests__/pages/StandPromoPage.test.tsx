import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { ThemeProvider } from '../../features/theme/ThemeProvider'
import { StandPromoPage } from '../../pages/StandPromoPage'

const eventBase = {
  id: 'evt1',
  name: 'Notte dei sapori',
  currencyName: 'Token',
  currencySymbol: null,
  themeBrand: '#c0392b',
  themeText: '#14261f',
  themeSurface: '#f7f2e8',
  themeHighlight: '#f4c978',
}

const standBase = {
  id: 'st1',
  name: 'Panineria da Nino',
  slogan: 'Il panino della festa',
  coverImage: null,
  logo: null,
  numbers: [{ eventId: 'evt1', number: 3, showOnMap: true }],
}

function makeItem(
  id: string,
  name: string,
  opts: {
    description?: string | null
    allergens?: string[]
    ingredients?: string[]
    price?: number
    cover?: string | null
    gallery?: string[]
    sequenceOrder?: number
    isFrozen?: boolean
  } = {},
) {
  return {
    id,
    sequenceOrder: opts.sequenceOrder ?? 0,
    priceOverride: null,
    product: {
      id: `p-${id}`,
      name,
      description: opts.description ?? null,
      ingredients: opts.ingredients ?? [],
      allergens: opts.allergens ?? [],
      isFrozen: opts.isFrozen ?? false,
      price: opts.price ?? 6,
      coverImage: opts.cover ? { url: opts.cover, publicId: 'x', width: 800, height: 600, format: 'jpg', bytes: 1000 } : null,
      gallery: (opts.gallery ?? []).map((url, index) => ({
        url,
        publicId: `g-${index}`,
        width: 800,
        height: 600,
        format: 'jpg',
        bytes: 1000,
      })),
    },
  }
}

let products: unknown[] = []
let failLoad = false

const apiRequest = vi.fn(async (path: string) => {
  if (failLoad) throw new Error('boom')
  if (path === '/events/evt1') return { item: eventBase }
  if (path === '/stands/st1') return { item: standBase }
  if (path === '/event-products?eventId=evt1&standId=st1') return { items: products }
  throw new Error('unexpected ' + path)
})

vi.mock('../../lib/api', () => ({ apiRequest: (p: string) => apiRequest(p) }))
vi.mock('../../hooks/useKeepAlive', () => ({ useKeepAlive: () => {} }))

function renderPage(path = '/events/evt1/stands/st1/promo') {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events/:eventId/stands/:standId/promo" element={<StandPromoPage />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

describe('StandPromoPage', () => {
  beforeEach(() => {
    vi.useRealTimers()
    apiRequest.mockClear()
    failLoad = false
    products = [
      makeItem('ep1', 'Panino al prosciutto', {
        sequenceOrder: 1,
        description: '<p>Pane <strong>artigianale</strong> e prosciutto crudo</p>',
        ingredients: ['pane', 'prosciutto'],
        allergens: ['gluten', 'milk'],
        price: 7.5,
        cover: 'https://cdn.example/panino.jpg',
        gallery: ['https://cdn.example/panino-dettaglio.jpg'],
      }),
      makeItem('ep2', 'Focaccia rosmarino', {
        sequenceOrder: 2,
        description: 'Focaccia con rosmarino',
        allergens: ['gluten'],
        price: 4,
        cover: 'https://cdn.example/focaccia.jpg',
      }),
      makeItem('ep3', 'Insalata estiva', {
        sequenceOrder: 3,
        allergens: [],
        price: 5,
      }),
    ]
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('mostra identità stand, menu completo e prima slide con foto, descrizione, ingredienti, allergeni e prezzo', async () => {
    renderPage()

    expect(await screen.findByText('Panineria da Nino')).toBeTruthy()
    expect(screen.getByText('Notte dei sapori')).toBeTruthy()
    expect(screen.getByText('Stand 3')).toBeTruthy()
    expect(screen.getAllByText('3 prodotti').length).toBeGreaterThan(0)

    /* Menu completo: anche il prodotto senza foto resta elencato */
    expect(screen.getByRole('heading', { name: 'Il nostro menu' })).toBeTruthy()
    expect(screen.getAllByText('Panino al prosciutto').length).toBe(2)
    expect(screen.getAllByText('Focaccia rosmarino').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Insalata estiva').length).toBeGreaterThan(0)

    /* Slide corrente: prima foto del primo prodotto */
    const stage = screen.getByRole('region', { name: 'Slideshow prodotti' })
    const slide = within(stage).getByRole('img', { name: /Panino al prosciutto — foto 1 di 3/ })
    expect(slide.getAttribute('src')).toBe('https://cdn.example/panino.jpg')
    expect(within(stage).getByText((_, el) =>
      el?.tagName === 'P' && el.textContent?.includes('Pane artigianale e prosciutto crudo') === true,
    )).toBeTruthy()
    expect(within(stage).getByText((_, el) =>
      el?.tagName === 'P' && el.textContent === 'Ingredienti: pane, prosciutto',
    )).toBeTruthy()
    expect(within(stage).getByText('Glutine')).toBeTruthy()
    expect(within(stage).getByText('Latte')).toBeTruthy()
    expect(within(stage).getByText('1 / 3')).toBeTruthy()
  })

  it('fa scorrere automaticamente le foto (copertina + galleria) e si può mettere in pausa', async () => {
    /* Si falsificano solo gli intervalli: `findByText` continua a usare
       `setTimeout` reale, e il timer della slideshow viene creato già finto
       al mount. */
    vi.useFakeTimers()
    renderPage()
    /* Le fetch mockate si risolvono in pochi microtask: si scarica la coda
       senza `findByText`, che con i timer finti avanzerebbe la slideshow. */
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    })
    expect(screen.getByText('Panineria da Nino')).toBeTruthy()
    expect(screen.getByText('1 / 3')).toBeTruthy()

    act(() => vi.advanceTimersByTime(8000))
    expect(screen.getByRole('img', { name: /Panino al prosciutto — foto 2 di 3/ }).getAttribute('src'))
      .toBe('https://cdn.example/panino-dettaglio.jpg')

    act(() => fireEvent.click(screen.getByRole('button', { name: 'Metti in pausa slideshow' })))
    act(() => vi.advanceTimersByTime(20000))
    expect(screen.getByText('2 / 3')).toBeTruthy()

    act(() => fireEvent.click(screen.getByRole('button', { name: 'Riprendi slideshow' })))
    act(() => vi.advanceTimersByTime(8000))
    expect(screen.getByRole('img', { name: /Focaccia rosmarino — foto 3 di 3/ })).toBeTruthy()
    expect(screen.getAllByText('Focaccia con rosmarino').length).toBeGreaterThan(0)
  })

  it('permette navigazione manuale e da tastiera, e salto dal menu al prodotto', async () => {
    renderPage()
    await screen.findByText('Panineria da Nino')

    fireEvent.click(screen.getByRole('button', { name: 'Foto successiva' }))
    expect(screen.getByText('2 / 3')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('1 / 3')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('2 / 3')).toBeTruthy()

    /* Click su una voce del menu con foto porta alla sua prima slide */
    const menuButtons = screen.getAllByRole('button', { name: /Insalata estiva|Focaccia rosmarino/ })
    const focaccia = menuButtons.find((b) => b.textContent?.includes('Focaccia rosmarino'))
    expect(focaccia?.hasAttribute('disabled')).toBe(false)
    fireEvent.click(focaccia!)
    expect(screen.getByRole('img', { name: /Focaccia rosmarino — foto 3 di 3/ })).toBeTruthy()
  })

  it('rispetta il parametro ?seconds= per la durata della slide', async () => {
    vi.useFakeTimers()
    renderPage('/events/evt1/stands/st1/promo?seconds=4')
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    })
    expect(screen.getByText('Panineria da Nino')).toBeTruthy()
    expect(screen.getByText('1 / 3')).toBeTruthy()

    act(() => vi.advanceTimersByTime(4000))
    expect(screen.getByText('2 / 3')).toBeTruthy()
  })

  it('dichiara esplicitamente assenza di allergeni e mostra il menu senza foto', async () => {
    products = [makeItem('ep3', 'Insalata estiva', { price: 5, cover: 'https://cdn.example/insalata.jpg' })]
    renderPage()

    expect(await screen.findByText('Nessun allergene dichiarato')).toBeTruthy()
    expect(screen.getByRole('img', { name: /Insalata estiva — foto 1 di 1/ })).toBeTruthy()

    cleanup()
    products = [makeItem('ep3', 'Insalata estiva', { price: 5 })]
    renderPage()
    expect(await screen.findByText('Nessuna foto prodotto disponibile')).toBeTruthy()
    expect(screen.getByText('Insalata estiva')).toBeTruthy()
  })

  it('gestisce l’errore di caricamento con riprova', async () => {
    failLoad = true
    renderPage()
    expect(await screen.findByText('Impossibile caricare il menu dello stand.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Riprova' })).toBeTruthy()
  })
})
