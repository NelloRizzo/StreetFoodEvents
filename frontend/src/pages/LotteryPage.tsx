import { useEffect, useState } from 'react'

import { DrawReveal } from '../components/DrawReveal'
import { fetchActiveDraw, registerDrawTicket, type ActiveDraw } from '../lib/draws'
import styles from './LotteryPage.module.scss'

/* Pagina pubblica della lotteria (raggiunta dal QR nel pannello admin).
   Il visitatore registra il codice del proprio cartoncino: registrarlo non
   dichiara la proprietà, lo ammette soltanto al sorteggio. Nessun dato
   personale, nessun account, nessun elenco di biglietti in risposta. */

const STORAGE_KEY = 'sfe_lottery_codes'

type StoredTicket = {
  drawId: string
  code: string
  registeredAt: string
}

type Feedback = {
  kind: 'success' | 'info' | 'error'
  message: string
}

function readStored(): StoredTicket[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is StoredTicket =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as StoredTicket).drawId === 'string' &&
        typeof (item as StoredTicket).code === 'string',
    )
  } catch {
    return []
  }
}

function writeStored(items: StoredTicket[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    /* Storage pieno o disabilitato: la registrazione è già andata a buon fine,
       si perde solo la memoria locale dell'elenco. */
  }
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function LotteryPage() {
  const [draw, setDraw] = useState<ActiveDraw | null>(null)
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [stored, setStored] = useState<StoredTicket[]>(readStored)

  useEffect(() => {
    let cancelled = false

    const load = () => {
      fetchActiveDraw()
        .then((res) => {
          if (cancelled) return
          setDraw(res.item)
        })
        .catch(() => {
          if (cancelled) return
          setDraw(null)
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }

    load()
    /* Polling: l'estrazione può arrivare mentre la pagina è aperta (il QR è
       spesso dietro al bancone). 5 s come la slideshow. */
    const id = setInterval(load, 5000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  const myTickets = draw ? stored.filter((ticket) => ticket.drawId === draw.id) : []
  const drawnCode = draw?.drawnTicketCode ?? null
  const registrationOpen = draw?.phase === 'registration'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    /* Doppio controllo: il form sparisce in fase estrazione, ma una risposta
       lenta o un doppio invio non deve riaprire le registrazioni. */
    if (!draw || draw.phase !== 'registration' || submitting) return
    const code = draft.trim().toUpperCase()
    if (!code) {
      setFeedback({ kind: 'error', message: 'Inserisci il codice del tuo biglietto.' })
      return
    }

    setSubmitting(true)
    setFeedback(null)
    try {
      const res = await registerDrawTicket(code)
      setStored((current) => {
        const next = current.filter(
          (ticket) => !(ticket.drawId === draw.id && ticket.code === res.item.code),
        )
        next.unshift({
          drawId: draw.id,
          code: res.item.code,
          registeredAt: new Date().toISOString(),
        })
        /* Memoria del dispositivo, non un archivio: le ultime 20 bastano a
           ricordarsi i propri biglietti senza crescere all'infinito. */
        const capped = next.slice(0, 20)
        writeStored(capped)
        return capped
      })
      setDraft('')
      setFeedback(
        res.alreadyInPlay
          ? {
              kind: 'info',
              message: `Il biglietto ${res.item.code} era già in gioco: concorre all'estrazione.`,
            }
          : {
              kind: 'success',
              message: `Biglietto ${res.item.code} registrato: concorre all'estrazione.`,
            },
      )
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Registrazione non riuscita. Riprova o rivolgiti allo stand.',
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className={`page-shell ${styles.page}`}>
      <section className={styles.hero}>
        <span className="eyebrow">Lotteria</span>
        <h1 className={styles.title}>{draw ? draw.name : 'Registra il tuo biglietto'}</h1>
        <p className={styles.subtitle}>
          {draw && !registrationOpen
            ? 'Le registrazioni sono chiuse: i biglietti ammessi concorrono all’estrazione. Il premio si ritira allo stand con il biglietto originale.'
            : 'Registra il codice del tuo biglietto per partecipare all’estrazione. La registrazione è anonima: ammette il cartoncino al sorteggio, il premio si ritira allo stand con il biglietto originale.'}
        </p>
        {draw && (
          <div className={styles.heroMeta}>
            <span>
              <strong>{draw.counts.inPlay}</strong> biglietti in gioco
            </span>
            {draw.date && <span>Estrazione: {formatDate(draw.date)}</span>}
          </div>
        )}
      </section>

      {loading ? null : !draw ? (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Nessuna lotteria attiva</h2>
          <p className={styles.cardText}>
            Al momento non c&apos;è un&apos;estrazione in corso. Torna a trovarci durante
            l&apos;evento.
          </p>
        </section>
      ) : (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Il tuo biglietto</h2>
            {registrationOpen ? (
              <>
                <p className={styles.cardText}>
                  Trovi il codice stampato sul cartoncino. Puoi registrarlo una volta sola: da quel
                  momento il biglietto entra nel sorteggio.
                </p>
                <form className={styles.form} onSubmit={handleSubmit}>
                  <label className={styles.field} htmlFor="lottery-code">
                    Codice biglietto
                  </label>
                  <div className={styles.inputRow}>
                    <input
                      id="lottery-code"
                      className={styles.input}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value.toUpperCase())}
                      placeholder="Es. AB12"
                      maxLength={64}
                      autoComplete="off"
                      inputMode="text"
                      disabled={submitting}
                    />
                    <button className={styles.submitBtn} type="submit" disabled={submitting}>
                      {submitting ? 'Registrazione...' : 'Registra biglietto'}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <p className={styles.cardText}>
                Le registrazioni sono chiuse: non è più possibile aggiungere biglietti. Se hai già
                registrato il tuo codice, resta in attesa dell&apos;estrazione qui sotto.
              </p>
            )}
            {feedback && (
              <p
                className={`${styles.feedback} ${
                  feedback.kind === 'error'
                    ? styles.feedbackError
                    : feedback.kind === 'info'
                      ? styles.feedbackInfo
                      : styles.feedbackSuccess
                }`}
                role="status"
                aria-live="polite"
              >
                {feedback.message}
              </p>
            )}

            {myTickets.length > 0 && (
              <div className={styles.myTickets}>
                <h3 className={styles.myTicketsTitle}>I tuoi biglietti registrati</h3>
                <ul className={styles.ticketList}>
                  {myTickets.map((ticket) => {
                    const isDrawn = drawnCode === ticket.code
                    return (
                      <li key={ticket.code} className={styles.ticketItem}>
                        <span className={styles.ticketCode}>{ticket.code}</span>
                        <span
                          className={`${styles.pill} ${
                            isDrawn ? styles.pillDrawn : styles.pillInPlay
                          }`}
                        >
                          {isDrawn ? 'Estratto!' : 'In gioco'}
                        </span>
                      </li>
                    )
                  })}
                </ul>
                <p className={styles.smallNote}>
                  L&apos;elenco è solo una memoria su questo dispositivo. Per il premio serve
                  sempre il biglietto cartaceo.
                </p>
              </div>
            )}
          </section>

          <section className={`${styles.card} ${styles.resultCard}`}>
            <h2 className={styles.cardTitle}>Ultimo biglietto estratto</h2>
            {draw.drawnClaimed ? (
              <p className={styles.cardText}>
                L&apos;ultimo biglietto estratto è già stato ritirato: il codice non viene più
                mostrato. Alla prossima estrazione qui comparirà il nuovo vincitore.
              </p>
            ) : drawnCode ? (
              <>
                <DrawReveal code={drawnCode} active className={styles.drawnCode} />
                <p className={styles.drawnMeta}>
                  {formatDate(draw.drawnAt)}
                  {draw.drawnScope === 'all' ? ' · estrazione tra tutti i biglietti' : ''}
                </p>
                <p className={styles.cardText}>
                  Se il tuo codice è questo, presentati allo stand con il biglietto originale
                  per ritirare il premio.
                </p>
              </>
            ) : (
              <p className={styles.cardText}>
                L&apos;estrazione non è ancora avvenuta. Resta su questa pagina: il codice
                apparirà qui appena verrà estratto.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
