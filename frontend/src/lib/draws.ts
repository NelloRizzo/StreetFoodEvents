import { apiRequest } from './api'

export type DrawCounts = {
  total: number
  inPlay: number
  drawn: number
  available: number
}

export type TicketDraw = {
  id: string
  name: string
  date: string | null
  isActive: boolean
  drawnTicketId: string | null
  drawnTicketCode: string | null
  drawnAt: string | null
  counts: DrawCounts
  createdAt: string
}

export type ActiveDraw = {
  id: string
  name: string
  date: string | null
  drawnTicketCode: string | null
  drawnAt: string | null
  counts: DrawCounts
}

export type DrawTicket = {
  id: string
  code: string
  inPlay: boolean
  drawnAt: string | null
  createdAt: string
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
  input: { name?: string; date?: string | null; isActive?: boolean },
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

export function addDrawTickets(drawId: string, codes: string[], inPlay = true) {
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

export function extractDrawTicket(drawId: string) {
  return apiRequest<{ item: TicketDraw; ticket: { id: string; code: string } }>(
    `/draws/${drawId}/draw`,
    { method: 'POST' },
  )
}

export function resetDraw(drawId: string) {
  return apiRequest<{ item: TicketDraw }>(`/draws/${drawId}/reset`, { method: 'POST' })
}
