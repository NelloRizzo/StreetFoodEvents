import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'

import { apiRequest } from '../lib/api'
import { ALLERGEN_LABELS } from '../lib/allergens'
import type { UploadedImage } from '../lib/upload'
import { useEventTheme } from '../features/theme/useEventTheme'
import { CurrencyDisplay } from '../components/CurrencyDisplay'
import { useKeepAlive } from '../hooks/useKeepAlive'
import styles from './StandPromoPage.module.scss'

type PromoEvent = {
  id: string
  name: string
  currencyName: string
  currencySymbol: UploadedImage | null
  themeBrand: string | null
  themeText: string | null
  themeSurface: string | null
  themeHighlight: string | null
}

type PromoStand = {
  id: string
  name: string
  slogan: string | null
  coverImage: UploadedImage | null
  logo: UploadedImage | null
  numbers: { eventId: string; number: number; showOnMap: boolean }[]
}

type PromoProduct = {
  id: string
  name: string
  description: string | null
  ingredients: string[]
  allergens: string[]
  isFrozen: boolean
  price: number
  coverImage: UploadedImage | null
  gallery: UploadedImage[]
}

type PromoMenuItem = {
  id: string
  sequenceOrder: number
  priceOverride: number | null
  product: PromoProduct | null
}

type PromoSlide = {
  key: string
  productKey: string
  imageUrl: string
  name: string
  description: string | null
  ingredients: string[]
  allergens: string[]
  isFrozen: boolean
  price: number
}

type PromoEntry = {
  key: string
  name: string
  description: string | null
  ingredients: string[]
  allergens: string[]
  isFrozen: boolean
  price: number
  firstSlideIndex: number | null
}

const DEFAULT_SECONDS = 8

function slideSeconds(search: string): number {
  const param = new URLSearchParams(search).get('seconds')
  /* `Number(null)` e `Number('')` valgono 0: senza parametro (o vuoto)
     deve valere il default, non il minimo di 3 secondi. */
  if (param === null || param.trim() === '') return DEFAULT_SECONDS
  const raw = Number(param)
  if (!Number.isFinite(raw)) return DEFAULT_SECONDS
  return Math.min(60, Math.max(3, Math.round(raw)))
}

function formatPrice(value: number): string {
  return value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function allergenLabel(code: string): string {
  return ALLERGEN_LABELS[code] ?? code
}

/** Una slide per ogni foto del prodotto (copertina + galleria), nell'ordine. */
function buildPromo(items: PromoMenuItem[]): { slides: PromoSlide[]; entries: PromoEntry[] } {
  const sorted = items
    .slice()
    .sort((a, b) => (a.sequenceOrder ?? 0) - (b.sequenceOrder ?? 0) || (a.product?.name ?? '').localeCompare(b.product?.name ?? '', 'it'))

  const slides: PromoSlide[] = []
  const entries: PromoEntry[] = []

  for (const item of sorted) {
    const product = item.product
    if (!product) continue

    const price = item.priceOverride ?? product.price
    const seen = new Set<string>()
    const images = [product.coverImage, ...(product.gallery ?? [])]
      .map((img) => img?.url ?? '')
      .filter((url) => {
        if (!url || seen.has(url)) return false
        seen.add(url)
        return true
      })

    const firstSlideIndex = images.length > 0 ? slides.length : null
    for (const [index, url] of images.entries()) {
      slides.push({
        key: `${item.id}-${index}`,
        productKey: item.id,
        imageUrl: url,
        name: product.name,
        description: product.description,
        ingredients: product.ingredients ?? [],
        allergens: product.allergens ?? [],
        isFrozen: product.isFrozen ?? false,
        price,
      })
    }

    entries.push({
      key: item.id,
      name: product.name,
      description: product.description,
      ingredients: product.ingredients ?? [],
      allergens: product.allergens ?? [],
      isFrozen: product.isFrozen ?? false,
      price,
      firstSlideIndex,
    })
  }

  return { slides, entries }
}

/** Pagina promo di uno stand per monitor/TV autonomo (24/28"): menu completo
 *  sempre visibile a destra e slideshow delle foto dei prodotti a sinistra, con
 *  immagine, descrizione, ingredienti e allergeni ben leggibili a distanza.
 *  Route standalone (nessun layout, nessuna chrome) registrata sia nel router
 *  operatore sia nella PWA clienti. */
export function StandPromoPage() {
  const { eventId, standId } = useParams<{ eventId: string; standId: string }>()
  const { search } = useLocation()
  useKeepAlive()

  const [event, setEvent] = useState<PromoEvent | null>(null)
  const [stand, setStand] = useState<PromoStand | null>(null)
  const [slides, setSlides] = useState<PromoSlide[]>([])
  const [entries, setEntries] = useState<PromoEntry[]>([])
  const [slideIndex, setSlideIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const seconds = useMemo(() => slideSeconds(search), [search])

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
    [event],
  )

  useEventTheme(themeData)

  const load = useCallback(async () => {
    if (!eventId || !standId) return
    setLoading(true)
    setError(null)
    try {
      const [eventRes, standRes, productsRes] = await Promise.all([
        apiRequest<{ item: PromoEvent }>(`/events/${eventId}`),
        apiRequest<{ item: PromoStand }>(`/stands/${standId}`),
        apiRequest<{ items: PromoMenuItem[] }>(`/event-products?eventId=${eventId}&standId=${standId}`),
      ])
      const promo = buildPromo(productsRes.items ?? [])
      setEvent(eventRes.item)
      setStand(standRes.item)
      setSlides(promo.slides)
      setEntries(promo.entries)
      setSlideIndex(0)
    } catch {
      setError('Impossibile caricare il menu dello stand.')
    } finally {
      setLoading(false)
    }
  }, [eventId, standId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (paused || slides.length <= 1) return
    const timer = setInterval(() => {
      setSlideIndex((i) => (i + 1) % slides.length)
    }, seconds * 1000)
    return () => clearInterval(timer)
  }, [paused, slides.length, seconds])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setSlideIndex((i) => (slides.length ? (i + 1) % slides.length : 0))
      } else if (e.key === 'ArrowLeft') {
        setSlideIndex((i) => (slides.length ? (i - 1 + slides.length) % slides.length : 0))
      } else if (e.key === ' ') {
        e.preventDefault()
        setPaused((p) => !p)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [slides.length])

  const safeIndex = slides.length ? slideIndex % slides.length : 0
  const active = slides[safeIndex] ?? null
  const standNumber = stand?.numbers?.find((n) => n.eventId === eventId)?.number ?? null
  const standImage = stand?.logo ?? stand?.coverImage ?? null

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        {standImage?.url ? (
          <img className={styles.logo} src={standImage.url} alt="" />
        ) : (
          <span className={styles.logoFallback} aria-hidden="true">
            {(stand?.name ?? 'S').charAt(0).toUpperCase()}
          </span>
        )}
        <div className={styles.identity}>
          <div className={styles.eyebrow}>
            {event?.name ?? 'Street Food Events'}
            {standNumber != null && <span className={styles.number}>Stand {standNumber}</span>}
          </div>
          <h1 className={styles.standName}>{stand?.name ?? 'Menu dello stand'}</h1>
          {stand?.slogan && <p className={styles.slogan}>{stand.slogan}</p>}
        </div>
        <div className={styles.headerBadge}>
          <span className={styles.headerBadgeLabel}>Menu completo</span>
          <span className={styles.headerBadgeCount}>{entries.length} prodotti</span>
        </div>
      </header>

      {loading ? (
        <div className={styles.state}>Caricamento menu…</div>
      ) : error ? (
        <div className={styles.state}>
          <p>{error}</p>
          <button type="button" className={styles.retry} onClick={() => void load()}>
            Riprova
          </button>
        </div>
      ) : (
        <div className={styles.body}>
          <section className={styles.stage} aria-label="Slideshow prodotti">
            {active ? (
              <>
                <div className={styles.photoWrap}>
                  <img
                    className={styles.photo}
                    src={active.imageUrl}
                    alt={`${active.name} — foto ${safeIndex + 1} di ${slides.length}`}
                  />
                </div>

                <div className={styles.slideInfo}>
                  <div className={styles.slideTitleRow}>
                    <div>
                      <h2 className={styles.productName}>{active.name}</h2>
                      {active.isFrozen && <span className={styles.frozen}>Surgelato</span>}
                    </div>
                    {active.price > 0 && event && (
                      <div className={styles.price}>
                        {formatPrice(active.price)}
                        <CurrencyDisplay currencyName={event.currencyName} currencySymbol={event.currencySymbol} />
                      </div>
                    )}
                  </div>

                  {active.description && (
                    <div
                      className={styles.description}
                      dangerouslySetInnerHTML={{ __html: active.description }}
                    />
                  )}
                  {active.ingredients.length > 0 && (
                    <p className={styles.ingredients}>
                      <span>Ingredienti:</span> {active.ingredients.join(', ')}
                    </p>
                  )}

                  <div className={styles.allergenBlock}>
                    <span className={styles.allergenTitle}>Allergeni</span>
                    {active.allergens.length > 0 ? (
                      <div className={styles.allergenList}>
                        {active.allergens.map((code) => (
                          <span key={code} className={styles.allergen}>
                            {allergenLabel(code)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className={styles.noAllergens}>Nessun allergene dichiarato</span>
                    )}
                  </div>
                </div>

                <div className={styles.controls}>
                  <div className={styles.dots} aria-label="Foto disponibili">
                    {slides.map((slide, idx) => (
                      <button
                        key={slide.key}
                        type="button"
                        className={`${styles.dot} ${idx === safeIndex ? styles.dotActive : ''}`}
                        aria-label={`Vai alla foto ${idx + 1}: ${slide.name}`}
                        aria-current={idx === safeIndex ? 'true' : undefined}
                        onClick={() => setSlideIndex(idx)}
                      />
                    ))}
                  </div>
                  <span className={styles.counter}>
                    {safeIndex + 1} / {slides.length}
                  </span>
                  <button
                    type="button"
                    className={styles.controlBtn}
                    onClick={() => setSlideIndex((i) => (i - 1 + slides.length) % slides.length)}
                    aria-label="Foto precedente"
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    className={styles.controlBtn}
                    onClick={() => setPaused((p) => !p)}
                    aria-label={paused ? 'Riprendi slideshow' : 'Metti in pausa slideshow'}
                  >
                    {paused ? '▶' : '❚❚'}
                  </button>
                  <button
                    type="button"
                    className={styles.controlBtn}
                    onClick={() => setSlideIndex((i) => (i + 1) % slides.length)}
                    aria-label="Foto successiva"
                  >
                    ▶
                  </button>
                </div>
              </>
            ) : (
              <div className={styles.emptyStage}>
                <h2>Nessuna foto prodotto disponibile</h2>
                <p>Il menu completo è comunque elencato qui accanto.</p>
              </div>
            )}
          </section>

          <aside className={styles.menuPanel} aria-label="Menu completo dello stand">
            <div className={styles.menuHeader}>
              <h2>Il nostro menu</h2>
              <span>{entries.length} prodotti</span>
            </div>
            <ul className={styles.menuList}>
              {entries.map((entry) => (
                <li
                  key={entry.key}
                  className={`${styles.menuItem} ${active?.productKey === entry.key ? styles.menuItemActive : ''}`}
                >
                  <button
                    type="button"
                    className={styles.menuItemButton}
                    disabled={entry.firstSlideIndex == null}
                    onClick={() => {
                      if (entry.firstSlideIndex != null) setSlideIndex(entry.firstSlideIndex)
                    }}
                  >
                    <div className={styles.menuItemTop}>
                      <span className={styles.menuItemName}>
                        {entry.name}
                        {entry.isFrozen && <span className={styles.menuFrozen}> ❄</span>}
                      </span>
                      {entry.price > 0 && event && (
                        <span className={styles.menuPrice}>
                          {formatPrice(entry.price)}
                          <CurrencyDisplay currencyName={event.currencyName} currencySymbol={event.currencySymbol} />
                        </span>
                      )}
                    </div>
                    {entry.description && (
                      <div
                        className={styles.menuDescription}
                        dangerouslySetInnerHTML={{ __html: entry.description }}
                      />
                    )}
                    {entry.allergens.length > 0 && (
                      <div className={styles.menuAllergens}>
                        {entry.allergens.map((code) => (
                          <span key={code} className={styles.menuAllergen}>
                            {allergenLabel(code)}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </div>
  )
}
