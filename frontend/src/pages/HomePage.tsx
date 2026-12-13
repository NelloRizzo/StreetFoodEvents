import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { apiRequest } from '../lib/api'
import { BlogNewsAside } from '../components/BlogNewsAside'
import { useAuth } from '../features/auth/auth-context'
import { trackEventClick } from '../lib/analytics'
import homeStyles from './HomePage.module.scss'

type UploadedImage = {
  url: string
  publicId: string
  width: number
  height: number
  format: string
  bytes: number
}

type EventItem = {
  id: string
  name: string
  location: { label: string; city?: string | null }
  startDate: string
  endDate: string
  shortDescription: string | null
  coverImage: UploadedImage | null
  logo: UploadedImage | null
}

const dayMonth = (iso: string) =>
  new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })

const fullDate = (iso: string) =>
  new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })

const dateRange = (ev: EventItem) => {
  const start = new Date(ev.startDate)
  const end = new Date(ev.endDate)
  if (start.toDateString() === end.toDateString()) return fullDate(ev.startDate)
  return `${dayMonth(ev.startDate)} – ${dayMonth(ev.endDate)} ${end.getFullYear()}`
}

const place = (ev: EventItem) =>
  `${ev.location.label}${ev.location.city ? `, ${ev.location.city}` : ''}`

export function HomePage() {
  const { isAuthenticated } = useAuth()
  const [events, setEvents] = useState<EventItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [now] = useState(() => Date.now())

  useEffect(() => {
    apiRequest<{ items: EventItem[] }>('/events?public=true')
      .then((data) => {
        setEvents(data.items)
        setIsLoading(false)
      })
      .catch(() => setIsLoading(false))
  }, [])

  const isFinished = (ev: EventItem) => {
    const endOfDay = new Date(ev.endDate)
    endOfDay.setHours(23, 59, 59, 999)
    return endOfDay.getTime() < now
  }

  const isLive = (ev: EventItem) => {
    const start = new Date(ev.startDate)
    start.setHours(0, 0, 0, 0)
    return start.getTime() <= now && !isFinished(ev)
  }

  const upcomingEvents = events
    .filter((ev) => !isFinished(ev))
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())

  const finishedEvents = events
    .filter(isFinished)
    .sort((a, b) => new Date(b.endDate).getTime() - new Date(a.endDate).getTime())
    .slice(0, 3)

  const featured = upcomingEvents.find(isLive) ?? upcomingEvents[0] ?? null

  return (
    <main className={homeStyles.page}>
      <section className={homeStyles.hero}>
        {featured?.coverImage?.url ? (
          <img className={homeStyles.heroBackdrop} src={featured.coverImage.url} alt="" aria-hidden="true" />
        ) : null}
        <div className={homeStyles.heroOverlay} aria-hidden="true" />
        <div className={`page-shell ${homeStyles.heroInner}`}>
          <div className={homeStyles.heroCopy}>
            <span className={homeStyles.heroEyebrow}>Street food in piazza</span>
            <h1 className={homeStyles.heroTitle}>
              Il gusto si muove.
              <br />
              Tu ordini dal telefono.
            </h1>
            <p className={homeStyles.heroText}>
              Sfoglia i menu degli stand, carica i token al banco cambio e ordina in pochi tocchi.
              Nessuna app da installare, nessuna fila da indovinare.
            </p>
            <div className={homeStyles.heroActions}>
              <a className={homeStyles.heroPrimary} href="#eventi">
                Scopri gli eventi
              </a>
              <a className={homeStyles.heroSecondary} href="#come-funziona">
                Come funziona
              </a>
            </div>
            <ul className={homeStyles.heroFacts}>
              <li>
                <strong>{upcomingEvents.length}</strong>
                <span>{upcomingEvents.length === 1 ? 'evento in programma' : 'eventi in programma'}</span>
              </li>
              <li>
                <strong>30s</strong>
                <span>dal QR al menu</span>
              </li>
              <li>
                <strong>0</strong>
                <span>app da installare</span>
              </li>
            </ul>
          </div>

          {!featured && (
            <div className={homeStyles.heroCard}>
              <span className={homeStyles.heroCardEyebrow}>Dentro l&apos;evento</span>
              <ul className={homeStyles.heroCardList}>
                <li>
                  <span aria-hidden="true">🍽️</span>
                  <div>
                    <strong>Menu degli stand</strong>
                    <span>Per stand o per categoria, sempre aggiornato.</span>
                  </div>
                </li>
                <li>
                  <span aria-hidden="true">🗺️</span>
                  <div>
                    <strong>Mappa della piazza</strong>
                    <span>Trova lo stand giusto senza girare a vuoto.</span>
                  </div>
                </li>
                <li>
                  <span aria-hidden="true">📸</span>
                  <div>
                    <strong>Photo booth e galleria</strong>
                    <span>Scatta, ritrova e condividi le foto dell&apos;evento.</span>
                  </div>
                </li>
                <li>
                  <span aria-hidden="true">🎯</span>
                  <div>
                    <strong>Contest e badge</strong>
                    <span>Gioca con i punti di interesse e colleziona i riconoscimenti.</span>
                  </div>
                </li>
              </ul>
            </div>
          )}

          {featured && (
            <Link
              to={`/events/${featured.id}`}
              className={homeStyles.heroFeature}
              onClick={() =>
                trackEventClick({ eventId: featured.id, eventName: featured.name, section: 'home_hero' })
              }
            >
              <div className={homeStyles.heroFeatureCover}>
                {featured.coverImage?.url ? (
                  <img src={featured.coverImage.url} alt="" />
                ) : featured.logo?.url ? (
                  <img className={homeStyles.heroFeatureLogo} src={featured.logo.url} alt="" />
                ) : (
                  <div className={homeStyles.heroFeaturePlaceholder} aria-hidden="true">
                    🍔
                  </div>
                )}
                <span
                  className={`${homeStyles.heroFeatureTag} ${isLive(featured) ? homeStyles.heroFeatureTagLive : ''}`}
                >
                  {isLive(featured) ? 'In corso ora' : 'Prossimo evento'}
                </span>
              </div>
              <div className={homeStyles.heroFeatureBody}>
                <strong className={homeStyles.heroFeatureName}>{featured.name}</strong>
                <span className={homeStyles.heroFeatureMeta}>{dateRange(featured)}</span>
                <span className={homeStyles.heroFeatureMeta}>{place(featured)}</span>
                <span className={homeStyles.heroFeatureCta}>
                  Apri l&apos;evento <span aria-hidden="true">→</span>
                </span>
              </div>
            </Link>
          )}
        </div>
      </section>

      <section id="come-funziona" className={homeStyles.steps}>
        <div className="page-shell">
          <div className={homeStyles.stepsHead}>
            <span className={`eyebrow ${homeStyles.eyebrowStart}`}>Come funziona</span>
            <h2 className={homeStyles.sectionTitle}>Tre passi, zero attese</h2>
            <p className={homeStyles.sectionCopy}>
              Il menu è aperto a tutti, l&apos;ordine richiede l&apos;accesso: così puoi seguire il
              tuo ordine fino al banco.
            </p>
          </div>

          <ol className={homeStyles.stepGrid}>
            <li className={homeStyles.stepCard}>
              <span className={homeStyles.stepNumber}>01</span>
              <span className={homeStyles.stepIcon} aria-hidden="true">
                📷
              </span>
              <strong>Inquadra il QR</strong>
              <p>Trovi il codice sul posto o sulla pagina dell&apos;evento. Nessuna installazione.</p>
            </li>
            <li className={homeStyles.stepCard}>
              <span className={homeStyles.stepNumber}>02</span>
              <span className={homeStyles.stepIcon} aria-hidden="true">
                🍽️
              </span>
              <strong>Scegli dal menu</strong>
              <p>Menu per stand o per categoria, con i prezzi in euro o nella moneta dell&apos;evento.</p>
            </li>
            <li className={homeStyles.stepCard}>
              <span className={homeStyles.stepNumber}>03</span>
              <span className={homeStyles.stepIcon} aria-hidden="true">
                🔔
              </span>
              <strong>Ordina e segui</strong>
              <p>L&apos;ordine entra in coda e ti avvisa quando è pronto. Niente nome gridato.</p>
            </li>
          </ol>

          <div className={homeStyles.tokenNote}>
            <span className={homeStyles.tokenIcon} aria-hidden="true">
              🪙
            </span>
            <div>
              <strong>I token sono la moneta dell&apos;evento</strong>
              <p>
                Li carichi al banco cambio e li spendi agli stand. Restano nel tuo portafoglio
                dell&apos;evento: un solo saldo, anche cambiando cassa.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="eventi" className={homeStyles.events}>
        <div className="page-shell">
          <div className={homeStyles.layout}>
            <div className={homeStyles.mainColumn}>
              <div className={homeStyles.showcaseHeader}>
                <span className={`eyebrow ${homeStyles.eyebrowStart}`}>Agenda</span>
                <h2 className={homeStyles.showcaseTitle}>Eventi in programma</h2>
                <p className={homeStyles.showcaseCopy}>
                  Scopri gli eventi di street food, esplora stand e menu.
                </p>
              </div>

              {isLoading && <p className={homeStyles.empty}>Caricamento...</p>}

              {!isLoading && upcomingEvents.length === 0 && (
                <div className={homeStyles.emptyCard}>
                  <span aria-hidden="true">🍂</span>
                  <strong>Nessun evento in programma al momento.</strong>
                  <p>Torna presto: la prossima piazza sta scaldando i fuochi.</p>
                </div>
              )}

              <div className={homeStyles.eventGrid}>
                {upcomingEvents.map((event) => (
                  <Link
                    key={event.id}
                    to={`/events/${event.id}`}
                    className={homeStyles.eventCard}
                    onClick={() =>
                      trackEventClick({ eventId: event.id, eventName: event.name, section: 'home' })
                    }
                  >
                    <div className={homeStyles.cardCover}>
                      {event.coverImage?.url ? (
                        <img src={event.coverImage.url} alt="" />
                      ) : (
                        <div className={homeStyles.cardCoverPlaceholder} aria-hidden="true">
                          🍴
                        </div>
                      )}
                      <span
                        className={`${homeStyles.cardStatus} ${isLive(event) ? homeStyles.cardStatusLive : ''}`}
                      >
                        {isLive(event) ? 'In corso' : 'In programma'}
                      </span>
                      {event.coverImage?.url && event.logo?.url && (
                        <div className={homeStyles.cardLogoBadge}>
                          <img src={event.logo.url} alt={`${event.name} logo`} />
                        </div>
                      )}
                      {!event.coverImage?.url && event.logo?.url && (
                        <div className={homeStyles.cardLogoBadge}>
                          <img src={event.logo.url} alt={`${event.name} logo`} />
                        </div>
                      )}
                    </div>
                    <div className={homeStyles.cardBody}>
                      <span className={homeStyles.cardDate}>{dateRange(event)}</span>
                      <strong className={homeStyles.eventName}>{event.name}</strong>
                      {event.shortDescription && (
                        <span
                          className={homeStyles.eventDesc}
                          dangerouslySetInnerHTML={{ __html: event.shortDescription }}
                        />
                      )}
                      <div className={homeStyles.cardFooter}>
                        <span className={homeStyles.eventLocation}>{place(event)}</span>
                        <span className={homeStyles.cardArrow} aria-hidden="true">
                          →
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>

              {finishedEvents.length > 0 && (
                <section className={homeStyles.pastSection}>
                  <h3 className={homeStyles.pastTitle}>Eventi terminati</h3>
                  <div className={homeStyles.pastList}>
                    {finishedEvents.map((event) => (
                      <Link
                        key={event.id}
                        to={`/events/${event.id}`}
                        className={homeStyles.pastItem}
                        onClick={() =>
                          trackEventClick({ eventId: event.id, eventName: event.name, section: 'home_past' })
                        }
                      >
                        {event.logo?.url && (
                          <img className={homeStyles.pastLogo} src={event.logo.url} alt="" />
                        )}
                        <span className={homeStyles.pastName}>{event.name}</span>
                        <span className={homeStyles.pastDate}>{dateRange(event)}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {!isAuthenticated && (
                <div className={homeStyles.ctaSection}>
                  <div className={homeStyles.ctaCopy}>
                    <strong>Salva gli eventi che ti piacciono</strong>
                    <p>Con un account metti gli eventi fra i preferiti e ordini senza rifare i dati.</p>
                  </div>
                  <div className={homeStyles.ctaActions}>
                    <Link to="/register" className={homeStyles.ctaPrimary}>
                      Registrati
                    </Link>
                    <Link to="/login" className={homeStyles.ctaSecondary}>
                      Accedi
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <aside className={homeStyles.aside}>
              <BlogNewsAside />
            </aside>
          </div>
        </div>
      </section>
    </main>
  )
}
