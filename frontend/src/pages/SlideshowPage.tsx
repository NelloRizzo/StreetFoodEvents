import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'

import { apiRequest } from '../lib/api'
import { fetchActiveDraw, fetchLotteryQrCode, type ActiveDraw } from '../lib/draws'
import { useKeepAlive } from '../hooks/useKeepAlive'
import { DrawReveal } from '../components/DrawReveal'
import { useTrackingEnabled } from '../lib/tracking'
import { isCustomersPwa } from '../lib/app-mode'
import { OrderTrackingModal } from '../components/OrderTrackingModal'
import styles from './SlideshowPage.module.scss'

type Photo = {
  id: string
  type: 'image' | 'video'
  image: { url: string } | null
  video: { url: string } | null
  sequenceNumber: number
}

type EventData = {
  name: string
  coverImage?: { url: string; publicId: string } | null
  slideshowTitle?: string | null
}

type Advertisement = {
  id: string
  name: string | null
  image: { url: string }
  weight: number
}

const POLL_MS = 2 * 60_000
/* L'estrazione cambia quando l'admin preme "Estrai": un polling breve evita
   di dover ricaricare la pagina della slideshow davanti al pubblico. */
const DRAW_POLL_MS = 5_000
const REVEAL_MS = 140
const PHOTOS_PER_PAGE = 8
const ROTATE_OPTIONS = [5, 10, 15, 20, 30] as const

function formatDrawDate(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' })
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

function weightedPickIndex(ads: Advertisement[], currentIndex?: number): number {
  if (ads.length <= 1) return 0
  const entries = ads.map((a, i) => ({ a, i }))
  const pool = entries.filter(({ i }) => i !== currentIndex)
  const candidates = pool.length > 0 ? pool : entries
  const total = candidates.reduce((sum, { a }) => sum + a.weight, 0)
  let r = Math.random() * total
  for (const { a, i } of candidates) {
    r -= a.weight
    if (r <= 0) return i
  }
  return candidates[candidates.length - 1]!.i
}

export function SlideshowPage() {
  const { eventId } = useParams<{ eventId: string }>()
  useKeepAlive()
  const { enabled: trackingEnabled, toggle: onToggleTracking } = useTrackingEnabled('slideshow', eventId)
  /* Il tracking ordini e' uno strumento operativo degli admin: la slideshow e'
     raggiungibile anche dalla PWA clienti, dove il toggle non deve comparire. */
  const trackingAllowed = !isCustomersPwa()

  const [batch, setBatch] = useState<Photo[]>([])
  const [eventData, setEventData] = useState<EventData | null>(null)
  const [selectedPhoto, setSelectedPhoto] = useState<Photo | null>(null)
  const [rotateSec, setRotateSec] = useState<number>(10)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [ads, setAds] = useState<Advertisement[]>([])
  const [adOpen, setAdOpen] = useState(false)
  const [adIndex, setAdIndex] = useState(0)
  const [draw, setDraw] = useState<ActiveDraw | null>(null)
  const [drawOpen, setDrawOpen] = useState(false)
  const [lotteryQr, setLotteryQr] = useState<string | null>(null)
  const [contestRanks, setContestRanks] = useState<Map<string, number>>(new Map())
  const titleRef = useRef<HTMLInputElement>(null)
  const allRef = useRef<Photo[]>([])
  const refreshRef = useRef<() => void>(() => {})
  /* Baseline dell'estrazione già presente all'apertura: un biglietto vecchio
     non deve far comparire il pannello da solo davanti al pubblico. */
  const drawnAtRef = useRef<string | null>(null)
  const drawBaselineReady = useRef(false)
  const phaseRef = useRef<string | null>(null)
  const phaseBaselineReady = useRef(false)
  /* Primitivi derivati: gli effect di fase dipendono da questi, non dallo
     oggetto `draw` (che cambia identità a ogni polling). La chiave comprende
     l'id: attivare un'altra estrazione già in registrazione deve far comparire
     il QR anche se la fase, da sola, non è cambiata. */
  const drawPhase = draw?.phase ?? null
  const drawId = draw?.id ?? null
  const drawPhaseKey = drawId && drawPhase ? `${drawId}:${drawPhase}` : null

  const closeModal = useCallback(() => setSelectedPhoto(null), [])

  async function saveTitle(value: string) {
    if (!eventId) return
    setEditingTitle(false)
    const trimmed = value.trim()
    if (trimmed === (eventData?.slideshowTitle ?? '')) return
    setEventData((prev) => prev ? { ...prev, slideshowTitle: trimmed || null } : prev)
    try {
      await apiRequest(`/events/${eventId}`, { method: 'PATCH', bodyJson: { slideshowTitle: trimmed || null } })
    } catch { /* ignore */ }
  }

  function startEditing() {
    setTitleDraft(eventData?.slideshowTitle ?? '')
    setEditingTitle(true)
  }

  useEffect(() => {
    if (editingTitle && titleRef.current) {
      titleRef.current.focus()
      titleRef.current.select()
    }
  }, [editingTitle])

  useEffect(() => {
    if (!selectedPhoto) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeModal() }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [selectedPhoto, closeModal])

  useEffect(() => {
    if (!eventId) return
    let cancelled = false

    const fetchContestRanks = async () => {
      try {
        const contestsRes = await apiRequest<{ items: { _id: string }[] }>(`/events/${eventId}/photo-contests`)
        const ranks = new Map<string, number>()
        await Promise.all(
          contestsRes.items.map(async (c) => {
            try {
              const detail = await apiRequest<{ items: { photoId: string; rank?: number | null }[] }>(
                `/events/${eventId}/photo-contests/${c._id}`
              )
              for (const it of detail.items) {
                if (it.rank && it.rank <= 3) {
                  const prev = ranks.get(it.photoId)
                  if (prev === undefined || it.rank < prev) ranks.set(it.photoId, it.rank)
                }
              }
            } catch {
              /* ignore */
            }
          })
        )
        if (!cancelled) setContestRanks(ranks)
      } catch {
        /* ignore */
      }
    }

    const fetchPhotos = () => {
      apiRequest<{ items: Photo[] }>(`/events/${eventId}/photos`)
        .then((res) => {
          if (cancelled) return
          allRef.current = res.items
          setBatch(
            res.items.length > 0
              ? shuffle(res.items).slice(0, PHOTOS_PER_PAGE)
              : []
          )
        })
        .catch(() => {})
      void fetchContestRanks()
    }

    fetchPhotos()

    const pollId = setInterval(fetchPhotos, POLL_MS)

    apiRequest<{ item: EventData }>(`/events/${eventId}`)
      .then((res) => { if (!cancelled) setEventData(res.item) })
      .catch(() => {})

    refreshRef.current = fetchPhotos

    return () => {
      cancelled = true
      clearInterval(pollId)
    }
  }, [eventId])

  useEffect(() => {
    if (rotateSec <= 0) return
    const rotateId = setInterval(() => {
      const items = allRef.current
      if (items.length > 0) {
        setBatch(shuffle(items).slice(0, PHOTOS_PER_PAGE))
      }
    }, rotateSec * 1000)
    return () => clearInterval(rotateId)
  }, [rotateSec])

  useEffect(() => {
    let cancelled = false
    apiRequest<{ items: Advertisement[] }>('/advertisements')
      .then((res) => { if (!cancelled) setAds(res.items) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!adOpen || ads.length === 0 || rotateSec <= 0) return
    const rotateId = setInterval(() => {
      setAdIndex(weightedPickIndex(ads, adIndex))
    }, rotateSec * 1000)
    return () => clearInterval(rotateId)
  }, [adOpen, ads, adIndex, rotateSec])

  useEffect(() => {
    if (!adOpen || ads.length === 0) return
    const current = ads[adIndex % ads.length]
    if (current) {
      apiRequest(`/advertisements/${current.id}/appearance`, { method: 'POST' }).catch(() => {})
    }
  }, [adOpen, adIndex, ads])

  /* Estrazione attiva: polling breve per vedere il nuovo biglietto senza
     ricaricare la pagina. Se l'admin la disattiva il pannello sparisce. */
  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetchActiveDraw()
        .then((res) => { if (!cancelled) setDraw(res.item) })
        .catch(() => {})
    }
    load()
    const pollId = setInterval(load, DRAW_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(pollId)
    }
  }, [])

  useEffect(() => {
    if (!draw) setDrawOpen(false)
  }, [draw])

  /* QR pubblico della pagina /lotteria: serve solo in fase registrazione. */
  useEffect(() => {
    if (drawPhase !== 'registration' || lotteryQr) return
    let cancelled = false
    fetchLotteryQrCode()
      .then((res) => { if (!cancelled) setLotteryQr(res.qrCode) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [drawId, drawPhase, lotteryQr])

  /* Un'estrazione nuova apre da sola il pannello: la slideshow è davanti al
     pubblico e spesso su un'altra macchina, dove nessuno preme nulla.
     `drawnAt` (non il codice) è il segnale: azzerare e re-estrarre lo stesso
     biglietto deve rianimare l'effetto. */
  useEffect(() => {
    const drawnAt = draw?.drawnAt ?? null
    if (!drawBaselineReady.current) {
      drawBaselineReady.current = true
      drawnAtRef.current = drawnAt
      return
    }
    if (drawnAt && drawnAt !== drawnAtRef.current) {
      drawnAtRef.current = drawnAt
      setAdOpen(false)
      setDrawOpen(true)
    }
  }, [draw?.drawnAt])

  /* Fase registrazione: apre il pannello e nasconde la pubblicità, così il QR
     per /lotteria è subito visibile al pubblico. A differenza del biglietto già
     estratto, una registrazione già aperta all'avvio DEVE essere mostrata: è
     il motivo per cui la slideshow è accesa. Il baseline vale solo per non
     riaprire il pannello a ogni polling della stessa fase. */
  useEffect(() => {
    if (!drawPhaseKey) return
    const openForRegistration = drawPhase === 'registration'
    if (!phaseBaselineReady.current) {
      phaseBaselineReady.current = true
      phaseRef.current = drawPhaseKey
      if (openForRegistration) {
        setAdOpen(false)
        setDrawOpen(true)
      }
      return
    }
    if (drawPhaseKey !== phaseRef.current) {
      phaseRef.current = drawPhaseKey
      if (openForRegistration) {
        setAdOpen(false)
        setDrawOpen(true)
      }
    }
  }, [drawPhaseKey, drawPhase])

  const hasPhotos = batch.length > 0
  const currentAd = ads.length > 0 ? ads[adIndex % ads.length]! : null

  return (
    <div className={styles.fullscreen}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          {editingTitle ? (
            <input
              ref={titleRef}
              className={styles.titleInput}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={(e) => saveTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { (e.target as HTMLInputElement).blur() }
                if (e.key === 'Escape') { setEditingTitle(false) }
              }}
              placeholder="Titolo slideshow..."
            />
          ) : (
            <span className={styles.slideshowTitle} onClick={startEditing}>
              {eventData?.slideshowTitle || 'Clicca per aggiungere un titolo...'}
            </span>
          )}
          <span className={styles.eventName}>
            {eventData?.name ?? 'Street Food Events'}
          </span>
        </div>
        <button className={styles.refreshBtn} onClick={() => refreshRef.current()} title="Aggiorna">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 2v6h-6" />
            <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
            <path d="M3 22v-6h6" />
            <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
          </svg>
        </button>
        {eventId && trackingAllowed && (
          <button
            className={`${styles.trackBtn} ${trackingEnabled ? styles.trackBtnActive : ''}`}
            onClick={onToggleTracking}
            title={trackingEnabled ? 'Disabilita tracking' : 'Abilita tracking'}
            aria-label={trackingEnabled ? 'Disabilita tracking' : 'Abilita tracking'}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <circle cx="12" cy="12" r="3.5" />
              <path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" />
            </svg>
          </button>
        )}
        <div className={styles.speedControl}>
          {ROTATE_OPTIONS.map((s) => (
            <button
              key={s}
              className={`${styles.speedBtn} ${rotateSec === s ? styles.speedActive : ''}`}
              onClick={() => setRotateSec(s)}
            >
              {s}s
            </button>
          ))}
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.stage}>
          {hasPhotos ? (
            <div className={styles.grid} style={eventData?.coverImage?.url ? { '--cover': `url(${eventData.coverImage.url})` } as React.CSSProperties : undefined}>
              {batch.map((p) => (
                <div key={p.id} className={styles.photoWrapper} onClick={() => setSelectedPhoto(p)}>
                  {p.type === 'video' && p.video ? (
                    <video
                      src={p.video.url}
                      className={styles.photo}
                      muted
                      loop
                      autoPlay
                      playsInline
                      preload="metadata"
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : p.image ? (
                    <img src={p.image.url} alt="" className={styles.photo} />
                  ) : null}
                  <span className={styles.badge}>{p.sequenceNumber}</span>
                  {contestRanks.has(p.id) && (
                    <span className={styles.contestBadge}>
                      {contestRanks.get(p.id) === 1 ? '🥇' : contestRanks.get(p.id) === 2 ? '🥈' : '🥉'}
                    </span>
                  )}
                </div>
              ))}
              {Array.from({ length: PHOTOS_PER_PAGE - batch.length }).map((_, i) => (
                <div key={`empty-${i}`} className={styles.photo} style={{ background: 'transparent' }} />
              ))}
            </div>
          ) : eventData?.coverImage?.url ? (
            <img src={eventData.coverImage.url} alt="" className={styles.coverFull} />
          ) : null}
        </div>

        {ads.length > 0 && !drawOpen && (
          <aside className={`${styles.adPanel} ${adOpen ? styles.adPanelOpen : styles.adPanelClosed}`}>
            {adOpen ? (
              <>
                <button className={styles.adPanelClose} onClick={() => setAdOpen(false)} title="Chiudi">×</button>
                {currentAd ? (
                  <img
                    key={currentAd.id}
                    src={currentAd.image.url}
                    alt={currentAd.name ?? ''}
                    className={`${styles.adPanelImage} ${ads.length > 1 ? styles.adPanelImageNext : ''}`}
                    onClick={ads.length > 1 ? () => setAdIndex(weightedPickIndex(ads, adIndex)) : undefined}
                    title={ads.length > 1 ? 'Passa alla prossima' : undefined}
                  />
                ) : (
                  <span className={styles.adPanelEmpty}>Nessun advertisement</span>
                )}
              </>
            ) : (
              <button className={styles.adPanelTab} onClick={() => { setDrawOpen(false); setAdOpen(true) }}>Advertisement</button>
            )}
          </aside>
        )}

        {draw && (
          <aside className={`${styles.adPanel} ${styles.drawPanel} ${drawOpen ? styles.adPanelOpen : styles.adPanelClosed}`}>
            {drawOpen ? (
              <>
                <button className={styles.adPanelClose} onClick={() => setDrawOpen(false)} title="Chiudi">×</button>
                <div className={styles.drawStage}>
                  <span className={styles.drawKicker}>Estrazione</span>
                  <h2 className={styles.drawName}>{draw.name}</h2>
                  <span className={styles.drawDate}>{formatDrawDate(draw.date)}</span>
                  {draw.phase === 'registration' ? (
                    <>
                      <span className={styles.drawLabel}>Registrazione aperta</span>
                      <p className={styles.drawWaiting}>
                        Inquadra il QR e registra il tuo biglietto per partecipare
                        all&apos;estrazione.
                      </p>
                      {lotteryQr ? (
                        <img
                          className={styles.drawQr}
                          src={lotteryQr}
                          alt="QR della pagina per registrare il biglietto"
                        />
                      ) : (
                        <span className={styles.drawWaiting}>Caricamento QR...</span>
                      )}
                      <span className={styles.drawCounts}>
                        {draw.counts.inPlay} biglietti già registrati
                      </span>
                    </>
                  ) : (
                    <>
                      <span className={styles.drawLabel}>
                        {draw.drawnClaimed
                          ? 'Biglietto estratto già ritirato'
                          : draw.drawnTicketCode
                            ? draw.drawnScope === 'all'
                              ? 'Biglietto estratto tra tutti'
                              : 'Biglietto estratto'
                            : 'Registrazioni chiuse — in attesa dell\'estrazione'}
                      </span>
                      {draw.drawnTicketCode ? (
                        <DrawReveal
                          code={draw.drawnTicketCode}
                          active={drawOpen}
                          speedMs={REVEAL_MS}
                          className={styles.drawCode}
                        />
                      ) : (
                        <span className={styles.drawWaiting}>
                          {draw.drawnClaimed
                            ? 'Il biglietto estratto è già stato ritirato'
                            : 'Il prossimo biglietto apparirà qui'}
                        </span>
                      )}
                      <span className={styles.drawCounts}>
                        {draw.counts.available} biglietti disponibili · {draw.counts.drawn} estratti
                      </span>
                    </>
                  )}
                </div>
              </>
            ) : (
              <button
                className={styles.adPanelTab}
                onClick={() => {
                  setAdOpen(false)
                  setDrawOpen(true)
                }}
              >
                Estrazione
              </button>
            )}
          </aside>
        )}
      </div>

      <div className={styles.footer}>
        Se vedi una tua foto segna il suo numero e recati al Welcome Point per ottenerla
      </div>

      {selectedPhoto && (
        <div className={styles.overlay} onClick={closeModal}>
          {selectedPhoto.type === 'video' && selectedPhoto.video ? (
            <video
              src={selectedPhoto.video.url}
              className={styles.modalPhoto}
              controls
              autoPlay
              playsInline
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <img src={selectedPhoto.image?.url ?? ''} alt="" className={styles.modalPhoto} />
          )}
        </div>
      )}

      {eventId && trackingAllowed && (
        <OrderTrackingModal
          open={trackingEnabled}
          eventId={eventId}
        />
      )}
    </div>
  )
}
