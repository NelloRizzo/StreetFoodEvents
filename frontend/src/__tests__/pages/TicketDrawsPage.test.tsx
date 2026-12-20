import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TicketDrawsPage } from '../../pages/TicketDrawsPage'
import type { DrawTicket, TicketDraw } from '../../lib/draws'

/* Pannello admin delle estrazioni: si verifica il giro completo che l'operatore
   usa davvero — selezione dei biglietti, "togli dal gioco" in blocco,
   estrazione e inserimento manuale. */

const counts = { total: 2, inPlay: 2, drawn: 0, available: 2, locked: 0, availableAll: 2 }

const draw: TicketDraw = {
  id: 'd1',
  name: 'Lotteria di Natale',
  date: '2026-12-24T00:00:00.000Z',
  phase: 'registration',
  isActive: true,
  drawnTicketId: null,
  drawnTicketCode: null,
  drawnAt: null,
  drawnScope: null,
  drawnClaimedAt: null,
  counts,
  createdAt: '2026-12-01T00:00:00.000Z',
}

const ticket = (id: string, code: string): DrawTicket => ({
  id,
  code,
  inPlay: true,
  drawnAt: null,
  userLocked: false,
  createdAt: '2026-12-01T00:00:00.000Z',
})

const tickets = [ticket('t1', 'AB12'), ticket('t2', 'CD34')]

/* Le mock accettano qualunque argomento (il tipo vero lo detta il modulo
   reale, che qui è sostituito): così `toHaveBeenCalledWith` verifica gli
   argomenti con cui la pagina chiama davvero le API. */
type AnyAsync = (...args: unknown[]) => Promise<unknown>

const fetchDraws = vi.fn<() => Promise<{ items: TicketDraw[] }>>(async () => ({ items: [draw] }))
const fetchDrawTickets = vi.fn<AnyAsync>(async () => ({
  items: tickets,
  page: 1,
  limit: 50,
  filteredTotal: tickets.length,
  totalPages: 1,
  counts,
}))
const setDrawTicketsInPlay = vi.fn<AnyAsync>(async () => ({ updated: 2 }))
const setAllDrawTicketsInPlay = vi.fn<AnyAsync>(async () => ({ updated: 2 }))
const extractDrawTicket = vi.fn<AnyAsync>(async () => ({
  item: { ...draw, drawnTicketCode: 'AB12' },
  ticket: { id: 't1', code: 'AB12' },
}))
const addDrawTickets = vi.fn<AnyAsync>(async () => ({ created: 2, skipped: 0, total: 2 }))
const updateDrawTicket = vi.fn<AnyAsync>(async () => ({ item: tickets[0]! }))
const deleteDrawTicket = vi.fn<AnyAsync>(async () => null)
const claimDrawnTicket = vi.fn<AnyAsync>(async () => ({
  item: { ...draw, drawnTicketCode: 'AB12', drawnClaimedAt: '2026-12-15T10:00:00.000Z' },
}))
const resetDraw = vi.fn<AnyAsync>(async () => ({ item: draw }))
const createDraw = vi.fn<AnyAsync>(async () => ({ item: draw }))
const updateDraw = vi.fn<AnyAsync>(async () => ({ item: draw }))
const deleteDraw = vi.fn<AnyAsync>(async () => null)
const fetchDrawHistory = vi.fn<AnyAsync>(async () => ({ items: [] }))
const deleteDrawTickets = vi.fn<AnyAsync>(async () => ({ deleted: 1 }))
const deleteAllDrawTickets = vi.fn<AnyAsync>(async () => ({ deleted: 2 }))

vi.mock('../../lib/draws', () => ({
  fetchDraws: () => fetchDraws(),
  fetchDrawTickets: (...args: unknown[]) => fetchDrawTickets(...args),
  setDrawTicketsInPlay: (...args: unknown[]) => setDrawTicketsInPlay(...args),
  setAllDrawTicketsInPlay: (...args: unknown[]) => setAllDrawTicketsInPlay(...args),
  extractDrawTicket: (...args: unknown[]) => extractDrawTicket(...args),
  addDrawTickets: (...args: unknown[]) => addDrawTickets(...args),
  updateDrawTicket: (...args: unknown[]) => updateDrawTicket(...args),
  deleteDrawTicket: (...args: unknown[]) => deleteDrawTicket(...args),
  claimDrawnTicket: (...args: unknown[]) => claimDrawnTicket(...args),
  resetDraw: (...args: unknown[]) => resetDraw(...args),
  createDraw: (...args: unknown[]) => createDraw(...args),
  updateDraw: (...args: unknown[]) => updateDraw(...args),
  deleteDraw: (...args: unknown[]) => deleteDraw(...args),
  fetchDrawHistory: (...args: unknown[]) => fetchDrawHistory(...args),
  deleteDrawTickets: (...args: unknown[]) => deleteDrawTickets(...args),
  deleteAllDrawTickets: (...args: unknown[]) => deleteAllDrawTickets(...args),
}))

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('TicketDrawsPage', () => {
  it('carica l estrazione attiva e mostra i biglietti', async () => {
    render(<TicketDrawsPage />)

    /* Il nome compare sia nella lista a sinistra sia nel titolo della
       sezione biglietti: entrambe le occorrenze sono volute. */
    expect((await screen.findAllByText('Lotteria di Natale')).length).toBeGreaterThan(0)
    expect(await screen.findByText('AB12')).toBeInTheDocument()
    expect(screen.getByText('CD34')).toBeInTheDocument()
    expect(fetchDraws).toHaveBeenCalledTimes(1)
    expect(fetchDrawTickets).toHaveBeenCalledWith(
      'd1',
      expect.objectContaining({ search: '', filter: 'all', page: 1 }),
    )
  })

  it('attivando un altra estrazione la seleziona e mostra i suoi biglietti', async () => {
    /* Bug del supervisore: attivare un'estrazione non cambiava la sezione
       dell'estrazione selezionata, che restava quella precedente. */
    const second: TicketDraw = { ...draw, id: 'd2', name: 'Lotteria di Capodanno', isActive: false }
    fetchDraws
      .mockResolvedValueOnce({ items: [draw, second] })
      .mockResolvedValueOnce({
        items: [{ ...draw, isActive: false }, { ...second, isActive: true }],
      })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByRole('button', { name: 'Attiva' }))

    await waitFor(() => expect(updateDraw).toHaveBeenCalledWith('d2', { isActive: true }))
    await waitFor(() =>
      expect(fetchDrawTickets).toHaveBeenCalledWith(
        'd2',
        expect.objectContaining({ search: '', filter: 'all', page: 1 }),
      ),
    )
  })

  it('apre e chiude la registrazione con i pulsanti di fase', async () => {
    /* Il fixture e' in fase registrazione: si chiude e, dopo il ricaricamento
       della lista, si riapre. Le due risposte simulate riproducono il giro
       reale: la seconda vede la fase chiusa. */
    fetchDraws
      .mockResolvedValueOnce({ items: [draw] })
      .mockResolvedValueOnce({ items: [{ ...draw, phase: 'draw' }] })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    expect(screen.getByRole('button', { name: 'Apri registrazione' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Chiudi registrazione' }))
    await waitFor(() => expect(updateDraw).toHaveBeenCalledWith('d1', { phase: 'draw' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Apri registrazione' })).toBeEnabled(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Apri registrazione' }))
    await waitFor(() => expect(updateDraw).toHaveBeenCalledWith('d1', { phase: 'registration' }))
  })

  it('toglie dal gioco solo i biglietti selezionati', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByLabelText('Seleziona AB12'))
    fireEvent.click(screen.getByLabelText('Seleziona CD34'))
    fireEvent.click(screen.getByRole('button', { name: 'Togli dal gioco' }))

    await waitFor(() =>
      expect(setDrawTicketsInPlay).toHaveBeenCalledWith('d1', ['t1', 't2'], false),
    )
  })

  it('estrae il biglietto e mostra l ultimo estratto', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByRole('button', { name: /Estrai tra i biglietti in gioco/ }))

    await waitFor(() => expect(extractDrawTicket).toHaveBeenCalledWith('d1', 'inPlay'))
    expect(await screen.findByText('AB12', { selector: 'strong' })).toBeInTheDocument()
  })

  it('segna il premio come ritirato dopo la conferma', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')
    fireEvent.click(screen.getByRole('button', { name: /Estrai tra i biglietti in gioco/ }))
    await screen.findByText('AB12', { selector: 'strong' })

    fireEvent.click(screen.getByRole('button', { name: /Premio ritirato/ }))
    /* Il pulsante del modale si chiama come quello che lo apre: ""Premio
       ritirato"" da solo, senza l'emoji del trigger. */
    fireEvent.click(screen.getByRole('button', { name: 'Premio ritirato' }))

    await waitFor(() => expect(claimDrawnTicket).toHaveBeenCalledWith('d1'))
    expect(await screen.findByText(/Premio ritirato il/)).toBeInTheDocument()
  })

  it('estrae tra tutti i biglietti quando richiesto', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByRole('button', { name: 'Estrai tra tutti i biglietti' }))

    await waitFor(() => expect(extractDrawTicket).toHaveBeenCalledWith('d1', 'all'))
  })

  it('disabilita l estrazione tra tutti quando restano solo biglietti bloccati', async () => {
    /* Caso reale: dopo un'estrazione «tra tutti» e un azzeramento i vincenti
       restano `drawnAt: null` ma bloccati. Se sono gli unici, il pulsante non
       deve far partire una chiamata che il backend rifiuterebbe. */
    fetchDrawTickets.mockResolvedValueOnce({
      items: tickets,
      page: 1,
      limit: 50,
      filteredTotal: tickets.length,
      totalPages: 1,
      counts: { ...counts, available: 0, availableAll: 0, locked: 2, drawn: 0 },
    })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    const allButton = screen.getByRole('button', { name: 'Estrai tra tutti i biglietti' })
    expect(allButton).toBeDisabled()
    expect(screen.getByText(/Bloccati:/)).toBeInTheDocument()
  })

  it('invia i biglietti inseriti a mano fuori dal sorteggio', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.change(screen.getByLabelText(/Biglietti manuali/), {
      target: { value: 'X1\nX2\n\n' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Aggiungi biglietti' }))

    await waitFor(() => expect(addDrawTickets).toHaveBeenCalledWith('d1', ['X1', 'X2'], false))
  })

  it('espone il link diretto alla pagina lotteria', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    /* Due link: quello nel testo (che spiega la registrazione) e il pulsante
       "Apri pagina lotteria" accanto al QR. Entrambi in nuova tab, perché
       l'admin sta lavorando sul pannello. */
    const link = screen.getByRole('link', { name: 'Apri pagina lotteria' })
    expect(link).toHaveAttribute('href', '/lotteria')
    expect(link).toHaveAttribute('target', '_blank')

    const inlineLinks = screen.getAllByRole('link', { name: '/lotteria' })
    expect(inlineLinks).toHaveLength(1)
    expect(inlineLinks[0]).toHaveAttribute('href', '/lotteria')
  })

  it('mostra lo storico con l esito ritirato e non ritirato', async () => {
    fetchDrawHistory.mockResolvedValueOnce({
      items: [
        {
          id: 'h2',
          drawId: 'd1',
          ticketId: 't2',
          code: 'CD34',
          scope: 'all',
          drawnAt: '2026-12-15T11:00:00.000Z',
          claimedAt: null,
        },
        {
          id: 'h1',
          drawId: 'd1',
          ticketId: 't1',
          code: 'AB12',
          scope: 'inPlay',
          drawnAt: '2026-12-15T10:00:00.000Z',
          claimedAt: '2026-12-15T10:05:00.000Z',
        },
      ],
    })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    expect(await screen.findByText(/Storico estrazioni \(2\)/)).toBeInTheDocument()
    expect(fetchDrawHistory).toHaveBeenCalledWith('d1')
    expect(screen.getByText('Ritirato')).toBeInTheDocument()
    expect(screen.getByText('Non ritirato')).toBeInTheDocument()
    expect(screen.getByText('Tra tutti i biglietti')).toBeInTheDocument()
  })

  it('puo importare subito in gioco con la spunta', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByLabelText('Metti subito in gioco'))
    fireEvent.change(screen.getByLabelText(/Biglietti manuali/), {
      target: { value: 'X1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Aggiungi biglietti' }))

    await waitFor(() => expect(addDrawTickets).toHaveBeenCalledWith('d1', ['X1'], true))
  })

  it('elimina i biglietti selezionati dopo la conferma', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByLabelText('Seleziona AB12'))
    fireEvent.click(screen.getByRole('button', { name: /Elimina selezionati/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Elimina selezionati' }))

    await waitFor(() => expect(deleteDrawTickets).toHaveBeenCalledWith('d1', ['t1']))
  })

  it('rimettendo in gioco il vincitore tra tutti aggiorna anche il conteggio dei bloccati', async () => {
    /* Bug: il toggle singolo aggiornava la riga dal response (inPlay e
       userLocked azzerato) ma non ricaricava i conteggi, che vivono nello
       stato `counts` popolato solo da loadTickets: il riassunto continuava a
       dire "Bloccati: 1" finché un altro evento non ricaricava la lista. */
    const lockedTicket: DrawTicket = {
      ...ticket('t1', 'AB12'),
      inPlay: false,
      userLocked: true,
    }
    const readmittedTicket: DrawTicket = { ...lockedTicket, inPlay: true, userLocked: false }
    const basePage = { page: 1, limit: 50, totalPages: 1 }
    fetchDrawTickets
      .mockResolvedValueOnce({
        ...basePage,
        items: [lockedTicket],
        filteredTotal: 1,
        counts: { ...counts, total: 1, inPlay: 0, available: 0, locked: 1, availableAll: 0 },
      })
      .mockResolvedValueOnce({
        ...basePage,
        items: [readmittedTicket],
        filteredTotal: 1,
        counts: { ...counts, total: 1, inPlay: 1, available: 1, locked: 0, availableAll: 1 },
      })
    updateDrawTicket.mockResolvedValueOnce({ item: readmittedTicket })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')
    expect(await screen.findByText(/Bloccati:/)).toBeInTheDocument()

    /* Due pulsanti si chiamano "Metti in gioco": quello in blocco (disabilitato
       senza selezione) e quello sulla riga del biglietto. */
    const rowButton = screen
      .getAllByRole('button', { name: 'Metti in gioco' })
      .find((b) => !(b as HTMLButtonElement).disabled)!
    fireEvent.click(rowButton)

    await waitFor(() =>
      expect(updateDrawTicket).toHaveBeenCalledWith('d1', 't1', { inPlay: true }),
    )
    await waitFor(() =>
      expect(screen.queryByText(/Bloccati:/)).not.toBeInTheDocument(),
    )
    /* "In gioco" e' anche il nome di un filtro: la pill sulla riga e' uno span. */
    expect(screen.getByText('In gioco', { selector: 'span' })).toBeInTheDocument()
  })

  it('mette in gioco tutta la tiratura dopo la conferma, non solo la pagina', async () => {
    /* Con migliaia di biglietti la selezione pagina per pagina (50) non e' un
       flusso reale: il pulsante "tutti" chiama il bulk lato server con `all`. */
    const outTickets = tickets.map((t) => ({ ...t, inPlay: false }))
    fetchDrawTickets.mockResolvedValueOnce({
      items: outTickets,
      page: 1,
      limit: 50,
      filteredTotal: outTickets.length,
      totalPages: 1,
      counts: { ...counts, inPlay: 0, available: 0 },
    })
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByRole('button', { name: /Metti in gioco tutti/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Metti in gioco tutto' }))

    await waitFor(() => expect(setAllDrawTicketsInPlay).toHaveBeenCalledWith('d1', true))
    expect(setDrawTicketsInPlay).not.toHaveBeenCalled()
  })

  it('elimina tutti i biglietti dopo la conferma', async () => {
    render(<TicketDrawsPage />)
    await screen.findByText('AB12')

    fireEvent.click(screen.getByRole('button', { name: /Elimina tutti i biglietti/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Elimina tutti' }))

    await waitFor(() => expect(deleteAllDrawTickets).toHaveBeenCalledWith('d1'))
  })
})
