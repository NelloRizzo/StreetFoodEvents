import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, Link, useSearchParams } from 'react-router-dom'

import { apiRequest } from '../lib/api'
import { type UploadedImage } from '../lib/upload'
import { ConfirmModal } from '../components/ConfirmModal'
import { useEventTheme } from '../features/theme/useEventTheme'

import { CurrencyDisplay, isBareCurrencySymbol } from '../components/CurrencyDisplay'
import { fetchFavorites, createFavorite, deleteFavorite } from '../lib/favorites'
import { fetchReviewsSummary, type ReviewsSummary } from '../lib/reviews'
import { safeExternalUrl } from '../lib/externalUrl'
import { isCustomersPwa } from '../lib/app-mode'
import { trackStandClick } from '../lib/analytics'
import { isEventFinished as isEventFinishedFn, isEventStarted as isEventStartedFn } from '../lib/eventSchedule'
import { PhotoBoothModal } from './PhotoBoothModal'
import styles from './EventDetailPage.module.scss'

type UploadedImg = {
  url: string
  publicId: string
  width: number
  height: number
  format: string
  bytes: number
}

type UploadedDoc = {
  url: string
  format: string
  bytes: number
  originalName: string
}

type Event = {
  id: string
  name: string
  location: { label: string; city?: string | null; googleMapsUrl?: string | null; coordinates?: { coordinates?: [number, number] } | null }
  startDate: string
  endDate: string
  currencyName: string
  currencySymbol: UploadedImage | null
  shortDescription: string | null
  longDescription: string | null
  url: string | null
  coverImage: UploadedImg | null
  logo: UploadedImg | null
  regulationDocument: UploadedDoc | null
  adhesionEnabled: boolean
  gallery: UploadedImg[]
  themeBrand: string | null
  themeText: string | null
  themeSurface: string | null
  themeHighlight: string | null
  defaultFrameId: string | null
}

type Stand = {
  id: string
  type: 'food' | 'artigianato' | 'divertimento'
  name: string
  slogan: string | null
  description: string | null
  eventIds: string[]
  numbers: Array<{ eventId: string; number: number; showOnMap?: boolean }>
  coverImage: UploadedImg | null
  logo: UploadedImg | null
}

const STAND_TYPE_LABELS = {
  food: 'Food & Beverage',
  artigianato: 'Artigianato',
  divertimento: 'Divertimento',
} as const

const STAND_TYPE_EMOJIS = {
  food: '🍽️',
  artigianato: '🧶',
  divertimento: '🎡',
} as const

export function EventDetailPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const [searchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('photoBooth') === '1') setShowPhotoBooth(true)
  }, [searchParams])
  /* Nella PWA clienti alcune rotte della build operatore non sono montate nel
     customer-router: i link che le puntano cadrebbero nel catch-all e
     rimanderebbero alla home, quindi qui vengono nascosti. */
  const isPwa = isCustomersPwa()
  const [event, setEvent] = useState<Event | null>(null)
  const [stands, setStands] = useState<Stand[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isFavorite, setIsFavorite] = useState(false)
  const [favId, setFavId] = useState<string | null>(null)
  const [favLoading, setFavLoading] = useState(false)
  const [modal, setModal] = useState<{ open: boolean; variant: 'alert' | 'confirm'; title: string; message: string; onConfirm?: () => void; danger?: boolean }>({ open: false, variant: 'alert', title: '', message: '' })
  const [showPhotoBooth, setShowPhotoBooth] = useState(false)
  const [now] = useState(() => Date.now())
  const [userBalance, setUserBalance] = useState<number | null>(null)
  const [altroMenuOpen, setAltroMenuOpen] = useState(false)
  const [reviewsSummary, setReviewsSummary] = useState<ReviewsSummary | null>(null)
  const altroMenuRef = useRef<HTMLDivElement>(null)
  /* Check temporale centralizzato in `lib/eventSchedule`. `eventOpen` serve al
     fotobooth: il backend rifiuta (409) le foto di un evento non iniziato,
     quindi il pulsante non deve nemmeno comparire. */
  const isEventFinished = isEventFinishedFn(event?.endDate, now)
  const isEventStarted = isEventStartedFn(event?.startDate, now)
  const isEventOpen = !isEventFinished && isEventStarted
  const themeData = useMemo(
    () =>
      event
        ? {
            themeBrand: event.themeBrand,
            themeText: event.themeText,
            themeSurface: event.themeSurface,
            themeHighlight: event.themeHighlight,
          }
        : null,
    [event?.themeBrand, event?.themeText, event?.themeSurface, event?.themeHighlight],
  )

  useEventTheme(themeData)

  useEffect(() => {
    if (!eventId) return

    localStorage.setItem('lastEventId', eventId)

    Promise.all([
      apiRequest<{ item: Event; wallet?: { balance: number } | null }>(`/events/${eventId}`),
      apiRequest<{ items: Stand[] }>(`/stands?eventId=${eventId}`),
      fetchReviewsSummary(eventId),
    ])
      .then(([eventData, standsData, reviewsData]) => {
        setEvent(eventData.item)
        setStands(standsData.items)
        setUserBalance(eventData.wallet?.balance ?? null)
        setReviewsSummary(reviewsData)
        setIsLoading(false)
      })
      .catch(() => setIsLoading(false))
  }, [eventId])

  useEffect(() => {
    if (!eventId) return
    fetchFavorites()
      .then((data) => {
        for (const fav of data.items) {
          if (fav.event?.id === eventId) {
            setIsFavorite(true)
            setFavId(fav.id)
            return
          }
        }
        setIsFavorite(false)
        setFavId(null)
      })
      .catch(() => {})
  }, [eventId])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (altroMenuRef.current && !altroMenuRef.current.contains(e.target as Node)) {
        setAltroMenuOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setAltroMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const toggleFavorite = async () => {
    if (!eventId || favLoading) return
    setFavLoading(true)
    try {
      if (isFavorite && favId) {
        await deleteFavorite(favId)
        setIsFavorite(false)
        setFavId(null)
      } else {
        const data = await createFavorite({ eventId })
        setIsFavorite(true)
        setFavId(data.item.id)
      }
    } catch { /* not required */ }
    setFavLoading(false)
  }

  const downloadRegulation = async () => {
    const doc = event?.regulationDocument
    if (!doc) return

    try {
      const res = await fetch(doc.url)
      if (!res.ok) throw new Error('fetch failed')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      const cleanName = (event?.name ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase()
      const year = Number.isNaN(new Date(event?.startDate ?? '').getFullYear())
        ? new Date().getFullYear()
        : new Date(event.startDate).getFullYear()
      anchor.href = url
      anchor.download = `regolamento-${cleanName}-${year}.pdf`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
    } catch {
      window.open(doc.url, '_blank', 'noopener,noreferrer')
    }
  }

  const standNumber = (stand: Stand) =>
    stand.numbers?.find((n) => n.eventId === eventId)?.number ?? null

  /* Sito ufficiale dell'evento: null se assente o se lo schema non è http(s). */
  const officialSite = safeExternalUrl(event?.url)

  /* Etichetta recensioni con il conteggio: serve sia per il testo visibile
     sia per aria-label/title (l'icona da sola non bastava). */
  const reviewsCount = reviewsSummary?.event.count ?? 0
  const reviewsLabel = reviewsCount > 0 ? `Recensioni (${reviewsCount})` : 'Recensioni'

  const sortedStands = [...stands].sort((a, b) => {
    const na = standNumber(a)
    const nb = standNumber(b)
    if (na == null && nb == null) return a.name.localeCompare(b.name)
    if (na == null) return 1
    if (nb == null) return -1
    return na - nb
  })

  if (isLoading || !event) return null

  return (
    <div className={styles.page}>
      {/* Hero */}
      <section className={`${styles.hero} ${altroMenuOpen ? styles.heroMenuOpen : ''}`}>
        {event.coverImage?.url ? (
          <img src={event.coverImage.url} alt="" className={styles.heroCover} />
        ) : (
          <div className={styles.heroPlaceholder} />
        )}
        {/* Rimando in ALTO sulla cover: dentro `.heroOverlay` finiva a metà
            dell'immagine, perché l'overlay è allineato al fondo dell'hero. */}
        <div className={styles.heroTopBar}>
          <div className="page-shell">
            <Link to="/" className="back-link back-link--onDark back-link--inline">&larr; Tutti gli eventi</Link>
          </div>
        </div>
        <div className={styles.heroOverlay}>
          <div className={`page-shell ${styles.heroContent}`}>
            <div className={styles.heroText}>
              {event.logo?.url && (
                <img src={event.logo.url} alt={`${event.name} logo`} className={styles.heroLogo} />
              )}
              <div className={styles.heroMeta}>
                <div className={styles.heroTags}>
                  <span className={styles.heroEyebrow}>Evento gastronomico</span>
                  <span
                    className={`${styles.heroStatus} ${isEventOpen ? styles.heroStatusLive : styles.heroStatusClosed}`}
                  >
                    {isEventOpen ? 'In corso' : isEventFinished ? 'Terminato' : 'In programma'}
                  </span>
                </div>
                <h1 className={styles.heroTitle}>{event.name}</h1>
                <div className={styles.heroInfo}>
                  <span className={styles.heroInfoItem}>
                    {new Date(event.startDate).toLocaleDateString('it-IT', {
                      day: 'numeric', month: 'long', year: 'numeric',
                    })}
                    {' — '}
                    {new Date(event.endDate).toLocaleDateString('it-IT', {
                      day: 'numeric', month: 'long', year: 'numeric',
                    })}
                  </span>
                  <span className={styles.heroInfoItem}>
                    {event.location.label}{event.location.city ? `, ${event.location.city}` : ''}
                  </span>
                  {stands.length > 0 && (
                    <span className={styles.heroInfoItem}>
                      {stands.length} stand
                    </span>
                  )}
                  {reviewsCount > 0 && reviewsSummary?.event.avg != null && (
                    <span className={styles.heroInfoItem}>
                      ★ {reviewsSummary.event.avg.toFixed(1)} ({reviewsCount})
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className={styles.heroActionsWrapper}>
          <div className={`page-shell ${styles.heroActions}`}>
            {/* Tre fasce: la riga era un'unica accozaglia di 12 azioni che su
                schermi piccoli copriva 3-4 righe sopra l'hero, nascondendo il
                contenuto. Ora: ① le azioni che il visitatore usa davvero,
                ② il contenuto dell'evento, ③ il menu "Altro" per
                l'organizzazione (link esterni, adesione, QR).
                GOTCHA: nel menu "Altro" niente link verso rotte della sola
                build operatore — nella PWA cadrebbero nel catch-all. */}
            <div className={styles.actionTier}>
              {/* Il cuore e' SEMPRE la prima azione: e' l'unico stato che l'utente porta con
                  se fra un evento e l'altro.
                  NOTA: si usa il cuore PIENO (U+2665) anche da non preferito.
                  Il cuore vuoto (U+2661) e' un glifo outline sottile: a 1rem
                  in bianco su cover chiara spariva del tutto. Lo stato lo
                  comunica `.favBtnActive` (fondo e bordo rossi, cuore rosa). */}
              <button
                className={`${styles.favBtn} ${isFavorite ? styles.favBtnActive : ''}`}
                onClick={toggleFavorite}
                aria-label={isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                title={isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
              >
                <span className={styles.actionIcon} aria-hidden="true">♥</span>
                <span className={styles.actionText}>
                  {isFavorite ? 'Preferito' : 'Aggiungi'}
                </span>
              </button>
              <Link
                to={`/events/${eventId}/menu`}
                className={`${styles.actionBtnOutline} ${styles.actionBtnPrimary}`}
                aria-label="Menù"
                title="Menù"
              >
                <span className={styles.actionIcon} aria-hidden="true">🍽</span>
                <span className={styles.actionText}>Menù</span>
              </Link>
              {/* Mappa: in PWA la bottom bar ha gia' la scheda, quindi qui
                  sarebbe un secondo ingresso allo stesso posto. */}
              {!isPwa && (
                <Link
                  to={`/events/${eventId}/mappa`}
                  className={styles.actionBtnOutline}
                  aria-label="Mappa"
                  title="Mappa"
                >
                  <span className={styles.actionIcon} aria-hidden="true">🗺</span>
                  <span className={styles.actionText}>Mappa</span>
                </Link>
              )}
            </div>

            <div className={styles.actionTier}>
              <Link
                to={`/events/${eventId}/gallery`}
                className={styles.actionBtnOutline}
                aria-label="Galleria"
                title="Galleria"
              >
                <span className={styles.actionIcon} aria-hidden="true">🖼</span>
                <span className={styles.actionText}>Galleria</span>
              </Link>
              {/* Volantino stampabile: e' la pagina dove gli sponsor hanno risalto.
                  Nascosto nella PWA clienti: stampa e PDF sono un'attesa da
                  operatore, non da visitatore, e soprattutto la rotta
                  events/:eventId/flyer non esiste nel customer-router (l'unica
                  "flyer" li e' flyer/:eventId = pagina di presentazione del
                  prodotto), quindi il link finirebbe nel catch-all. */}
              {!isPwa && (
                <Link
                  to={`/events/${eventId}/flyer`}
                  className={styles.actionBtnOutline}
                  aria-label="Volantino stampabile"
                  title="Volantino stampabile"
                >
                  <span className={styles.actionIcon} aria-hidden="true">🖨</span>
                  <span className={styles.actionText}>Volantino</span>
                </Link>
              )}
              <Link
                to={`/events/${eventId}/review`}
                className={styles.actionBtnOutline}
                aria-label={reviewsLabel}
                title={reviewsLabel}
              >
                <span className={styles.actionIcon} aria-hidden="true">⭐</span>
                <span className={styles.actionText}>{reviewsLabel}</span>
              </Link>
              {isEventOpen && (
                <button
                  type="button"
                  className={styles.actionBtnOutline}
                  onClick={() => setShowPhotoBooth(true)}
                  aria-label="Scatta foto"
                  title="Scatta foto"
                >
                  <span className={styles.actionIcon} aria-hidden="true">📷</span>
                  <span className={styles.actionText}>Scatta foto</span>
                </button>
              )}
            </div>

            <div className={styles.actionDropdown} ref={altroMenuRef}>
              <button
                type="button"
                className={styles.actionDropdownTrigger}
                onClick={() => setAltroMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={altroMenuOpen}
              >
                Altro
                <span className={styles.actionDropdownCaret} aria-hidden="true">▾</span>
              </button>
              {altroMenuOpen && (
                <div className={styles.actionDropdownMenu} role="menu">
                  {/* Link esterni: "Sito ufficiale" arriva da un form admin e
                      passa da safeExternalUrl(), che forza https e scarta
                      schemi non http(s) (stored-XSS). Stessa protezione per
                      "Google Maps", che arriva dal campo location. */}
                  {officialSite && (
                    <a
                      role="menuitem"
                      className={styles.actionDropdownItem}
                      href={officialSite}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={officialSite}
                    >
                      Sito ufficiale
                    </a>
                  )}
                  {event.location.googleMapsUrl && (
                    <a
                      role="menuitem"
                      className={styles.actionDropdownItem}
                      href={event.location.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Google Maps
                    </a>
                  )}

                  {event.adhesionEnabled && (
                    <>
                      <p className={styles.actionDropdownGroup}>Adesione Stand</p>
                      {event.regulationDocument && (
                        <button
                          type="button"
                          role="menuitem"
                          className={styles.actionDropdownItem}
                          onClick={() => {
                            setAltroMenuOpen(false)
                            void downloadRegulation()
                          }}
                        >
                          Scarica Regolamento
                        </button>
                      )}
                      <Link
                        role="menuitem"
                        className={styles.actionDropdownItem}
                        to={`/events/${eventId}/adhesion-form`}
                        onClick={() => setAltroMenuOpen(false)}
                      >
                        Scarica modulo di adesione
                      </Link>
                      <Link
                        role="menuitem"
                        className={styles.actionDropdownItem}
                        to={`/events/${eventId}/stand-adhesion`}
                        onClick={() => setAltroMenuOpen(false)}
                      >
                        Compila modulo di adesione
                      </Link>
                    </>
                  )}

                  {/* I QR code si generano ora dalla sezione admin (Gestione > QR code
                      dell'evento): qui non servono e non funzionavano in pagina pubblica. */}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="page-shell">
        {/* Info row */}
        <div className={styles.infoRow}>
          <span className={styles.currencyBadge}>
            {isBareCurrencySymbol(event.currencyName) ? (
              <>Pagamento in Euro</>
            ) : (
              <>
                Pagamento in {event.currencyName}
                <CurrencyDisplay currencyName={event.currencyName} currencySymbol={event.currencySymbol} />
              </>
            )}
          </span>
          {userBalance !== null && (
            <span className={styles.walletBadge}>
              <CurrencyDisplay currencyName={event.currencyName} currencySymbol={event.currencySymbol} />
              <span className={styles.walletBalance}>
                {userBalance.toLocaleString('it-IT')}
              </span>
              {!isBareCurrencySymbol(event.currencyName) && (
                <span className={styles.walletCurrency}>{event.currencyName}</span>
              )}
            </span>
          )}
        </div>

        {/* Description */}
        {event.shortDescription && (
          <div className={styles.shortDesc} dangerouslySetInnerHTML={{ __html: event.shortDescription }} />
        )}

        {event.longDescription && (
          <div className={styles.longDesc} dangerouslySetInnerHTML={{ __html: event.longDescription }} />
        )}

        {/* Gallery */}
        {event.gallery && event.gallery.length > 0 && (
          <section className={styles.gallerySection}>
            <h2 className={styles.sectionTitle}>Galleria</h2>
            <div className={styles.galleryGrid}>
              {event.gallery.map((img, i) => (
                <img key={i} src={img.url} alt={`${event.name} ${i + 1}`} className={styles.galleryImage} />
              ))}
            </div>
          </section>
        )}

        {/* Stands */}
        {(['food', 'artigianato', 'divertimento'] as const).map((standType) => {
          const typeStands = sortedStands.filter((s) => (s.type ?? 'food') === standType)
          if (typeStands.length === 0) return null
          return (
            <section key={standType} className={styles.standsSection}>
              <h2 className={styles.sectionTitle}>
                {STAND_TYPE_EMOJIS[standType]} {STAND_TYPE_LABELS[standType]}
                <span className={styles.count}>{typeStands.length}</span>
              </h2>

              <div className={styles.standGrid}>
                {typeStands.map((stand) => (
                  <Link
                    key={stand.id}
                    to={`/events/${eventId}/stands/${stand.id}`}
                    className={styles.standCard}
                    onClick={() => trackStandClick({
                      eventId,
                      standId: stand.id,
                      standName: stand.name,
                      standNumber: standNumber(stand),
                      standType: stand.type,
                      section: 'event_detail',
                    })}
                  >
                    {stand.coverImage?.url || stand.logo?.url ? (
                      <div className={styles.standCover}>
                        <img src={(stand.coverImage ?? stand.logo)!.url} alt="" />
                      </div>
                    ) : (
                      <div className={styles.standCoverPlaceholder}>
                        <span>🏪</span>
                      </div>
                    )}
                    <div className={styles.standBody}>
                      <strong className={styles.standName}>
                        {standNumber(stand) != null && (
                          <span className={styles.standNumberBadge}>{standNumber(stand)}</span>
                        )}
                        {stand.name}
                      </strong>
                      {stand.slogan && <span className={styles.standSlogan}>{stand.slogan}</span>}
                      {(() => {
                        const sum = reviewsSummary?.stands.find((s) => s.standId === stand.id)
                        return sum && sum.count > 0 && sum.avg != null ? (
                          <span className={styles.standReview}>
                            {'★'.repeat(Math.round(sum.avg))} {sum.avg.toFixed(1)} ({sum.count})
                          </span>
                        ) : null
                      })()}
                    </div>
                    <span className={styles.standArrow} aria-hidden="true">→</span>
                  </Link>
                ))}
              </div>
            </section>
          )
        })}

      </div>

      <ConfirmModal
        open={modal.open}
        variant={modal.variant}
        title={modal.title}
        message={modal.message}
        danger={modal.danger}
        confirmLabel={modal.variant === 'confirm' ? 'Elimina' : 'OK'}
        onConfirm={() => {
          modal.onConfirm?.()
          if (modal.variant === 'alert') setModal((prev) => ({ ...prev, open: false }))
        }}
        onCancel={() => setModal((prev) => ({ ...prev, open: false }))}
      />

      {eventId && (
        <PhotoBoothModal
          open={showPhotoBooth}
          eventId={eventId}
          onClose={() => setShowPhotoBooth(false)}
        />
      )}
    </div>
  )
}
