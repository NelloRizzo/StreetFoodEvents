import { useCallback, useEffect, useState, type FormEvent } from 'react'

import { ConfirmModal } from '../components/ConfirmModal'
import { ImageUploader } from '../components/ImageUploader'
import { MapPicker } from '../components/MapPicker'
import { RichEditor } from '../components/RichEditor'
import { useAdminEvent } from '../layouts/AdminEventContext'
import { apiRequest } from '../lib/api'
import { stripHtml } from '../lib/socialMenu'
import { POI_ICON_TYPES, createPoi, deletePoi, listPois, poiIconLabel, updatePoi, type Poi } from '../lib/pois'
import type { UploadedImage } from '../lib/upload'
import styles from './EventPoisManagePage.module.scss'

type PoiForm = {
  name: string
  description: string
  lat: string
  lng: string
  iconType: string
  iconImage: UploadedImage | null
  coverImage: UploadedImage | null
  gallery: UploadedImage[]
}

const emptyForm: PoiForm = {
  name: '',
  description: '',
  lat: '',
  lng: '',
  iconType: '',
  iconImage: null,
  coverImage: null,
  gallery: [],
}

export function EventPoisManagePage() {
  const { selectedEventId } = useAdminEvent()

  const [pois, setPois] = useState<Poi[]>([])
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [eventName, setEventName] = useState('')
  const [resetCenter, setResetCenter] = useState<{ lat: number; lng: number } | null>(null)

  const [form, setForm] = useState<PoiForm>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  /* TipTap legge `content` solo al mount: la chiave forza il reset dell'editor
   * quando si passa da creazione a modifica (o si annulla una modifica). */
  const [editorKey, setEditorKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Poi | null>(null)
  const [alertMessage, setAlertMessage] = useState<string | null>(null)

  const load = useCallback(async (eventId: string) => {
    try {
      const data = await listPois(eventId)
      setPois(data.items)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nel caricamento dei POI')
    }
  }, [])

  useEffect(() => {
    if (!selectedEventId) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setForbidden(false)
    setNotice(null)

    Promise.all([
      apiRequest<{ isPlatformAdmin: boolean; roles: { slug: string; scope: string; eventId: string | null }[] }>('/auth/me/roles'),
      apiRequest<{ item: { name: string; location?: { coordinates?: { coordinates?: number[] } } } }>(`/events/${selectedEventId}`),
    ])
      .then(([rolesData, eventData]) => {
        if (cancelled) return
        const allowed = rolesData.isPlatformAdmin || rolesData.roles.some(
          (r) => r.scope === 'event' && r.eventId === selectedEventId
        )
        if (!allowed) {
          setForbidden(true)
          setLoading(false)
          return
        }
        setEventName(eventData.item.name)
        const coords = eventData.item.location?.coordinates?.coordinates
        if (coords && coords.length === 2) {
          setResetCenter({ lat: coords[1]!, lng: coords[0]! })
        } else {
          setResetCenter(null)
        }
        return load(selectedEventId)
      })
      .catch((err) => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : ''
        if (message.toLowerCase().includes('insufficient') || message.toLowerCase().includes('authentication')) {
          setForbidden(true)
        } else {
          setError(message || 'Errore nel caricamento')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [selectedEventId, load])

  const resetForm = () => {
    setForm(emptyForm)
    setEditingId(null)
    setEditorKey((k) => k + 1)
  }

  const startEdit = (poi: Poi) => {
    setEditingId(poi.id)
    setEditorKey((k) => k + 1)
    setForm({
      name: poi.name,
      description: poi.description ?? '',
      lat: String(poi.location.coordinates[1] ?? ''),
      lng: String(poi.location.coordinates[0] ?? ''),
      iconType: poi.iconType ?? '',
      iconImage: poi.iconImage,
      coverImage: poi.coverImage,
      gallery: poi.gallery ?? [],
    })
    setNotice(null)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedEventId || saving) return

    const lat = Number(form.lat.replace(',', '.'))
    const lng = Number(form.lng.replace(',', '.'))
    if (!form.name.trim()) {
      setAlertMessage('Inserisci il nome del POI.')
      return
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) {
      setAlertMessage('Seleziona una posizione sulla mappa.')
      return
    }

    setSaving(true)
    setError(null)
    setNotice(null)
    const payload = {
      eventId: selectedEventId,
      name: form.name.trim(),
      /* L'editor vuoto produce '<p></p>': senza stripHtml salveremmo markup
       * vuoto invece di null (come fa ProductsPage). */
      description: stripHtml(form.description) ? form.description.trim() : null,
      location: { type: 'Point' as const, coordinates: [lng, lat] as [number, number] },
      iconType: form.iconType || null,
      iconImage: form.iconImage,
      coverImage: form.coverImage,
      gallery: form.gallery,
    }

    try {
      if (editingId) {
        await updatePoi(editingId, payload)
        setNotice('POI aggiornato.')
      } else {
        await createPoi(payload)
        setNotice('POI creato.')
      }
      resetForm()
      await load(selectedEventId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nel salvataggio del POI')
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || !selectedEventId) return
    try {
      await deletePoi(deleteTarget.id)
      if (editingId === deleteTarget.id) resetForm()
      setDeleteTarget(null)
      setNotice('POI eliminato.')
      await load(selectedEventId)
    } catch (err) {
      setDeleteTarget(null)
      setError(err instanceof Error ? err.message : 'Errore nell\'eliminazione del POI')
    }
  }

  if (forbidden) {
    return (
      <div className={styles.page}>
        <div className="page-shell">
          <p className={styles.empty}>Accesso negato: serve un ruolo sull&apos;evento attivo.</p>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <div className="page-shell">
        <div className={styles.header}>
          <span className="eyebrow">Gestione evento</span>
          <h1 className={styles.title}>Punti di Interesse &mdash; {eventName || 'Caricamento...'}</h1>
          <p className={styles.help}>
            I POI compaiono sulla mappa pubblica dell&apos;evento e nella pagina di dettaglio; sono anche disponibili
            nel pool della gestione contest.
          </p>
        </div>

        {error && <p className={styles.error}>{error}</p>}
        {notice && <p className={styles.notice}>{notice}</p>}

        {loading ? (
          <p className={styles.empty}>Caricamento...</p>
        ) : (
          <div className={styles.layout}>
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>{editingId ? 'Modifica POI' : 'Nuovo POI'}</h2>
              <form className={styles.form} onSubmit={handleSubmit}>
                <div className={styles.field}>
                  <label htmlFor="poi-name">Nome</label>
                  <input
                    id="poi-name"
                    type="text"
                    value={form.name}
                    maxLength={160}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    required
                  />
                </div>

                <div className={styles.field}>
                  <label>Descrizione</label>
                  <RichEditor
                    key={editorKey}
                    value={form.description}
                    onChange={(html) => setForm((prev) => ({ ...prev, description: html }))}
                    placeholder="Descrizione del POI con formattazione (opzionale)"
                    maxLength={5000}
                    imageUploadType="poi"
                  />
                </div>

                <div className={styles.field}>
                  <label htmlFor="poi-icon">Icona sulla mappa</label>
                  <select
                    id="poi-icon"
                    value={form.iconType}
                    onChange={(e) => setForm((prev) => ({ ...prev, iconType: e.target.value }))}
                  >
                    <option value="">Nessuna icona specifica</option>
                    {POI_ICON_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.field}>
                  <label>Posizione</label>
                  <MapPicker
                    lat={form.lat}
                    lng={form.lng}
                    height="260px"
                    resetCenter={resetCenter}
                    resetLabel="Centra sull'evento"
                    onChange={(lat, lng) => setForm((prev) => ({ ...prev, lat, lng }))}
                  />
                </div>

                <ImageUploader
                  mode="single"
                  type="poi"
                  label="Icona personalizzata"
                  value={form.iconImage}
                  onChange={(img) => setForm((prev) => ({ ...prev, iconImage: img as UploadedImage | null }))}
                />
                <ImageUploader
                  mode="single"
                  type="poi"
                  label="Immagine di copertina"
                  value={form.coverImage}
                  onChange={(img) => setForm((prev) => ({ ...prev, coverImage: img as UploadedImage | null }))}
                />
                <ImageUploader
                  mode="multiple"
                  type="poi"
                  label="Galleria"
                  value={form.gallery}
                  onChange={(imgs) => setForm((prev) => ({ ...prev, gallery: (imgs as UploadedImage[] | null) ?? [] }))}
                />

                <div className={styles.formActions}>
                  <button type="submit" className={styles.primaryBtn} disabled={saving}>
                    {saving ? 'Salvataggio...' : editingId ? 'Salva modifiche' : 'Crea POI'}
                  </button>
                  {editingId && (
                    <button type="button" className={styles.secondaryBtn} onClick={resetForm}>
                      Annulla modifica
                    </button>
                  )}
                </div>
              </form>
            </section>

            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>POI dell&apos;evento ({pois.length})</h2>
              {pois.length === 0 ? (
                <p className={styles.empty}>Nessun POI configurato per questo evento.</p>
              ) : (
                <div className={styles.list}>
                  {pois.map((poi) => (
                    <article key={poi.id} className={styles.card}>
                      <div className={styles.cardBody}>
                        <strong>{poi.name}</strong>
                        <span className={styles.meta}>{poiIconLabel(poi.iconType)}</span>
                        <span className={styles.meta}>
                          {poi.location.coordinates[1]?.toFixed(5)}, {poi.location.coordinates[0]?.toFixed(5)}
                        </span>
                        {poi.description && (
                          <div className={styles.desc} dangerouslySetInnerHTML={{ __html: poi.description }} />
                        )}
                        {selectedEventId && (
                          <a className={styles.detailLink} href={`/events/${selectedEventId}/pois/${poi.id}`} target="_blank" rel="noopener noreferrer">
                            Apri dettaglio pubblico
                          </a>
                        )}
                      </div>
                      <div className={styles.cardActions}>
                        <button type="button" className={styles.secondaryBtn} onClick={() => startEdit(poi)}>Modifica</button>
                        <button type="button" className={styles.dangerBtn} onClick={() => setDeleteTarget(poi)}>Elimina</button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <ConfirmModal
        open={deleteTarget !== null}
        variant="confirm"
        title="Eliminare il POI?"
        message={deleteTarget ? `Verrà eliminato «${deleteTarget.name}».` : ''}
        danger
        confirmLabel="Elimina"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmModal
        open={alertMessage !== null}
        variant="alert"
        title="Verifica"
        message={alertMessage ?? ''}
        confirmLabel="OK"
        onConfirm={() => setAlertMessage(null)}
        onCancel={() => setAlertMessage(null)}
      />
    </div>
  )
}
