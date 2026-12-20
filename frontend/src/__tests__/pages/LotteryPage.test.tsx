import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LotteryPage } from '../../pages/LotteryPage'
import type { ActiveDraw } from '../../lib/draws'

/* Pagina pubblica della lotteria: il visitatore registra il codice del
   cartoncino, che viene solo ammesso al sorteggio. Si verificano gli esiti
   distinti (registrato, già in gioco, codice sbagliato) e che senza
   estrazione attiva la pagina lo dica invece di mostrare un form inutile. */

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

type AnyAsync = (...args: unknown[]) => Promise<unknown>

const fetchActiveDraw = vi.fn<() => Promise<{ item: ActiveDraw | null }>>()
const registerDrawTicket = vi.fn<AnyAsync>()

vi.mock('../../lib/draws', () => ({
  fetchActiveDraw: () => fetchActiveDraw(),
  registerDrawTicket: (...args: unknown[]) => registerDrawTicket(...args),
}))

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  fetchActiveDraw.mockResolvedValue({ item: drawFixture })
})

afterEach(() => {
  cleanup()
})

async function renderAndWait() {
  render(<LotteryPage />)
  await screen.findByText('Lotteria di Natale')
}

describe('LotteryPage', () => {
  it('mostra i dati dell estrazione attiva', async () => {
    await renderAndWait()

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByLabelText('Codice biglietto')).toBeInTheDocument()
  })

  it('registra il codice normalizzato e lo ricorda sul dispositivo', async () => {
    registerDrawTicket.mockResolvedValue({
      status: 'registered',
      alreadyInPlay: false,
      item: { id: 't1', code: 'AB12' },
    })

    await renderAndWait()

    fireEvent.change(screen.getByLabelText('Codice biglietto'), {
      target: { value: ' ab12 ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Registra biglietto' }))

    await waitFor(() => expect(registerDrawTicket).toHaveBeenCalledWith('AB12'))
    expect(await screen.findByText(/registrato: concorre/)).toBeInTheDocument()
    expect(screen.getAllByText('AB12').length).toBeGreaterThan(0)

    const stored = JSON.parse(localStorage.getItem('sfe_lottery_codes') ?? '[]')
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ drawId: 'd1', code: 'AB12' })
  })

  it('dice quando il biglietto era gia in gioco', async () => {
    registerDrawTicket.mockResolvedValue({
      status: 'already_in_play',
      alreadyInPlay: true,
      item: { id: 't1', code: 'CD34' },
    })

    await renderAndWait()

    fireEvent.change(screen.getByLabelText('Codice biglietto'), {
      target: { value: 'CD34' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Registra biglietto' }))

    expect(await screen.findByText(/era già in gioco/)).toBeInTheDocument()
  })

  it('mostra il messaggio del server per un codice sconosciuto', async () => {
    registerDrawTicket.mockRejectedValue(
      new Error('Codice non trovato. Controlla il numero del biglietto.'),
    )

    await renderAndWait()

    fireEvent.change(screen.getByLabelText('Codice biglietto'), {
      target: { value: 'ZZ99' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Registra biglietto' }))

    expect(await screen.findByText(/Codice non trovato/)).toBeInTheDocument()
  })

  it('non mostra il codice quando il premio e gia stato ritirato', async () => {
    fetchActiveDraw.mockResolvedValue({
      item: { ...drawFixture, drawnClaimed: true },
    })
    await renderAndWait()

    expect(await screen.findByText(/già stato ritirato/)).toBeInTheDocument()
    expect(screen.queryByText('Ultimo biglietto estratto')).toBeInTheDocument()
  })

  it('nasconde il form quando le registrazioni sono chiuse', async () => {
    /* Fase 2: il visitatore può ancora vedere il proprio biglietto e l'esito,
       ma la pagina non deve più accettare codici. */
    fetchActiveDraw.mockResolvedValue({ item: { ...drawFixture, phase: 'draw' } })
    await renderAndWait()

    expect(screen.queryByLabelText('Codice biglietto')).toBeNull()
    expect(screen.getByText(/non è più possibile aggiungere biglietti/)).toBeInTheDocument()
    expect(registerDrawTicket).not.toHaveBeenCalled()
  })

  it('avvisa quando non c e una lotteria attiva', async () => {
    fetchActiveDraw.mockResolvedValue({ item: null })
    render(<LotteryPage />)

    expect(await screen.findByText('Nessuna lotteria attiva')).toBeInTheDocument()
    expect(screen.queryByLabelText('Codice biglietto')).toBeNull()
  })
})
