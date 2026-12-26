import { apiRequest } from './api'
import type { UploadedImage } from './upload'

export type Poi = {
  id: string
  eventId: string
  name: string
  description: string | null
  location: { type: string; coordinates: number[] }
  iconType: string | null
  iconImage: UploadedImage | null
  coverImage: UploadedImage | null
  gallery: UploadedImage[]
  createdAt: string
  updatedAt: string
}

export type PoiPayload = {
  eventId: string
  name: string
  description?: string | null
  location: { type: 'Point'; coordinates: [number, number] }
  iconType?: string | null
  iconImage?: UploadedImage | null
  coverImage?: UploadedImage | null
  gallery?: UploadedImage[]
}

export const POI_ICON_TYPES = [
  { value: 'toilet', label: 'Bagni' },
  { value: 'info', label: 'Info point' },
  { value: 'entrance', label: 'Ingresso' },
  { value: 'parking', label: 'Parcheggio' },
  { value: 'stage', label: 'Palco' },
  { value: 'food', label: 'Cibo' },
  { value: 'drink', label: 'Bevande' },
  { value: 'cassa', label: 'Cassa' },
  { value: 'bancomat', label: 'Bancomat' },
  { value: 'cinema', label: 'Cinema' },
  { value: 'relax', label: 'Area relax' },
  { value: 'ristoro', label: 'Ristoro' },
  { value: 'divertimento', label: 'Divertimento' },
  { value: 'other', label: 'Altro' },
] as const

export function poiIconLabel(iconType: string | null): string {
  return POI_ICON_TYPES.find((t) => t.value === iconType)?.label ?? 'Altro'
}

export function listPois(eventId: string) {
  return apiRequest<{ items: Poi[] }>(`/pois?eventId=${encodeURIComponent(eventId)}`)
}

export function createPoi(payload: PoiPayload) {
  return apiRequest<{ item: Poi }>('/pois', { method: 'POST', bodyJson: payload })
}

export function updatePoi(poiId: string, payload: Partial<PoiPayload>) {
  return apiRequest<{ item: Poi }>(`/pois/${poiId}`, { method: 'PATCH', bodyJson: payload })
}

export function deletePoi(poiId: string) {
  return apiRequest<void>(`/pois/${poiId}`, { method: 'DELETE' })
}
