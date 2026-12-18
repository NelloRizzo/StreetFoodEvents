import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Link } from 'react-router-dom'

import { useAuth } from '../features/auth/auth-context'
import { apiRequest } from '../lib/api'
import { publicAppPath } from '../lib/public-app-path'
import { fetchFavorites, createFavorite, deleteFavorite } from '../lib/favorites'
import { MONTH_LABELS, paginate, startYearMonth } from '../lib/list-nav'
import { type UploadedDocument, type UploadedImage } from '../lib/upload'
import { ImageUploader } from '../components/ImageUploader'
import { DocumentUploader } from '../components/DocumentUploader'
import { OverlayPanel } from '../components/OverlayPanel'
import { AliasManager } from '../components/AliasManager'
import { DateIndex, Pagination } from '../components/ListNavigator'
import { EVENT_TIMEZONES } from '../lib/timezones'
import { RichEditor } from '../components/RichEditor'
import { useItalianComuni, searchComuni, getProvinces, getProvinceName, getProvinceSigla } from '../lib/italian-comuni'
import { ConfirmModal } from '../components/ConfirmModal'
import { MapPicker } from '../components/MapPicker'
import type { ComuneEntry } from '../lib/italian-comuni'
import styles from './EventsPage.module.scss'

type EventItem = {
  id: string
  name: string
  location: {
    label: string
    addressLine1: string | null
    addressLine2: string | null
    city: string | null
    province: string | null
    region: string | null
    country: string | null
    postalCode: string | null
    coordinates: { type: string; coordinates: [number, number] } | null
    googleMapsUrl: string | null
  }
  startDate: string
  endDate: string
  currencyName: string
  exchangeRate: number
  timezone?: string
  participationFee: number | null
  deposit: number | null
  participationFeeDeadline: string | null
  depositDeadline: string | null
  adhesionDeadline: string | null
  adhesionEnabled: boolean
  url: string | null
  shortDescription: string | null
  longDescription: string | null
  coverImage: UploadedImage | null
  logo: UploadedImage | null
  regulationDocument: UploadedDocument | null
  gallery: UploadedImage[]
  themeBrand: string | null
  themeText: string | null
  themeSurface: string | null
  themeHighlight: string | null
  cashPaymentsEnabled: boolean
  unifiedCashierEnabled: boolean
  isPublic: boolean
  currencySymbol: UploadedImage | null
  feeBands: Array<{ maxAmount: number; feePercent: number; feeFlat: number }>
  denominations: Array<{ label: string; value: number; quantity: number }>
  categories: Array<{ label: string; sortOrder: number }>
  sponsors: EventSponsor[]
  createdAt: string
  updatedAt: string
}

/** Voce sponsor dell'evento: identica a `Event.sponsors` lato API. */
export type EventSponsor = {
  name: string
  logo: UploadedImage
  url: string | null
  tier: 'main' | 'sponsor' | 'partner'
  enabled: boolean
  sortOrder: number
}

type EventFormData = {
  name: string
  locationLabel: string
  addressLine1: string
  addressLine2: string
  city: string
  province: string
  region: string
  country: string
  postalCode: string
  latitude: string
  longitude: string
  googleMapsUrl: string
  startDate: string
  endDate: string
  currencyName: string
  exchangeRate: string
  timezone: string
  participationFee: string
  deposit: string
  participationFeeDeadline: string
  depositDeadline: string
  adhesionDeadline: string
  adhesionEnabled: boolean
  url: string
  shortDescription: string
  longDescription: string
  coverImage: UploadedImage | null
  logo: UploadedImage | null
  regulationDocument: UploadedDocument | null
  gallery: UploadedImage[]
  themeBrand: string
  themeText: string
  themeSurface: string
  themeHighlight: string
  cashPaymentsEnabled: boolean
  unifiedCashierEnabled: boolean
  isPublic: boolean
  currencySymbol: UploadedImage | null
  feeBands: Array<{ maxAmount: string; feePercent: string; feeFlat: string }>
  denominations: Array<{ label: string; value: string; quantity: string }>
  sponsors: EventSponsor[]
}

const emptyForm: EventFormData = {
  name: '',
  locationLabel: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  province: '',
  region: '',
  country: 'ITA',
  postalCode: '',
  latitude: '',
  longitude: '',
  googleMapsUrl: '',
  startDate: '',
  endDate: '',
  currencyName: '',
  exchangeRate: '1',
  timezone: 'Europe/Rome',
  participationFee: '',
  deposit: '',
  participationFeeDeadline: '',
  depositDeadline: '',
  adhesionDeadline: '',
  adhesionEnabled: false,
  url: '',
  shortDescription: '',
  longDescription: '',
  coverImage: null,
  logo: null,
  regulationDocument: null,
  gallery: [],
  themeBrand: '',
  themeText: '',
  themeSurface: '',
  themeHighlight: '',
  cashPaymentsEnabled: true,
  unifiedCashierEnabled: false,
  isPublic: true,
  currencySymbol: null,
  feeBands: [],
  denominations: [],
  sponsors: [],
}

type StandItem = {
  id: string
  name: string
  eventIds: string[]
  locations?: Array<{ eventId: string; location: unknown }>
}

/**
 * Equivalente in euro di un valore espresso in crediti.
 *
 * `Event.exchangeRate` è "quante unità di moneta evento valgono 1 €", quindi
 * crediti → euro è una divisione (è la stessa formula della liquidazione:
 * `euroAmount = count * value / exchangeRate`). Serve a mostrare accanto al
 * campo la cifra in euro, così l'operatore non deve fare il conto a mente e
 * l'etichetta del campo può stare in crediti senza ingannare nessuno.
 */
function fmtEuroHint(credits: string, exchangeRate: string): string {
  const value = Number(credits)
  const rate = Number(exchangeRate)
  if (!Number.isFinite(value) || !Number.isFinite(rate) || rate <= 0) return '—'
  return `${(value / rate).toFixed(2).replace('.', ',')} €`
}

function ThemeColorFields({
  form,
  setForm,
}: {
  form: EventFormData
  setForm: Dispatch<SetStateAction<EventFormData>>
}) {
  // Local state per non far ri-renderizzare il genitore durante il drag del color picker
  const [themeBrand, setThemeBrand] = useState(form.themeBrand)
  const [themeText, setThemeText] = useState(form.themeText)
  const [themeSurface, setThemeSurface] = useState(form.themeSurface)
  const [themeHighlight, setThemeHighlight] = useState(form.themeHighlight)

  const commit = (field: keyof EventFormData, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>Tema personalizzato</legend>
      <p className={styles.fieldHint}>Lascia vuoto per usare il tema stagionale di default.</p>
      <div className={styles.themeGrid}>
        <div className={styles.field}>
          <label htmlFor="ev-theme-brand">Colore principale</label>
          <div className={styles.colorRow}>
            <input id="ev-theme-brand" type="color" value={themeBrand || '#bf5a2a'} onChange={(e) => setThemeBrand(e.target.value)} onBlur={(e) => commit('themeBrand', e.target.value === '#bf5a2a' ? '' : e.target.value)} />
            <input value={themeBrand} onChange={(e) => setThemeBrand(e.target.value)} onBlur={(e) => commit('themeBrand', e.target.value)} placeholder="#bf5a2a" />
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor="ev-theme-text">Colore testo</label>
          <div className={styles.colorRow}>
            <input id="ev-theme-text" type="color" value={themeText || '#14261f'} onChange={(e) => setThemeText(e.target.value)} onBlur={(e) => commit('themeText', e.target.value === '#14261f' ? '' : e.target.value)} />
            <input value={themeText} onChange={(e) => setThemeText(e.target.value)} onBlur={(e) => commit('themeText', e.target.value)} placeholder="#14261f" />
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor="ev-theme-surface">Colore sfondo</label>
          <div className={styles.colorRow}>
            <input id="ev-theme-surface" type="color" value={themeSurface || '#f7f2e8'} onChange={(e) => setThemeSurface(e.target.value)} onBlur={(e) => commit('themeSurface', e.target.value === '#f7f2e8' ? '' : e.target.value)} />
            <input value={themeSurface} onChange={(e) => setThemeSurface(e.target.value)} onBlur={(e) => commit('themeSurface', e.target.value)} placeholder="#f7f2e8" />
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor="ev-theme-highlight">Colore accento</label>
          <div className={styles.colorRow}>
            <input id="ev-theme-highlight" type="color" value={themeHighlight || '#f4c978'} onChange={(e) => setThemeHighlight(e.target.value)} onBlur={(e) => commit('themeHighlight', e.target.value === '#f4c978' ? '' : e.target.value)} />
            <input value={themeHighlight} onChange={(e) => setThemeHighlight(e.target.value)} onBlur={(e) => commit('themeHighlight', e.target.value)} placeholder="#f4c978" />
          </div>
        </div>
      </div>
    </fieldset>
  )
}

export function EventsPage() {
  const { user } = useAuth()
  const [events, setEvents] = useState<EventItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<EventFormData>(emptyForm)
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set())
  const [favMap, setFavMap] = useState<Map<string, string>>(new Map())
  /* Paginazione e navigazione per data client-side: /events torna l'intera
     lista, non ha paginazione lato server. */
  const [page, setPage] = useState(1)
  const [year, setYear] = useState<number | null>(null)
  const [month, setMonth] = useState<number | null>(null)
  const [standList, setStandList] = useState<StandItem[]>([])
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null)
  const [savingStands, setSavingStands] = useState<Set<string>>(new Set())
  const [urlEditMode, setUrlEditMode] = useState(false)
  const [alertMsg, setAlertMsg] = useState<string | null>(null)
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
  const [duplicateSource, setDuplicateSource] = useState<EventItem | null>(null)
  const [dupForm, setDupForm] = useState({ name: '', startDate: '', endDate: '', isPublic: false })
  const [isDuplicating, setIsDuplicating] = useState(false)
  const comuni = useItalianComuni()
  const [cityQuery, setCityQuery] = useState('')
  const [citySuggestions, setCitySuggestions] = useState<ComuneEntry[]>([])
  const [showCitySuggestions, setShowCitySuggestions] = useState(false)
  const [cityFocused, setCityFocused] = useState(false)
  const selectingSuggestion = useRef(false)
  const mountedRef = useRef(true)

  const autoGeneratedUrl = useMemo(() => {
    if (form.latitude && form.longitude) {
      return `https://www.google.com/maps/?q=${form.latitude},${form.longitude}`
    }
    if (form.addressLine1.trim()) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.addressLine1)}`
    }
    if (form.city.trim()) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.city)}`
    }
    return ''
  }, [form.addressLine1, form.latitude, form.longitude, form.city])

  const handleCityQueryChange = (value: string) => {
    setCityQuery(value)
    setForm((prev) => ({ ...prev, city: value }))
    if (!comuni.isLoaded) return
    const suggestions = searchComuni(value, comuni.selectedRegion || undefined, comuni.selectedProvince || undefined)
    setCitySuggestions(suggestions)
    setShowCitySuggestions(true)
  }

  const handleCitySelect = (entry: ComuneEntry) => {
    setForm((prev) => ({
      ...prev,
      city: entry.name,
      province: entry.province,
      region: entry.region,
    }))
    comuni.setRegionAndProvince(entry.region, entry.province)
    setCityQuery(entry.name)
    setShowCitySuggestions(false)
    setCitySuggestions([])
  }

  const handleRegionChange = (region: string) => {
    comuni.setSelectedRegion(region)
    setForm((prev) => ({
      ...prev,
      region,
      province: '',
      city: '',
    }))
    setCityQuery('')
    setCitySuggestions([])
  }

  const handleProvinceChange = (province: string) => {
    comuni.setSelectedProvince(province)
    setForm((prev) => ({
      ...prev,
      province,
      city: '',
    }))
    setCityQuery('')
    setCitySuggestions([])
  }

  const fetchEvents = async () => {
    try {
      const data = await apiRequest<{ items: EventItem[] }>('/events')
      if (!mountedRef.current) return
      let items = data.items
      if (user?.isPlatformAdmin === false && user?.adminEventIds && user.adminEventIds.length > 0) {
        items = items.filter((ev) => user.adminEventIds!.includes(ev.id))
      }
      setEvents(items)
    } catch { /* not required */ }
    finally {
      if (mountedRef.current) setIsLoading(false)
    }
  }

  const fetchFavs = async () => {
    try {
      const data = await fetchFavorites()
      const ids = new Set<string>()
      const map = new Map<string, string>()
      for (const fav of data.items) {
        if (fav.event) {
          ids.add(fav.event.id)
          map.set(fav.event.id, fav.id)
        }
      }
      setFavoriteIds(ids)
      setFavMap(map)
    } catch { /* not required */ }
  }

  const fetchStands = async () => {
    try {
      const data = await apiRequest<{ items: StandItem[] }>('/stands')
      setStandList(data.items)
    } catch { /* not required */ }
  }

  useEffect(() => {
    mountedRef.current = true
    fetchEvents()
    fetchFavs()
    fetchStands()
    return () => { mountedRef.current = false }
  }, [])

  /* Anno e mese si leggono dall'ISO come stringa (lo stesso prefisso che
     mostrano la card e il form): nessun fuso orario puo' spostare la data
     di un giorno rispetto a cio' che l'operatore legge. */
  const years = useMemo(() => {
    const set = new Set<number>()
    for (const ev of events) {
      const ym = startYearMonth(ev.startDate)
      if (ym) set.add(ym.year)
    }
    /* Decrescente: e' l'ordine con cui il server restituisce le liste
       amministrative (edizioni piu' recenti in testa). */
    return [...set].sort((a, b) => b - a)
  }, [events])

  /* Se l'anno selezionato non esiste piu' (cancellazione, cambio lista)
     il filtro si spegne da solo: restare attivo ma non piu' selezionabile
     nasconderebbe tutti gli eventi dietro un filtro invisibile. */
  const activeYear = year !== null && years.includes(year) ? year : null

  const months = useMemo(() => {
    if (activeYear === null) return []
    const set = new Set<number>()
    for (const ev of events) {
      const ym = startYearMonth(ev.startDate)
      if (ym && ym.year === activeYear) set.add(ym.month)
    }
    return [...set].sort((a, b) => a - b)
  }, [events, activeYear])

  const activeMonth = activeYear !== null && month !== null && months.includes(month) ? month : null

  const filtered = useMemo(
    () =>
      events.filter((ev) => {
        if (activeYear === null) return true
        const ym = startYearMonth(ev.startDate)
        /* Senza data leggibile l'evento non puo' essere attribuito a un
           periodo: da un filtro data attivo esce, ma resta visibile col
           filtro disattivo. */
        if (!ym) return false
        if (ym.year !== activeYear) return false
        if (activeMonth !== null && ym.month !== activeMonth) return false
        return true
      }),
    [events, activeYear, activeMonth]
  )

  /* Si renderizza `view.page` e non la state: dopo un filtro piu' stretto
     o una cancellazione la state puo' superare totalPages e la lista
     diventerebbe vuota a fronte di eventi presenti. */
  const view = paginate(filtered, page)

  /* Cambiare anno azzera il mese: il mese e' relativo all'anno scelto e
     un mese dell'anno precedente resterebbe attivo senza comparire fra i
     chip — un filtro che nessuno vede. */
  const handleYear = (next: number | null) => {
    if (next !== year) setMonth(null)
    setYear(next)
    setPage(1)
  }

  const handleMonth = (next: number | null) => {
    setMonth(next)
    setPage(1)
  }

  const toggleFavorite = async (eventId: string) => {
    if (favoriteIds.has(eventId)) {
      const favId = favMap.get(eventId)
      if (favId) {
        await deleteFavorite(favId)
        setFavoriteIds((prev) => { const next = new Set(prev); next.delete(eventId); return next })
        setFavMap((prev) => { const next = new Map(prev); next.delete(eventId); return next })
      }
    } else {
      const data = await createFavorite({ eventId })
      setFavoriteIds((prev) => { const next = new Set(prev); next.add(eventId); return next })
      setFavMap((prev) => { const next = new Map(prev); next.set(eventId, data.item.id); return next })
    }
  }

  const handleToggleStand = async (standId: string, eventId: string, currentlyLinked: boolean) => {
    setSavingStands((prev) => { const next = new Set(prev); next.add(standId); return next })
    try {
      const stand = standList.find((s) => s.id === standId)
      if (!stand) return
      const newEventIds = currentlyLinked
        ? stand.eventIds.filter((id) => id !== eventId)
        : [...stand.eventIds, eventId]

      const body: Record<string, unknown> = { eventIds: newEventIds }

      // Sync locations when adding an event
      if (!currentlyLinked) {
        const locations = [...(stand.locations ?? [])]
        if (!locations.some((l) => l.eventId === eventId)) {
          locations.push({ eventId, location: null })
        }
        body.locations = locations
      }

      await apiRequest(`/stands/${standId}`, {
        method: 'PATCH',
        bodyJson: body,
      })
      setStandList((prev) =>
        prev.map((s) => (s.id === standId ? { ...s, eventIds: newEventIds } : s))
      )
    } catch { /* not required */ }
    finally {
      setSavingStands((prev) => { const next = new Set(prev); next.delete(standId); return next })
    }
  }

  const openCreate = () => {
    setForm({ ...emptyForm, country: 'ITA' })
    setEditingId(null)
    setUrlEditMode(false)
    setShowForm(true)
    comuni.reset()
    setCityQuery('')
    setCitySuggestions([])
    setShowCitySuggestions(false)
  }

  const normalizeCountry = (c: string | null | undefined): string => {
    if (!c) return 'ITA'
    const upper = c.toUpperCase().trim()
    if (upper === 'ITALIA' || upper === 'ITALY' || upper === 'IT') return 'ITA'
    return c
  }

  const openEdit = (ev: EventItem) => {
    setUrlEditMode(false)
    setForm({
      name: ev.name,
      locationLabel: ev.location.label,
      addressLine1: ev.location.addressLine1 ?? '',
      addressLine2: ev.location.addressLine2 ?? '',
      city: ev.location.city ?? '',
      province: getProvinceSigla(ev.location.province ?? '') || ev.location.province || '',
      region: ev.location.region ?? '',
      country: normalizeCountry(ev.location.country),
      postalCode: ev.location.postalCode ?? '',
      latitude: ev.location.coordinates ? String(ev.location.coordinates.coordinates[1] ?? '') : '',
      longitude: ev.location.coordinates ? String(ev.location.coordinates.coordinates[0] ?? '') : '',
      googleMapsUrl: ev.location.googleMapsUrl ?? '',
      startDate: ev.startDate.slice(0, 10),
      endDate: ev.endDate.slice(0, 10),
      currencyName: ev.currencyName,
      exchangeRate: String(ev.exchangeRate ?? 1),
    timezone: ev.timezone ?? 'Europe/Rome',
      participationFee: ev.participationFee != null ? String(ev.participationFee) : '',
      deposit: ev.deposit != null ? String(ev.deposit) : '',
      participationFeeDeadline: ev.participationFeeDeadline ? ev.participationFeeDeadline.slice(0, 10) : '',
      depositDeadline: ev.depositDeadline ? ev.depositDeadline.slice(0, 10) : '',
      adhesionDeadline: ev.adhesionDeadline ? ev.adhesionDeadline.slice(0, 10) : '',
      adhesionEnabled: ev.adhesionEnabled ?? false,
      url: ev.url ?? '',
      shortDescription: ev.shortDescription ?? '',
      longDescription: ev.longDescription ?? '',
      coverImage: ev.coverImage,
      logo: ev.logo,
      regulationDocument: ev.regulationDocument,
      gallery: ev.gallery,
      themeBrand: ev.themeBrand ?? '',
      themeText: ev.themeText ?? '',
      themeSurface: ev.themeSurface ?? '',
      themeHighlight: ev.themeHighlight ?? '',
      cashPaymentsEnabled: ev.cashPaymentsEnabled,
      unifiedCashierEnabled: ev.unifiedCashierEnabled,
      isPublic: ev.isPublic,
      currencySymbol: ev.currencySymbol ?? null,
      feeBands: (ev.feeBands ?? []).map((fb) => ({
        maxAmount: fb.maxAmount > 0 ? String(fb.maxAmount) : '',
        feePercent: String(fb.feePercent),
        feeFlat: String(fb.feeFlat),
      })),
      denominations: (ev.denominations ?? []).map((d) => ({
        label: d.label,
        value: String(d.value),
        quantity: String(d.quantity),
      })),
      sponsors: (ev.sponsors ?? []).map((s) => ({
        name: s.name,
        logo: s.logo,
        url: s.url ?? null,
        tier: s.tier ?? 'sponsor',
        enabled: s.enabled !== false,
        sortOrder: s.sortOrder ?? 0,
      })),
    })
    setEditingId(ev.id)
    setShowForm(true)
    setCityQuery(ev.location.city ?? '')
    setCitySuggestions([])
    setShowCitySuggestions(false)
    if (ev.location.region && ev.location.province) {
      comuni.setRegionAndProvince(ev.location.region, ev.location.province)
    } else if (ev.location.region) {
      comuni.setSelectedRegion(ev.location.region)
    }
  }

  const handleSubmit = async () => {
    const untethered = form.feeBands.filter(
      (fb) => !fb.maxAmount.trim() || Number(fb.maxAmount) === 0
    )
    if (untethered.length > 1) {
      setAlertMsg('È consentita al massimo una fascia commissione senza tetto (incassi oltre l\'ultimo tetto).')
      return
    }
    const bodyJson = {
      name: form.name,
      location: {
        label: form.locationLabel,
        addressLine1: form.addressLine1 || null,
        addressLine2: form.addressLine2 || null,
        city: form.city || null,
        province: form.province || null,
        region: form.region || null,
        country: form.country || null,
        postalCode: form.postalCode || null,
        coordinates: form.latitude && form.longitude
          ? {
              type: 'Point',
              coordinates: [
                Number(form.longitude),
                Number(form.latitude),
              ],
            }
          : null,
        googleMapsUrl: form.googleMapsUrl || autoGeneratedUrl || null,
      },
      startDate: form.startDate,
      endDate: form.endDate,
      currencyName: form.currencyName,
      exchangeRate: form.exchangeRate ? Number(form.exchangeRate) : 1,
    timezone: form.timezone,
      participationFee: form.participationFee ? Number(form.participationFee) : null,
      deposit: form.deposit ? Number(form.deposit) : null,
      participationFeeDeadline: form.participationFeeDeadline ? new Date(form.participationFeeDeadline).toISOString() : null,
      depositDeadline: form.depositDeadline ? new Date(form.depositDeadline).toISOString() : null,
      adhesionDeadline: form.adhesionDeadline ? new Date(form.adhesionDeadline).toISOString() : null,
      adhesionEnabled: form.adhesionEnabled,
      url: form.url || null,
      shortDescription: form.shortDescription || null,
      longDescription: form.longDescription || null,
      coverImage: form.coverImage,
      logo: form.logo,
      regulationDocument: form.regulationDocument,
      gallery: form.gallery,
      themeBrand: form.themeBrand || null,
      themeText: form.themeText || null,
      themeSurface: form.themeSurface || null,
      themeHighlight: form.themeHighlight || null,
      cashPaymentsEnabled: form.cashPaymentsEnabled,
      unifiedCashierEnabled: form.unifiedCashierEnabled,
      isPublic: form.isPublic,
      currencySymbol: form.currencySymbol,
      feeBands: form.feeBands.map((fb) => ({
        maxAmount: fb.maxAmount ? Number(fb.maxAmount) : 0,
        feePercent: fb.feePercent ? Number(fb.feePercent) : 0,
        feeFlat: fb.feeFlat ? Number(fb.feeFlat) : 0,
      })),
      denominations: form.denominations.map((d) => ({
        label: d.label,
        value: d.value ? Number(d.value) : 0,
        quantity: d.quantity ? Number(d.quantity) : 0,
      })),
      // Senza logo la voce non ha senso: il backend la rifiuterebbe.
      sponsors: form.sponsors.filter((s) => s.name.trim() && s.logo),
    }

    if (editingId) {
      const data = await apiRequest<{ item: EventItem; adhesionFormStale?: boolean }>(`/events/${editingId}`, {
        method: 'PATCH',
        bodyJson,
      })

      if (data.adhesionFormStale) {
        setAlertMsg(
          'L\u2019evento è stato modificato: il modulo di adesione potrebbe risultare obsoleto. Rigeneralo dalla relativa pagina di gestione.'
        )
      }
    } else {
      await apiRequest('/events', {
        method: 'POST',
        bodyJson,
      })
    }

    setShowForm(false)
    setEditingId(null)
    setForm(emptyForm)
    await fetchEvents()
  }

  const handleDelete = async () => {
    if (!deleteConfirmId) return
    const id = deleteConfirmId
    setDeleteConfirmId(null)
    try {
      await apiRequest(`/events/${id}`, { method: 'DELETE' })
      if (mountedRef.current) await fetchEvents()
    } catch { /* not required */ }
  }

  const fillFromNominatim = async (lat: string, lng: string) => {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&addressdetails=1&accept-language=it`
      )
      if (!res.ok) return
      const data = await res.json()
      if (!data?.address) return

      const a = data.address
      const fullProvince = (a.county || a.state || '')
        .replace(/^Provincia\s+(di|dell'|della|del)\s+/i, '')
        .replace(/^Città\s+Metropolitana\s+(di|dell'|della|del)\s+/i, '')
        .replace(/^Libero\s+Consorzio\s+Comunale\s+(di|dell'|della|del)\s+/i, '')
        .trim()
      setForm((prev) => ({
        ...prev,
        city: a.city || a.town || a.village || a.municipality || prev.city,
        province: getProvinceSigla(fullProvince) || fullProvince || prev.province,
        region: a.region || prev.region,
        country: a.country || prev.country,
        postalCode: a.postcode || prev.postalCode,
      }))
    } catch {
      // Nominatim fallito — lat/lng già inserite
    }
  }

  const handleGeolocate = () => {
    if (!navigator.geolocation) {
      setAlertMsg('Geolocalizzazione non supportata dal browser.')
      return
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = String(pos.coords.latitude)
        const lng = String(pos.coords.longitude)
        setForm((prev) => ({
          ...prev,
          latitude: lat,
          longitude: lng,
        }))
        fillFromNominatim(lat, lng)
      },
      (err) => {
        setAlertMsg(`Impossibile rilevare la posizione: ${err.message}`)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('it-IT')

  const plusOneYear = (iso: string) => {
    const d = new Date(iso)
    d.setFullYear(d.getFullYear() + 1)
    return d.toISOString().slice(0, 10)
  }

  const openDuplicate = (ev: EventItem) => {
    setShowForm(false)
    setDuplicateSource(ev)
    setDupForm({
      name: `${ev.name} (copia)`,
      startDate: plusOneYear(ev.startDate),
      endDate: plusOneYear(ev.endDate),
      isPublic: false,
    })
  }

  const handleDuplicate = async () => {
    if (!duplicateSource) return
    setIsDuplicating(true)
    try {
      await apiRequest<{ item: EventItem }>(`/events/${duplicateSource.id}/duplicate`, {
        method: 'POST',
        bodyJson: {
          name: dupForm.name,
          startDate: dupForm.startDate,
          endDate: dupForm.endDate,
          isPublic: dupForm.isPublic,
        },
      })
      setDuplicateSource(null)
      await fetchEvents()
      setAlertMsg('Evento duplicato: stand collegati, menu, categorie e POI sono stati copiati nella nuova edizione.')
    } catch {
      setAlertMsg('Impossibile duplicare l\'evento. Riprova.')
    } finally {
      setIsDuplicating(false)
    }
  }

  if (isLoading) return null

  return (
    <div className={styles.page}>
      <div className="page-shell">
        <div className={styles.header}>
          <div>
            <span className="eyebrow">Gestione</span>
            <h1 className={styles.title}>Eventi</h1>
          </div>
          <button className={styles.primaryBtn} onClick={openCreate}>
            Nuovo evento
          </button>
        </div>

        {showForm && (
          /* Drawer laterale: il form ha 11 fieldset e incolonnato in testa alla
             pagina spingeva la lista eventi fuori dallo schermo. Qui il
             contenuto scorre e i pulsanti restano fissi in fondo. I pulsanti
             sono nel footer, fuori dal <form>: per inviarli si usa
             l'attributo HTML form=, che mantiene valido anche l'invio con
             Invio dentro un campo. */
          <OverlayPanel
            open
            placement="right"
            title={editingId ? `Modifica: ${form.name || 'evento'}` : 'Nuovo evento'}
            onClose={() => setShowForm(false)}
            footer={
              <div className={styles.formActions}>
                <button type="submit" form="event-form" className={styles.primaryBtn}>
                  {editingId ? 'Salva modifiche' : 'Crea evento'}
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={() => setShowForm(false)}>
                  Annulla
                </button>
              </div>
            }
          >
          <form id="event-form" className={`${styles.form} ${styles.formFlush}`} onSubmit={(e) => { e.preventDefault(); handleSubmit() }}>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Informazioni base</legend>
              <div className={styles.field}>
                <label htmlFor="ev-name">Nome *</label>
                <input id="ev-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </div>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="ev-start">Data inizio *</label>
                  <input id="ev-start" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required />
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-end">Data fine *</label>
                  <input id="ev-end" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required />
                </div>
              </div>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="ev-currency">Nome moneta evento <em>(solo se moneta personalizzata)</em></label>
                  <input id="ev-currency" value={form.currencyName} onChange={(e) => setForm({ ...form, currencyName: e.target.value })} placeholder="es. StreetCoin · lascia vuoto per €" />
                  <span className={styles.fieldHint}>Vuoto = pagamenti in euro.</span>
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-rate">Tasso di cambio (1 € = X moneta)</label>
                  <input id="ev-rate" type="number" min="0.01" step="0.01" value={form.exchangeRate} onChange={(e) => setForm({ ...form, exchangeRate: e.target.value })} placeholder="1" />
                </div>
              </div>
<div className={styles.field}>
                  <label htmlFor="ev-timezone">Fuso orario</label>
                  <select
                    id="ev-timezone"
                    value={form.timezone}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                  >
                    {EVENT_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </select>
                  <span className={styles.fieldHint}>
                    Serve a tutto cio&apos; che dipende dall&apos;ora locale: per esempio il
                    badge &laquo;Nottefondista&raquo;, che viene assegnato quando si ordina
                    dopo le 22. Qui compaiono i fusi europei e nord-americani piu&apos; usati;
                    il backend accetta comunque qualunque fuso IANA valido.
                  </span>
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-url">Sito ufficiale</label>
                <input id="ev-url" type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://..." />
              </div>
              <div className={styles.checkField}>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={form.cashPaymentsEnabled}
                    onChange={(e) => setForm({ ...form, cashPaymentsEnabled: e.target.checked })}
                  />
                  <span>Pagamenti in contanti abilitati</span>
                </label>
                <p className={styles.fieldHint}>
                  Se disabilitato, tutti i pagamenti dovranno avvenire tramite crediti evento.
                </p>
              </div>
              <div className={styles.checkField}>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={form.unifiedCashierEnabled}
                    onChange={(e) => setForm({ ...form, unifiedCashierEnabled: e.target.checked })}
                  />
                  <span>Evento con cassa unica</span>
                </label>
                <p className={styles.fieldHint}>
                  Se abilitato, gli stand non avranno cassa propria: tutti gli ordini passano dalla cassa unica dell'evento.
                </p>
              </div>
              <div className={styles.checkField}>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={form.isPublic}
                    onChange={(e) => setForm({ ...form, isPublic: e.target.checked })}
                  />
                  <span>Visibile nella parte pubblica</span>
                </label>
                <p className={styles.fieldHint}>
                  Se disabilitato, l'evento non apparirà nella home, nel menu Eventi e nel dashboard utente,
                  ma resterà gestibile dagli operatori autorizzati.
                </p>
              </div>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Luogo</legend>
              <div className={styles.field}>
                <label htmlFor="ev-loc-label">Etichetta *</label>
                <input id="ev-loc-label" value={form.locationLabel} onChange={(e) => setForm({ ...form, locationLabel: e.target.value })} placeholder="es. Piazza Centrale" required />
              </div>
              <div className={styles.field}>
                <label htmlFor="ev-addr1">Indirizzo</label>
                <input id="ev-addr1" value={form.addressLine1} onChange={(e) => setForm({ ...form, addressLine1: e.target.value })} />
              </div>
              <div className={styles.field}>
                <label htmlFor="ev-addr2">Indirizzo (riga 2)</label>
                <input id="ev-addr2" value={form.addressLine2} onChange={(e) => setForm({ ...form, addressLine2: e.target.value })} />
              </div>
              <div className={styles.fieldRow}>
                <div className={styles.field} style={{ maxWidth: '8rem' }}>
                  <label htmlFor="ev-country">Paese</label>
                  <input id="ev-country" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} maxLength={3} />
                </div>
              </div>

              {comuni.isLoaded ? (
                <>
                  <div className={styles.fieldRow}>
                    <div className={styles.field}>
                      <label htmlFor="ev-region">Regione</label>
                      <select
                        id="ev-region"
                        value={form.region}
                        onChange={(e) => handleRegionChange(e.target.value)}
                        disabled={form.country !== 'ITA'}
                      >
                        <option value="">— Seleziona —</option>
                        {comuni.regions.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>
                    <div className={styles.field}>
                      <label htmlFor="ev-province">Provincia</label>
                      <select
                        id="ev-province"
                        value={form.province}
                        onChange={(e) => handleProvinceChange(e.target.value)}
                        disabled={form.country !== 'ITA' || !form.region}
                      >
                        <option value="">— Seleziona —</option>
                        {getProvinces(form.region).map((p) => (
                          <option key={p} value={p}>{getProvinceName(p)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className={styles.field} style={{ position: 'relative' }}>
                    <label htmlFor="ev-city">Città</label>
                    <input
                      id="ev-city"
                      value={cityQuery}
                      onChange={(e) => handleCityQueryChange(e.target.value)}
                      onFocus={() => { setCityFocused(true); if (citySuggestions.length) setShowCitySuggestions(true) }}
                      onBlur={() => setTimeout(() => {
                        setCityFocused(false)
                        setShowCitySuggestions(false)
                        if (selectingSuggestion.current) { selectingSuggestion.current = false; return }
                        if (!comuni.isLoaded || !cityQuery) return
                        if (cityQuery === form.city) return
                        const matches = searchComuni(cityQuery, comuni.selectedRegion || undefined, comuni.selectedProvince || undefined)
                        const exact = matches.find((m) => m.name.toLowerCase() === cityQuery.toLowerCase())
                        if (exact) handleCitySelect(exact)
                      }, 200)}
                      placeholder="Digita per cercare un comune..."
                      disabled={form.country !== 'ITA'}
                    />
                    {showCitySuggestions && cityFocused && citySuggestions.length > 0 && (
                      <ul style={{
                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10,
                        background: '#fff', border: '1px solid #ccc', borderRadius: '4px',
                        maxHeight: '200px', overflowY: 'auto', listStyle: 'none',
                        margin: '2px 0 0', padding: '4px 0',
                      }}>
                        {citySuggestions.map((entry) => (
                          <li
                            key={`${entry.name}-${entry.province}`}
                            onMouseDown={() => { selectingSuggestion.current = true; handleCitySelect(entry) }}
                            style={{
                              padding: '6px 12px', cursor: 'pointer',
                              display: 'flex', justifyContent: 'space-between', gap: '1rem',
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = '#f0f0f0')}
                            onMouseLeave={(e) => (e.currentTarget.style.background = '')}
                          >
                            <span>{entry.name}</span>
                            <span style={{ color: '#888', fontSize: '0.85rem' }}>
                               {getProvinceName(entry.province)} ({entry.region})
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              ) : (
                <div className={styles.fieldRow}>
                  <div className={styles.field}>
                    <label htmlFor="ev-city">Città</label>
                    <input id="ev-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="ev-province">Provincia</label>
                    <input id="ev-province" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} />
                  </div>
                </div>
              )}
              <div className={styles.field}>
                <label htmlFor="ev-postal">CAP</label>
                <input id="ev-postal" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} />
              </div>
              <div className={styles.field}>
                <label>Posizione</label>
                <MapPicker
                  lat={form.latitude}
                  lng={form.longitude}
                  onChange={(lat, lng) => setForm((prev) => ({ ...prev, latitude: lat, longitude: lng }))}
                  height="200px"
                />
                <button type="button" className={styles.secondaryBtn} onClick={handleGeolocate} style={{ fontSize: '0.85rem', padding: '0.4rem 0.75rem', marginTop: '0.35rem' }}>
                  📍 Rileva posizione
                </button>
              </div>
              <div className={styles.field}>
                <label htmlFor="ev-maps">URL Google Maps</label>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    id="ev-maps"
                    value={form.googleMapsUrl}
                    readOnly={!urlEditMode}
                    onChange={(e) => setForm({ ...form, googleMapsUrl: e.target.value })}
                    style={{ flex: 1 }}
                  />
                  {urlEditMode ? (
                    <>
                      <button type="button" className={styles.textBtn} onClick={() => { setForm({ ...form, googleMapsUrl: autoGeneratedUrl }) }}>
                        🔁 Rigenera
                      </button>
                      <button type="button" className={styles.textBtn} onClick={() => setUrlEditMode(false)}>
                        ✅ Fine modifica
                      </button>
                    </>
                  ) : (
                    <button type="button" className={styles.textBtn} onClick={() => setUrlEditMode(true)}>
                      ✏️ Modifica
                    </button>
                  )}
                  <a
                    href={form.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.textBtn}
                    style={{ textDecoration: 'none' }}
                    onClick={(e) => { if (!form.googleMapsUrl) e.preventDefault() }}
                  >
                    🗺️ Vedi su GMaps
                  </a>
                </div>
              </div>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Descrizione</legend>
              <div className={styles.field}>
                <label htmlFor="ev-short">Descrizione breve</label>
                <RichEditor
                  value={form.shortDescription}
                  onChange={(html) => setForm({ ...form, shortDescription: html })}
                  placeholder="Breve descrizione dell'evento..."
                  maxLength={500}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="ev-long">Descrizione lunga</label>
                <RichEditor
                  value={form.longDescription}
                  onChange={(html) => setForm({ ...form, longDescription: html })}
                  placeholder="Descrizione completa con formattazione..."
                />
              </div>
            </fieldset>

            <ThemeColorFields key={editingId ?? 'create'} form={form} setForm={setForm} />

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Immagini</legend>
              <ImageUploader
                mode="single"
                type="event"
                value={form.coverImage}
                onChange={(data) => setForm({ ...form, coverImage: data as UploadedImage | null })}
                label="Immagine di copertina"
              />
              <ImageUploader
                mode="single"
                type="event"
                value={form.logo}
                onChange={(data) => setForm({ ...form, logo: data as UploadedImage | null })}
                label="Logo"
              />
              <ImageUploader
                mode="multiple"
                type="event"
                value={form.gallery}
                onChange={(data) => setForm({ ...form, gallery: data as UploadedImage[] })}
                label="Galleria"
              />
              <DocumentUploader
                type="event"
                value={form.regulationDocument}
                onChange={(data) => setForm({ ...form, regulationDocument: data })}
                label="Regolamento della manifestazione (PDF, opzionale)"
              />
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Sponsor e partner</legend>
              <p className={styles.hint}>
                Gli sponsor compaiono sul <strong>volantino stampabile</strong> dell&apos;evento
                (<code>/events/{form.name ? 'ID-EVENTO' : ''}/flyer</code>), non sulle pagine web. Il livello
                decide il peso visivo: <strong>Main partner</strong> logo grande in testa, <strong>Sponsor</strong>{' '}
                a griglia, <strong>Partner</strong> in riga piccola. Puoi caricarli prima dell&apos;accordo e
                accenderli poi con la casella &quot;Mostra&quot;.
              </p>

              {form.sponsors.length === 0 && (
                <p className={styles.hint}>Nessuno sponsor configurato.</p>
              )}

              {form.sponsors.map((s, idx) => (
                <div key={idx} className={styles.sponsorRow}>
                  <div className={styles.sponsorLogoBox}>
                    <ImageUploader
                      mode="single"
                      type="event"
                      value={s.logo}
                      onChange={(data) => {
                        const next = [...form.sponsors]
                        next[idx] = { ...next[idx], logo: data as UploadedImage }
                        setForm({ ...form, sponsors: next })
                      }}
                      label="Logo"
                    />
                  </div>
                  <div className={styles.sponsorFields}>
                    <div className={styles.field}>
                      <label htmlFor={`sp-name-${idx}`}>Nome</label>
                      <input
                        id={`sp-name-${idx}`}
                        type="text"
                        value={s.name}
                        onChange={(e) => {
                          const next = [...form.sponsors]
                          next[idx] = { ...next[idx], name: e.target.value }
                          setForm({ ...form, sponsors: next })
                        }}
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor={`sp-url-${idx}`}>Sito (http/https)</label>
                      <input
                        id={`sp-url-${idx}`}
                        type="url"
                        placeholder="https://"
                        value={s.url ?? ''}
                        onChange={(e) => {
                          const next = [...form.sponsors]
                          next[idx] = { ...next[idx], url: e.target.value || null }
                          setForm({ ...form, sponsors: next })
                        }}
                      />
                    </div>
                    <div className={styles.field}>
                      <label htmlFor={`sp-tier-${idx}`}>Livello</label>
                      <select
                        id={`sp-tier-${idx}`}
                        value={s.tier}
                        onChange={(e) => {
                          const next = [...form.sponsors]
                          next[idx] = { ...next[idx], tier: e.target.value as EventSponsor['tier'] }
                          setForm({ ...form, sponsors: next })
                        }}
                      >
                        <option value="main">Main partner</option>
                        <option value="sponsor">Sponsor</option>
                        <option value="partner">Partner</option>
                      </select>
                    </div>
<label className={`${styles.checkLabel} ${styles.sponsorToggle}`}>
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) => {
                          const next = [...form.sponsors]
                          next[idx] = { ...next[idx], enabled: e.target.checked }
                          setForm({ ...form, sponsors: next })
                        }}
                      />
                      <span>Mostra sul volantino</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => setForm({ ...form, sponsors: form.sponsors.filter((_, i) => i !== idx) })}
                  >
                    Rimuovi
                  </button>
                </div>
              ))}

              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() =>
                  setForm({
                    ...form,
                    sponsors: [...form.sponsors, {
                      name: '',
                      logo: { url: '', publicId: '' } as UploadedImage,
                      url: null,
                      tier: 'sponsor',
                      enabled: true,
                      sortOrder: form.sponsors.length,
                    }]
                  })
                }
              >
                + Aggiungi sponsor
              </button>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Simbolo valuta</legend>
              <ImageUploader
                mode="single"
                type="event"
                value={form.currencySymbol}
                onChange={(data) => setForm({ ...form, currencySymbol: data as UploadedImage | null })}
                label="Icona moneta (opzionale)"
              />
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Fasce commissione</legend>
              <p className={styles.fieldHint}>
                Commissioni percentuali e fisse applicate alle liquidazioni stand in base all'importo lordo. Lascia vuoto per non applicare commissioni.
                Al massimo una fascia può essere senza tetto (&quot;Incassi non compresi nelle altre fasce&quot;): lascia vuoto il tetto di quell'unica fascia.
              </p>
              {form.feeBands.map((fb, idx) => (
                <div key={idx} className={styles.fieldRow}>
                  <div className={styles.field} style={{ flex: 1 }}>
                    <label>Importo massimo (EUR) — vuoto = senza tetto</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={fb.maxAmount}
                      onChange={(e) => {
                        const bands = [...form.feeBands]
                        bands[idx] = { ...bands[idx], maxAmount: e.target.value }
                        setForm({ ...form, feeBands: bands })
                      }}
                    />
                  </div>
                  <div className={styles.field} style={{ flex: 1 }}>
                    <label>Fee %</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={fb.feePercent}
                      onChange={(e) => {
                        const bands = [...form.feeBands]
                        bands[idx] = { ...bands[idx], feePercent: e.target.value }
                        setForm({ ...form, feeBands: bands })
                      }}
                    />
                  </div>
                  <div className={styles.field} style={{ flex: 1 }}>
                    <label>Fee fissa (EUR)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={fb.feeFlat}
                      onChange={(e) => {
                        const bands = [...form.feeBands]
                        bands[idx] = { ...bands[idx], feeFlat: e.target.value }
                        setForm({ ...form, feeBands: bands })
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.textBtn}
                    style={{ alignSelf: 'flex-end', marginBottom: '0.25rem' }}
                    onClick={() => setForm({ ...form, feeBands: form.feeBands.filter((_, i) => i !== idx) })}
                  >
                    Rimuovi
                  </button>
                </div>
              ))}
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setForm({ ...form, feeBands: [...form.feeBands, { maxAmount: '', feePercent: '', feeFlat: '' }] })}
              >
                + Aggiungi fascia
              </button>
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Tagli valuta</legend>
              <p className={styles.fieldHint}>
        Definisci i tagli di moneta fisica emessi per l'evento. Quantità fissa per taglio, usata
        per il riepilogo tagli in fase di liquidazione e per il confronto con i token emessi in
        Analisi vendite. I valori sono in <strong>crediti</strong>: l'equivalente in euro si calcola
        con il tasso di cambio dell'evento.
      </p>
              {form.denominations.map((d, idx) => (
                <div key={idx} className={styles.fieldRow}>
                  <div className={styles.field} style={{ flex: 2 }}>
                    <label>Etichetta</label>
                    <input
                      value={d.label}
                      onChange={(e) => {
                        const denoms = [...form.denominations]
                        denoms[idx] = { ...denoms[idx], label: e.target.value }
                        setForm({ ...form, denominations: denoms })
                      }}
                      placeholder="es. Fiches 10"
                    />
                  </div>
                  <div className={styles.field} style={{ flex: 1 }}>
                    {/* `value` e' il valore del taglio in CREDITI, non in euro:
                        lo conferma la liquidazione (`count * value` sono
                        crediti, l'euro e' `count * value / exchangeRate`).
                        Scrivere "EUR" qui faceva leggere male la configurazione
                        su un evento con tasso diverso da 1. */}
                    <label>Valore (crediti)</label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      title={`Crediti per ogni pezzo. Corrispondono ${fmtEuroHint(d.value, form.exchangeRate)} in euro.`}
                      value={d.value}
                      onChange={(e) => {
                        const denoms = [...form.denominations]
                        denoms[idx] = { ...denoms[idx], value: e.target.value }
                        setForm({ ...form, denominations: denoms })
                      }}
                    />
                  </div>
                  <div className={styles.field} style={{ flex: 1 }}>
                    <label>Quantità emessa</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={d.quantity}
                      onChange={(e) => {
                        const denoms = [...form.denominations]
                        denoms[idx] = { ...denoms[idx], quantity: e.target.value }
                        setForm({ ...form, denominations: denoms })
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.textBtn}
                    style={{ alignSelf: 'flex-end', marginBottom: '0.25rem' }}
                    onClick={() => setForm({ ...form, denominations: form.denominations.filter((_, i) => i !== idx) })}
                  >
                    Rimuovi
                  </button>
                </div>
              ))}
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setForm({ ...form, denominations: [...form.denominations, { label: '', value: '', quantity: '' }] })}
              >
                + Aggiungi taglio
              </button>
            </fieldset>

            {/* Gli alias sono gia' su modello e API da prima: era sparito
                solo questo pezzo di UI. Serve perche' l'export social dello
                stand propone il link breve, e senza questa pagina non c'era
                dove crearlo. */}
            {editingId && (
              <fieldset className={styles.fieldset}>
                <legend className={styles.legend}>Link brevi</legend>
                <p className={styles.fieldHint}>
                  Un nome breve per l&apos;evento: il link <code>/show/event/…</code>{' '}
                  porta alla stessa pagina. Da questo si ricava anche il link breve di
                  ogni stand, che aggiunge il nome dello stand (es.{' '}
                  <code>/show/stand/nome-evento/nome-stand</code>).
                </p>
                <AliasManager entityType="event" entityRef={editingId} />
              </fieldset>
            )}

            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Partecipazione stand</legend>
              <p className={styles.fieldHint}>
                Importi informativi per il wizard di adesione stand (in euro). Il pagamento non avviene sulla piattaforma.
              </p>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="ev-fee">Quota di partecipazione (EUR)</label>
                  <input
                    id="ev-fee"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.participationFee}
                    onChange={(e) => setForm({ ...form, participationFee: e.target.value })}
                    placeholder="es. 150"
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-fee-deadline">Ultima data saldo quota</label>
                  <input
                    id="ev-fee-deadline"
                    type="date"
                    value={form.participationFeeDeadline}
                    onChange={(e) => setForm({ ...form, participationFeeDeadline: e.target.value })}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-deposit">Caparra (EUR)</label>
                  <input
                    id="ev-deposit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.deposit}
                    onChange={(e) => setForm({ ...form, deposit: e.target.value })}
                    placeholder="es. 300"
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-deposit-deadline">Ultima data saldo caparra</label>
                  <input
                    id="ev-deposit-deadline"
                    type="date"
                    value={form.depositDeadline}
                    onChange={(e) => setForm({ ...form, depositDeadline: e.target.value })}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="ev-adhesion-deadline">Termine adesione stand</label>
                  <input
                    id="ev-adhesion-deadline"
                    type="date"
                    value={form.adhesionDeadline}
                    onChange={(e) => setForm({ ...form, adhesionDeadline: e.target.value })}
                  />
                  <small>Le adesioni online chiudono dopo questa data (vuoto = nessun limite).</small>
                </div>
                <div className={styles.checkField} style={{ alignSelf: 'flex-end' }}>
                  <label className={styles.checkLabel}>
                    <input
                      type="checkbox"
                      checked={form.adhesionEnabled}
                      onChange={(e) => setForm({ ...form, adhesionEnabled: e.target.checked })}
                    />
                    <span>Mostra modulo di adesione nella parte pubblica</span>
                  </label>
                  <p className={styles.fieldHint}>
                    Se non flaggato, il collegamento al modulo di adesione non appare nel menu pubblico dell'evento.
                  </p>
                </div>
              </div>
            </fieldset>
          </form>
          </OverlayPanel>
        )}

        {duplicateSource && (
          <form className={styles.form} onSubmit={(e) => { e.preventDefault(); handleDuplicate() }}>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>Duplica evento</legend>
              <p className={styles.fieldHint}>
                Crea una nuova edizione partendo da <strong>{duplicateSource.name}</strong>: vengono copiati
                configurazione, stand collegati (con numerazione e fee), menu/prodotti, categorie, POI e tagli.
                Non vengono copiati ordini, wallet, transazioni, foto e contest.
              </p>
              <div className={styles.field}>
                <label htmlFor="dup-name">Nome nuovo evento *</label>
                <input id="dup-name" value={dupForm.name} onChange={(e) => setDupForm({ ...dupForm, name: e.target.value })} required />
              </div>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="dup-start">Data inizio *</label>
                  <input id="dup-start" type="date" value={dupForm.startDate} onChange={(e) => setDupForm({ ...dupForm, startDate: e.target.value })} required />
                </div>
                <div className={styles.field}>
                  <label htmlFor="dup-end">Data fine *</label>
                  <input id="dup-end" type="date" value={dupForm.endDate} onChange={(e) => setDupForm({ ...dupForm, endDate: e.target.value })} required />
                </div>
              </div>
              <div className={styles.checkField}>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={dupForm.isPublic}
                    onChange={(e) => setDupForm({ ...dupForm, isPublic: e.target.checked })}
                  />
                  <span>Visibile nella parte pubblica</span>
                </label>
                <p className={styles.fieldHint}>
                  Lascia disabilitato per preparare l&apos;edizione in privato: potrai renderla visibile quando pronta.
                </p>
              </div>
            </fieldset>
            <div className={styles.formActions}>
              <button type="submit" className={styles.primaryBtn} disabled={isDuplicating}>
                {isDuplicating ? 'Duplicazione…' : 'Duplica evento'}
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={() => setDuplicateSource(null)}>
                Annulla
              </button>
            </div>
          </form>
        )}

        <DateIndex
          years={years}
          months={months}
          activeYear={activeYear}
          activeMonth={activeMonth}
          onYear={handleYear}
          onMonth={handleMonth}
        />

        <div className={styles.list}>
          {view.slice.map((ev) => (
            <article key={ev.id} className={styles.card}>
              <div className={styles.cardBody}>
                <strong className={styles.cardName}>{ev.name}</strong>
                {!ev.isPublic && <span className={styles.hiddenBadge}>Non visibile nella parte pubblica</span>}
                <span className={styles.cardDate}>{fmtDate(ev.startDate)} &ndash; {fmtDate(ev.endDate)}</span>
                <span className={styles.cardLocation}>{ev.location.label}</span>
                {ev.shortDescription && <span className={styles.cardDesc} dangerouslySetInnerHTML={{ __html: ev.shortDescription }} />}
              </div>
              <div className={styles.cardActions}>
                <a className={styles.textBtn} href={publicAppPath(`/events/${ev.id}`)} target="_blank" rel="noopener noreferrer">
                  Pagina pubblica
                </a>
                <button
                  className={`${styles.favBtn} ${favoriteIds.has(ev.id) ? styles.favBtnActive : ''}`}
                  onClick={() => toggleFavorite(ev.id)}
                  aria-label={favoriteIds.has(ev.id) ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                >
                  {favoriteIds.has(ev.id) ? '\u2764' : '\u2661'}
                </button>
                <button className={styles.textBtn} onClick={() => openEdit(ev)}>
                  Modifica
                </button>
                <button className={styles.textBtn} onClick={() => openDuplicate(ev)}>
                  Duplica
                </button>
                <Link className={styles.textBtn} to={`/admin/events/${ev.id}/adhesion-form`}>
                  Adesione
                </Link>
                <button className={styles.textBtn} onClick={() => setExpandedEventId(expandedEventId === ev.id ? null : ev.id)}>
                  {expandedEventId === ev.id ? 'Chiudi stand' : 'Stand'}
                </button>
                <button className={styles.dangerBtn} onClick={() => setDeleteConfirmId(ev.id)}>
                  Elimina
                </button>
              </div>
              {expandedEventId === ev.id && (
                <div className={styles.standManager}>
                  {standList.length === 0 && <span className={styles.emptyStands}>Nessuno stand disponibile.</span>}
                  {standList.map((stand) => {
                    const isLinked = stand.eventIds.includes(ev.id)
                    const isSaving = savingStands.has(stand.id)
                    return (
                      <label key={stand.id} className={`${styles.standCheckbox} ${isLinked ? styles.standLinked : ''}`}>
                        <input
                          type="checkbox"
                          checked={isLinked}
                          disabled={isSaving}
                          onChange={() => handleToggleStand(stand.id, ev.id, isLinked)}
                        />
                        {stand.name}
                      </label>
                    )
                  })}
                </div>
              )}
            </article>
          ))}

          {filtered.length === 0 && (
            <p className={styles.empty}>
              {activeYear !== null
                ? activeMonth !== null
                  ? `Nessun evento in ${MONTH_LABELS[activeMonth]} ${activeYear}.`
                  : `Nessun evento nel ${activeYear}.`
                : 'Nessun evento. Creane uno nuovo.'}
            </p>
          )}
        </div>

        <Pagination
          page={view.page}
          totalPages={view.totalPages}
          total={filtered.length}
          noun={{ one: 'evento', many: 'eventi' }}
          onChange={setPage}
        />
      </div>

      <ConfirmModal
        open={deleteConfirmId !== null}
        variant="confirm"
        title="Elimina evento"
        message={`Sei sicuro di voler eliminare questo evento? L'operazione non può essere annullata.`}
        confirmLabel="Elimina"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteConfirmId(null)}
      />

      <ConfirmModal
        open={alertMsg !== null}
        variant="alert"
        title="Attenzione"
        message={alertMsg ?? ''}
        confirmLabel="OK"
        onConfirm={() => setAlertMsg(null)}
        onCancel={() => setAlertMsg(null)}
      />
    </div>
  )
}
