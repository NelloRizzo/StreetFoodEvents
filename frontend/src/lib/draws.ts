import { apiRequest } from './api'

export type DrawCounts = {
  total: number
  inPlay: number
  drawn: number
  available: number
  /** Vincenti «tra tutti»: bloccati, non tornano nel sorteggio. */
  locked: number
  /** Estraibili con «tra tutti»: non bloccati, nemmeno per codice in altre estrazioni. */
  availableAll: number
}

export type TicketDraw = {
  id: string
  name: string
  date: string | null
  isActive: boolean
  phase: DrawPhase
  drawnTicketId: string | null
  drawnTicketCode: string | null
  drawnAt: string | null
  drawnScope: DrawScope | null
  /** Data di ritiro del premio dell'ultimo estratto, o null se non ancora ritirato. */
  drawnClaimedAt: string | null
  counts: DrawCounts
  createdAt: string
}

export type DrawScope = 'inPlay' | 'all'

export type DrawPhase = 'registration' | 'draw'

export type ActiveDraw = {
  id: string
  name: string
  date: string | null
  phase: DrawPhase
  drawnTicketCode: string | null
  drawnAt: string | null
  drawnScope: DrawScope | null
  /** True quando il premio e' gia' stato ritirato: il codice non viene piu' mostrato. */
  drawnClaimed: boolean
  counts: DrawCounts
}

export type DrawTicket = {
  id: string
  code: string
  inPlay: boolean
  drawnAt: string | null
  userLocked: boolean
  createdAt: string
}

/** Una riga dello storico: un biglietto estratto, da quale scope è uscito e
 * se il premio è stato ritirato (`claimedAt` valorizzato). */
export type DrawHistoryEntry = {
  id: string
  drawId: string
  ticketId: string | null
  code: string
  scope: DrawScope
  drawnAt: string
  claimedAt: string | null
}

export type TicketFilter = 'all' | 'inPlay' | 'outPlay' | 'drawn'

export type DrawTicketsResponse = {
  items: DrawTicket[]
  page: number
  limit: number
  filteredTotal: number
  totalPages: number
  counts: DrawCounts
}

export function fetchActiveDraw() {
  return apiRequest<{ item: ActiveDraw | null }>('/draws/active')
}

export function fetchDraws() {
  return apiRequest<{ items: TicketDraw[] }>('/draws/manage')
}

export function createDraw(input: { name: string; date: string | null }) {
  return apiRequest<{ item: TicketDraw }>('/draws', { method: 'POST', bodyJson: input })
}

export function updateDraw(
  drawId: string,
  input: { name?: string; date?: string | null; isActive?: boolean; phase?: DrawPhase },
) {
  return apiRequest<{ item: TicketDraw }>(`/draws/${drawId}`, { method: 'PATCH', bodyJson: input })
}

export function deleteDraw(drawId: string) {
  return apiRequest<null>(`/draws/${drawId}`, { method: 'DELETE' })
}

export function fetchDrawTickets(
  drawId: string,
  params: { search?: string; filter?: TicketFilter; page?: number; limit?: number } = {},
) {
  const query = new URLSearchParams()
  if (params.search) query.set('search', params.search)
  if (params.filter === 'inPlay') query.set('inPlay', 'true')
  if (params.filter === 'outPlay') query.set('inPlay', 'false')
  if (params.filter === 'drawn') query.set('drawn', 'true')
  query.set('page', String(params.page ?? 1))
  query.set('limit', String(params.limit ?? 50))
  return apiRequest<DrawTicketsResponse>(`/draws/${drawId}/tickets?${query.toString()}`)
}

export function addDrawTickets(drawId: string, codes: string[], inPlay = false) {
  return apiRequest<{ created: number; skipped: number; total: number }>(
    `/draws/${drawId}/tickets`,
    { method: 'POST', bodyJson: { codes, inPlay } },
  )
}

export function setDrawTicketsInPlay(drawId: string, ids: string[], inPlay: boolean) {
  return apiRequest<{ updated: number }>(`/draws/${drawId}/tickets/bulk-in-play`, {
    method: 'POST',
    bodyJson: { ids, inPlay },
  })
}

/** Mette in gioco TUTTA la tiratura dell'estrazione, non solo la pagina
 * corrente (con i suoi filtri): lato server e' lo stesso bulk con `all`. */
export function setAllDrawTicketsInPlay(drawId: string, inPlay: boolean) {
  return apiRequest<{ updated: number }>(`/draws/${drawId}/tickets/bulk-in-play`, {
    method: 'POST',
    bodyJson: { all: true, inPlay },
  })
}

/** Elimina in blocco i biglietti selezionati. Lo storico delle estrazioni
 * non viene toccato: i codici eliminati restano registrati come estratti. */
export function deleteDrawTickets(drawId: string, ids: string[]) {
  return apiRequest<{ deleted: number }>(`/draws/${drawId}/tickets/bulk-delete`, {
    method: 'POST',
    bodyJson: { ids },
  })
}

/** Elimina tutta la tiratura dell'estrazione, a prescindere dai filtri attivi. */
export function deleteAllDrawTickets(drawId: string) {
  return apiRequest<{ deleted: number }>(`/draws/${drawId}/tickets`, { method: 'DELETE' })
}

export function updateDrawTicket(
  drawId: string,
  ticketId: string,
  input: { code?: string; inPlay?: boolean },
) {
  return apiRequest<{ item: DrawTicket }>(`/draws/${drawId}/tickets/${ticketId}`, {
    method: 'PATCH',
    bodyJson: input,
  })
}

export function deleteDrawTicket(drawId: string, ticketId: string) {
  return apiRequest<null>(`/draws/${drawId}/tickets/${ticketId}`, { method: 'DELETE' })
}

export function extractDrawTicket(drawId: string, scope: DrawScope = 'inPlay') {
  return apiRequest<{ item: TicketDraw; ticket: { id: string; code: string } }>(
    `/draws/${drawId}/draw`,
    { method: 'POST', bodyJson: { scope } },
  )
}

export function fetchDrawHistory(drawId: string) {
  return apiRequest<{ items: DrawHistoryEntry[] }>(`/draws/${drawId}/history`)
}

/** Segna come ritirato il premio dell'ultimo biglietto estratto: da qui in
 * poi le pagine pubbliche non mostrano più il codice. */
export function claimDrawnTicket(drawId: string) {
  return apiRequest<{ item: TicketDraw }>(`/draws/${drawId}/claim-drawn`, { method: 'POST' })
}

export function resetDraw(drawId: string) {
  return apiRequest<{ item: TicketDraw }>(`/draws/${drawId}/reset`, { method: 'POST' })
}

export type DrawRegistration = {
  status: 'registered' | 'already_in_play'
  alreadyInPlay: boolean
  item: { id: string; code: string }
}

/* Registrazione pubblica: ammette al sorteggio un biglietto gia' importato
   nell'estrazione attiva. Non crea biglietti. */
export function registerDrawTicket(code: string) {
  return apiRequest<DrawRegistration>('/draws/register', {
    method: 'POST',
    bodyJson: { code },
  })
}


/** QR pubblico della pagina /lotteria (usato dalla slideshow in fase registrazione). */
export function fetchLotteryQrCode() {
  return apiRequest<{ qrCode: string }>('/draws/lottery-qrcode')
}
