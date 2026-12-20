import { useEffect, useMemo, useRef, useState } from 'react'

import { ConfirmModal } from '../components/ConfirmModal'
import { QRCodeDownload } from '../components/QRCodeDownload'
import {
  addDrawTickets,
  claimDrawnTicket,
  createDraw,
  deleteAllDrawTickets,
  deleteDraw,
  deleteDrawTicket,
  deleteDrawTickets,
  extractDrawTicket,
  fetchDrawHistory,
  fetchDrawTickets,
  fetchDraws,
  resetDraw,
  setAllDrawTicketsInPlay,
  setDrawTicketsInPlay,
  updateDraw,
  updateDrawTicket,
  type DrawCounts,
  type DrawHistoryEntry,
  type DrawScope,
  type DrawTicket,
  type TicketDraw,
  type TicketFilter,
} from '../lib/draws'
import styles from './TicketDrawsPage.module.scss'

type ModalState = {
  open: boolean
  variant: 'alert' | 'confirm'
  title: string
  message: string
  onConfirm?: () => void
  danger?: boolean
}

const EMPTY_COUNTS: DrawCounts = {
  total: 0,
  inPlay: 0,
  drawn: 0,
  available: 0,
  locked: 0,
  availableAll: 0,
}

const FILTERS: { value: TicketFilter; label: string }[] = [
  { value: 'all', label: 'Tutti' },
  { value: 'inPlay', label: 'In gioco' },
  { value: 'outPlay', label: 'Non in gioco' },
  { value: 'drawn', label: 'Estratti' },
]

function formatDate(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function formatDateTime(value: string | null) {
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

export function TicketDrawsPage() {
  const [draws, setDraws] = useState<TicketDraw[]>([])
  const [selectedDrawId, setSelectedDrawId] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [dateDraft, setDateDraft] = useState('')
  const [savingDraw, setSavingDraw] = useState(false)
  const [deleteDrawTarget, setDeleteDrawTarget] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<TicketDraw | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const [tickets, setTickets] = useState<DrawTicket[]>([])
  const [history, setHistory] = useState<DrawHistoryEntry[]>([])
  const [counts, setCounts] = useState<DrawCounts>(EMPTY_COUNTS)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [filteredTotal, setFilteredTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<TicketFilter>('all')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [loadingTickets, setLoadingTickets] = useState(false)

  const [manualCodes, setManualCodes] = useState('')
  const [importInPlay, setImportInPlay] = useState(false)
  const [adding, setAdding] = useState(false)
  const [uploadInfo, setUploadInfo] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [editTicket, setEditTicket] = useState<DrawTicket | null>(null)
  const [editCode, setEditCode] = useState('')
  const [deleteTicketTarget, setDeleteTicketTarget] = useState<DrawTicket | null>(null)

  const [extracting, setExtracting] = useState(false)
  const [lastResult, setLastResult] = useState<{ code: string; at: string; scope: DrawScope } | null>(
    null,
  )
  const [resetConfirm, setResetConfirm] = useState(false)
  const [claimConfirm, setClaimConfirm] = useState(false)
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false)
  const [putAllInPlayConfirm, setPutAllInPlayConfirm] = useState(false)
  const [deleteAllConfirm, setDeleteAllConfirm] = useState(false)
  const [modal, setModal] = useState<ModalState>({ open: false, variant: 'alert', title: '', message: '' })

  const selectedDraw = useMemo(
    () => draws.find((d) => d.id === selectedDrawId) ?? null,
    [draws, selectedDrawId],
  )

  /* L'ultimo estratto viene dallo snapshot dell'estrazione, così resta
     visibile anche dopo un ricaricamento; `lastResult` copre solo l'istante
     dell'estrazione appena fatta (risposta già in mano, nessuna fetch). */
  const drawnInfo = lastResult
    ?? (selectedDraw?.drawnTicketCode
      ? {
          code: selectedDraw.drawnTicketCode,
          at: selectedDraw.drawnAt ?? '',
          scope: selectedDraw.drawnScope ?? 'inPlay',
        }
      : null)

  const showAlert = (title: string, message: string) =>
    setModal({ open: true, variant: 'alert', title, message })

  const loadDraws = async () => {
    try {
      const res = await fetchDraws()
      setDraws(res.items)
      setSelectedDrawId((prev) => {
        if (prev && res.items.some((d) => d.id === prev)) return prev
        const active = res.items.find((d) => d.isActive)
        return active?.id ?? res.items[0]?.id ?? null
      })
    } catch {
      showAlert('Errore', 'Caricamento estrazioni non riuscito.')
    }
  }

  const loadTickets = async (drawId: string) => {
    setLoadingTickets(true)
    try {
      const res = await fetchDrawTickets(drawId, { search, filter, page, limit: 50 })
      setTickets(res.items)
      setCounts(res.counts)
      setPage(res.page)
      setTotalPages(res.totalPages)
      setFilteredTotal(res.filteredTotal)
    } catch {
      showAlert('Errore', 'Caricamento biglietti non riuscito.')
    } finally {
      setLoadingTickets(false)
    }
  }

  const loadHistory = async (drawId: string) => {
    try {
      const res = await fetchDrawHistory(drawId)
      setHistory(res.items)
    } catch {
      showAlert('Errore', 'Caricamento storico non riuscito.')
    }
  }

  useEffect(() => {
    void loadDraws()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* Lo storico segue l'estrazione selezionata e sopravvive agli azzeramenti:
     si ricarica al cambio di selezione e dopo estrazione/ritiro. */
  useEffect(() => {
    if (!selectedDrawId) {
      setHistory([])
      return
    }
    void loadHistory(selectedDrawId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDrawId])

  /* Il filtro di ricerca cambia una query string: un debounce evita una
     richiesta per ogni tasto premuto su liste da migliaia di biglietti. */
  useEffect(() => {
    if (!selectedDrawId) {
      setTickets([])
      setCounts(EMPTY_COUNTS)
      setTotalPages(1)
      setFilteredTotal(0)
      return
    }
    const timer = setTimeout(() => {
      void loadTickets(selectedDrawId)
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDrawId, search, filter, page])

  useEffect(() => {
    setSelectedIds(new Set())
  }, [selectedDrawId, search, filter, page])

  /* Cambiando estrazione il risultato precedente non c'entra più: si riparte
     dallo snapshot della nuova (o da niente). */
  useEffect(() => {
    setLastResult(null)
  }, [selectedDrawId])

  const refreshDrawsSilently = () => {
    fetchDraws()
      .then((res) => setDraws(res.items))
      .catch(() => {})
  }

  const handleCreateDraw = async () => {
    const name = nameDraft.trim()
    if (!name || savingDraw) return
    setSavingDraw(true)
    try {
      const res = await createDraw({ name, date: dateDraft || null })
      setNameDraft('')
      setDateDraft('')
      await loadDraws()
      setSelectedDrawId(res.item.id)
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Creazione estrazione non riuscita.')
    } finally {
      setSavingDraw(false)
    }
  }

  const openRenameDraw = (draw: TicketDraw) => {
    setRenameTarget(draw)
    setRenameDraft(draw.name)
  }

  const confirmRenameDraw = async () => {
    if (!renameTarget) return
    const name = renameDraft.trim()
    if (!name) {
      showAlert('Errore', 'Il nome non può essere vuoto.')
      return
    }
    try {
      await updateDraw(renameTarget.id, { name })
      setRenameTarget(null)
      await loadDraws()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Rinomina non riuscita.')
    }
  }

  const handleActivateDraw = async (draw: TicketDraw) => {
    try {
      const activating = !draw.isActive
      await updateDraw(draw.id, { isActive: activating })
      await loadDraws()
      /* Appena attivata, l'estrazione diventa quella selezionata: senza,
         `loadDraws` conserva la selezione precedente (che esiste ancora) e
         la sezione biglietti continua a mostrare quella vecchia. La
         disattivazione invece non cambia selezione: l'estrazione resta
         gestibile, è solo più attiva in slideshow. */
      if (activating) setSelectedDrawId(draw.id)
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Attivazione non riuscita.')
    }
  }

  const handleSetPhase = async (draw: TicketDraw, phase: 'registration' | 'draw') => {
    try {
      await updateDraw(draw.id, { phase })
      await loadDraws()
      if (phase === 'registration') {
        showAlert(
          'Registrazione aperta',
          'Nella slideshow compare il QR per /lotteria e i visitatori possono registrare il proprio biglietto finché non chiudi la registrazione.',
        )
      } else {
        showAlert(
          'Registrazione chiusa',
          'Le registrazioni sono chiuse: in slideshow si vede l\'attesa/estrazione e la pagina /lotteria non accetta più nuove registrazioni.',
        )
      }
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Aggiornamento fase non riuscito.')
    }
  }

  const confirmDeleteDraw = async () => {
    if (!deleteDrawTarget) return
    try {
      await deleteDraw(deleteDrawTarget)
      if (selectedDrawId === deleteDrawTarget) setSelectedDrawId(null)
      setDeleteDrawTarget(null)
      await loadDraws()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Eliminazione non riuscita.')
    }
  }

  const addCodes = async (codes: string[], source: string) => {
    if (!selectedDrawId || codes.length === 0 || adding) return
    setAdding(true)
    try {
      const res = await addDrawTickets(selectedDrawId, codes, importInPlay)
      setUploadInfo(
        `${source}: ${res.created} aggiunti ${importInPlay ? 'in gioco' : 'non in gioco'}, ${res.skipped} scartati o già presenti (${res.total} righe lette).`,
      )
      setManualCodes('')
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      setUploadInfo(null)
      showAlert('Errore', error instanceof Error ? error.message : 'Inserimento biglietti non riuscito.')
    } finally {
      setAdding(false)
    }
  }

  const handleAddManual = () => {
    const codes = manualCodes
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    if (codes.length === 0) return
    void addCodes(codes, 'Inserimento manuale')
  }

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : ''
      const codes = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      void addCodes(codes, `File «${file.name}»`)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
    reader.onerror = () => showAlert('Errore', 'Lettura del file non riuscita.')
    reader.readAsText(file)
  }

  const toggleSelected = (ticketId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(ticketId)) next.delete(ticketId)
      else next.add(ticketId)
      return next
    })
  }

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      if (tickets.length === 0) return prev
      const allSelected = tickets.every((t) => prev.has(t.id))
      return allSelected ? new Set() : new Set(tickets.map((t) => t.id))
    })
  }

  const handleBulkInPlay = async (inPlay: boolean) => {
    if (!selectedDrawId || selectedIds.size === 0) return
    try {
      const res = await setDrawTicketsInPlay(selectedDrawId, [...selectedIds], inPlay)
      setSelectedIds(new Set())
      setUploadInfo(
        `${res.updated} biglietti ${inPlay ? 'messi in gioco' : 'togliati dal gioco'}.`,
      )
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Aggiornamento non riuscito.')
    }
  }

  /* "Metti in gioco tutti": opera sull'intera tiratura (lato server), non
     sulla selezione della pagina corrente — con migliaia di biglietti
     selezionarli 50 alla volta non e' un flusso reale. Come per il toggle
     singolo/in blocco, rimettere in gioco azzera anche il blocco dei
     vincenti «tra tutti». */
  const confirmPutAllInPlay = async () => {
    if (!selectedDrawId) return
    setPutAllInPlayConfirm(false)
    try {
      const res = await setAllDrawTicketsInPlay(selectedDrawId, true)
      setSelectedIds(new Set())
      setUploadInfo(`${res.updated} biglietti messi in gioco (tutta la tiratura).`)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Aggiornamento non riuscito.')
    }
  }

  const confirmBulkDeleteTickets = async () => {
    if (!selectedDrawId || selectedIds.size === 0) return
    setBulkDeleteConfirm(false)
    try {
      const res = await deleteDrawTickets(selectedDrawId, [...selectedIds])
      setSelectedIds(new Set())
      setUploadInfo(`${res.deleted} biglietti eliminati.`)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Eliminazione non riuscita.')
    }
  }

  const confirmDeleteAllTickets = async () => {
    if (!selectedDrawId) return
    setDeleteAllConfirm(false)
    try {
      const res = await deleteAllDrawTickets(selectedDrawId)
      setSelectedIds(new Set())
      setUploadInfo(`${res.deleted} biglietti eliminati: la tiratura è vuota.`)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Eliminazione non riuscita.')
    }
  }

  const handleToggleTicketInPlay = async (ticket: DrawTicket) => {
    if (!selectedDrawId) return
    try {
      await updateDrawTicket(selectedDrawId, ticket.id, { inPlay: !ticket.inPlay })
      /* Non basta sostituire la riga dal response: i conteggi del riassunto
         (`counts`) vivono nello stato popolato solo da loadTickets. Senza
         ricarica, rimettere in gioco il vincente «tra tutti» lasciava
         "Bloccati: 1" in testata finché un altro evento non ricaricava la
         lista — come già fa il toggle in blocco (handleBulkInPlay). */
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Aggiornamento non riuscito.')
    }
  }

  const openEditTicket = (ticket: DrawTicket) => {
    setEditTicket(ticket)
    setEditCode(ticket.code)
  }

  const confirmEditTicket = async () => {
    if (!selectedDrawId || !editTicket) return
    const code = editCode.trim()
    if (!code) {
      showAlert('Errore', 'Il codice non può essere vuoto.')
      return
    }
    try {
      const res = await updateDrawTicket(selectedDrawId, editTicket.id, { code })
      setTickets((prev) => prev.map((t) => (t.id === editTicket.id ? res.item : t)))
      setEditTicket(null)
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Modifica non riuscita.')
    }
  }

  const confirmDeleteTicket = async () => {
    if (!selectedDrawId || !deleteTicketTarget) return
    try {
      await deleteDrawTicket(selectedDrawId, deleteTicketTarget.id)
      setDeleteTicketTarget(null)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Eliminazione non riuscita.')
    }
  }

  const handleExtract = async (scope: DrawScope) => {
    if (!selectedDrawId || extracting) return
    setExtracting(true)
    try {
      const res = await extractDrawTicket(selectedDrawId, scope)
      setLastResult({
        code: res.ticket.code,
        at: res.item.drawnAt ?? new Date().toISOString(),
        scope,
      })
      await loadHistory(selectedDrawId)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert(
        'Estrazione non riuscita',
        error instanceof Error ? error.message : 'Nessun biglietto disponibile.',
      )
    } finally {
      setExtracting(false)
    }
  }

  /* Il visitatore si è presentato col cartoncino e ha ritirato il premio:
     il codice sparisce dalle pagine pubbliche, qui resta nello snapshot. */
  const confirmClaimDrawn = async () => {
    if (!selectedDrawId) return
    setClaimConfirm(false)
    try {
      const res = await claimDrawnTicket(selectedDrawId)
      setDraws((prev) => prev.map((d) => (d.id === res.item.id ? res.item : d)))
      setLastResult(null)
      await loadHistory(selectedDrawId)
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Operazione non riuscita.')
    }
  }

  const confirmReset = async () => {
    if (!selectedDrawId) return
    setResetConfirm(false)
    try {
      await resetDraw(selectedDrawId)
      setLastResult(null)
      await loadTickets(selectedDrawId)
      refreshDrawsSilently()
    } catch (error) {
      showAlert('Errore', error instanceof Error ? error.message : 'Azzeramento non riuscito.')
    }
  }

  const allPageSelected = tickets.length > 0 && tickets.every((t) => selectedIds.has(t.id))

  return (
    <div className={styles.page}>
      <div className="page-shell">
        <div className={styles.header}>
          <div>
            <span className="eyebrow">Amministrazione</span>
            <h1 className={styles.title}>Estrazioni</h1>
            <p className={styles.subtitle}>
              Estrazioni trasversali (non legate a un evento). Il pannello della slideshow mostra
              l&apos;estrazione <strong>attiva</strong> e il biglietto estratto, rivelato lettera per
              lettera. I biglietti importati restano <strong>non in gioco</strong> finché il
              visitatore non registra il proprio codice dalla pagina {' '}
              <a className={styles.inlineLink} href="/lotteria" target="_blank" rel="noopener noreferrer">
                /lotteria
              </a>{' '}
              oppure l&apos;admin non li ammette con <strong>Metti in gioco</strong>.
            </p>
          </div>
          <div className={styles.headerActions}>
            <a className={styles.ghostLink} href="/lotteria" target="_blank" rel="noopener noreferrer">
              Apri pagina lotteria
            </a>
            <QRCodeDownload
              apiPath="/draws/qrcode"
              fileName="lotteria-qr"
              label="QR pagina lotteria"
            />
          </div>
        </div>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Nuova estrazione</h2>
          <div className={styles.newDrawForm}>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Nome estrazione (obbligatorio)"
              className={styles.input}
            />
            <input
              type="date"
              value={dateDraft}
              onChange={(e) => setDateDraft(e.target.value)}
              className={styles.input}
              title="Data (opzionale)"
            />
            <button
              className={styles.primaryBtn}
              onClick={handleCreateDraw}
              disabled={savingDraw || !nameDraft.trim()}
            >
              {savingDraw ? 'Creazione...' : 'Crea estrazione'}
            </button>
          </div>
        </section>

        <div className={styles.layout}>
          <section className={`${styles.section} ${styles.drawsColumn}`}>
            <h2 className={styles.sectionTitle}>Estrazioni ({draws.length})</h2>
            <div className={styles.drawList}>
              {draws.map((draw) => (
                <article
                  key={draw.id}
                  className={`${styles.drawCard} ${draw.id === selectedDrawId ? styles.drawCardSelected : ''}`}
                >
                  <button
                    className={styles.drawOpen}
                    onClick={() => setSelectedDrawId(draw.id)}
                    title="Gestisci i biglietti"
                  >
                    <span className={styles.drawName}>{draw.name}</span>
                    <span className={styles.drawMeta}>
                      {formatDate(draw.date)} · {draw.counts.total} biglietti ·{' '}
                      {draw.counts.availableAll} disponibili
                    </span>
                  </button>
                  <span className={`${styles.badge} ${draw.isActive ? styles.badgeOn : styles.badgeOff}`}>
                    {draw.isActive ? 'Attiva in slideshow' : 'Non attiva'}
                  </span>
                  <span className={`${styles.badge} ${draw.phase === 'registration' ? styles.badgeOn : styles.badgeOff}`}>
                    {draw.phase === 'registration' ? 'Fase: registrazione' : 'Fase: estrazione'}
                  </span>
                  <div className={styles.drawActions}>
                    <button className={styles.toggleBtn} onClick={() => handleActivateDraw(draw)}>
                      {draw.isActive ? 'Disattiva' : 'Attiva'}
                    </button>
                    <button className={styles.ghostBtn} onClick={() => handleSetPhase(draw, 'registration')} disabled={draw.phase === 'registration'}>
                      Apri registrazione
                    </button>
                    <button className={styles.ghostBtn} onClick={() => handleSetPhase(draw, 'draw')} disabled={draw.phase === 'draw'}>
                      Chiudi registrazione
                    </button>
                    <button className={styles.ghostBtn} onClick={() => openRenameDraw(draw)}>
                      Rinomina
                    </button>
                    <button className={styles.dangerBtn} onClick={() => setDeleteDrawTarget(draw.id)}>
                      Elimina
                    </button>
                  </div>
                </article>
              ))}
              {draws.length === 0 && <p className={styles.empty}>Nessuna estrazione creata.</p>}
            </div>
          </section>

          <section className={`${styles.section} ${styles.ticketsColumn}`}>
            {!selectedDraw ? (
              <p className={styles.empty}>Crea o seleziona un&apos;estrazione per gestire i biglietti.</p>
            ) : (
              <>
                <div className={styles.ticketsHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>{selectedDraw.name}</h2>
                    <div className={styles.counts}>
                      <span>Totali: <strong>{counts.total}</strong></span>
                      <span>In gioco: <strong>{counts.inPlay}</strong></span>
                      <span>Estratti: <strong>{counts.drawn}</strong></span>
                      <span>Disponibili: <strong>{counts.available}</strong></span>
                      {counts.locked > 0 && (
                        <span>Bloccati: <strong>{counts.locked}</strong></span>
                      )}
                    </div>
                  </div>
                  <div className={styles.extractBox}>
                    <div className={styles.extractActions}>
                      <button
                        className={styles.extractBtn}
                        onClick={() => handleExtract('inPlay')}
                        disabled={extracting || counts.available === 0}
                        title={
                          counts.available === 0
                            ? 'Nessun biglietto in gioco disponibile'
                            : 'Estrai un biglietto fra quelli in gioco'
                        }
                      >
                        {extracting ? 'Estrazione...' : '\u{1F3B2} Estrai tra i biglietti in gioco'}
                      </button>
                      <button
                        className={styles.allExtractBtn}
                        onClick={() => handleExtract('all')}
                        disabled={extracting || counts.availableAll === 0}
                        title={
                          counts.availableAll === 0
                            ? 'Nessun biglietto estraibile: quelli già vinti «tra tutti» restano riservati'
                            : 'Estrai anche fra i biglietti non in gioco (il vincente resta riservato all’organizzazione)'
                        }
                      >
                        Estrai tra tutti i biglietti
                      </button>
                    </div>
                    {drawnInfo && (
                      <div className={styles.lastResult}>
                        <span className={styles.lastResultLabel}>
                          Ultimo estratto{drawnInfo.scope === 'all' ? ' · tra tutti' : ''}
                        </span>
                        <strong className={styles.lastResultCode}>{drawnInfo.code}</strong>
                        <span className={styles.lastResultAt}>{formatDateTime(drawnInfo.at)}</span>
                        {selectedDraw?.drawnClaimedAt ? (
                          <span className={styles.lastResultAt}>
                            Premio ritirato il {formatDateTime(selectedDraw.drawnClaimedAt)}
                          </span>
                        ) : (
                          <button
                            className={styles.ghostBtn}
                            onClick={() => setClaimConfirm(true)}
                            title="Segna il premio come ritirato: il codice sparisce dalle pagine pubbliche"
                          >
                            🎁 Premio ritirato
                          </button>
                        )}
                      </div>
                    )}
                    <button
                      className={styles.ghostBtn}
                      onClick={() => setResetConfirm(true)}
                      disabled={counts.drawn === 0}
                      title="Rimette in gioco i biglietti estratti normalmente; quelli usciti «tra tutti» restano riservati all'organizzazione"
                    >
                      Azzera estrazione
                    </button>
                  </div>
                </div>

                <div className={styles.addBox}>
                  <label className={styles.addLabel}>
                    Biglietti manuali (uno per riga)
                    <textarea
                      value={manualCodes}
                      onChange={(e) => setManualCodes(e.target.value)}
                      placeholder={'A1\nA2\nA3'}
                      rows={3}
                      className={styles.textarea}
                    />
                  </label>
                  <div className={styles.addActions}>
                    <button
                      className={styles.primaryBtn}
                      onClick={handleAddManual}
                      disabled={adding || !manualCodes.trim()}
                    >
                      {adding ? 'Inserimento...' : 'Aggiungi biglietti'}
                    </button>
                    <label className={styles.fileBtn}>
                      {adding ? 'Attendi...' : 'Carica file .txt/.csv'}
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.csv,text/plain"
                        onChange={(e) => handleFileUpload(e.target.files?.[0])}
                        disabled={adding}
                      />
                    </label>
                    <label className={styles.inPlayToggle}>
                      <input
                        type="checkbox"
                        checked={importInPlay}
                        onChange={(e) => setImportInPlay(e.target.checked)}
                      />
                      Metti subito in gioco
                    </label>
                  </div>
                  <p className={styles.importHint}>
                    Senza la spunta i biglietti restano fuori dal sorteggio finché il visitatore non
                    registra il codice dalla pagina pubblica (o l&apos;admin non preme «Metti in
                    gioco»).
                  </p>
                  {uploadInfo && <p className={styles.uploadInfo}>{uploadInfo}</p>}
                </div>

                <div className={styles.toolbar}>
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Cerca biglietto..."
                    className={styles.searchInput}
                  />
                  <div className={styles.filterGroup}>
                    {FILTERS.map((f) => (
                      <button
                        key={f.value}
                        className={`${styles.filterBtn} ${filter === f.value ? styles.filterActive : ''}`}
                        onClick={() => {
                          setFilter(f.value)
                          setPage(1)
                        }}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.bulkBar}>
                  <span className={styles.bulkCount}>{selectedIds.size} selezionati</span>
                  <button
                    className={styles.toggleBtn}
                    onClick={() => handleBulkInPlay(true)}
                    disabled={selectedIds.size === 0}
                  >
                    Metti in gioco
                  </button>
                  <button
                    className={styles.toggleBtn}
                    onClick={() => setPutAllInPlayConfirm(true)}
                    disabled={counts.total === 0 || counts.inPlay === counts.total}
                    title="Mette in gioco tutti i biglietti dell'estrazione, a prescindere da pagina, ricerca e filtri (i biglietti bloccati vengono riammessi)"
                  >
                    Metti in gioco tutti ({counts.total})
                  </button>
                  <button
                    className={styles.ghostBtn}
                    onClick={() => handleBulkInPlay(false)}
                    disabled={selectedIds.size === 0}
                  >
                    Togli dal gioco
                  </button>
                  <button
                    className={styles.ghostBtn}
                    onClick={() => setSelectedIds(new Set())}
                    disabled={selectedIds.size === 0}
                  >
                    Deseleziona
                  </button>
                  <button
                    className={styles.dangerBtn}
                    onClick={() => setBulkDeleteConfirm(true)}
                    disabled={selectedIds.size === 0}
                  >
                    🗑 Elimina selezionati ({selectedIds.size})
                  </button>
                  <button
                    className={styles.dangerBtn}
                    onClick={() => setDeleteAllConfirm(true)}
                    disabled={counts.total === 0}
                    title="Elimina tutti i biglietti di questa estrazione, a prescindere da ricerca e filtri"
                  >
                    🗑 Elimina tutti i biglietti ({counts.total})
                  </button>
                </div>

                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th className={styles.checkCell}>
                          <input
                            type="checkbox"
                            checked={allPageSelected}
                            onChange={toggleSelectPage}
                            aria-label="Seleziona tutti i biglietti della pagina"
                          />
                        </th>
                        <th>Codice</th>
                        <th>Stato</th>
                        <th>Estratto il</th>
                        <th className={styles.actionsCell}>Azioni</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tickets.map((ticket) => (
                        <tr key={ticket.id} className={ticket.drawnAt ? styles.rowDrawn : ''}>
                          <td className={styles.checkCell}>
                            <input
                              type="checkbox"
                              checked={selectedIds.has(ticket.id)}
                              onChange={() => toggleSelected(ticket.id)}
                              aria-label={`Seleziona ${ticket.code}`}
                            />
                          </td>
                          <td className={styles.codeCell}>{ticket.code}</td>
                          <td>
                            <span className={`${styles.pill} ${ticket.inPlay ? styles.pillOn : styles.pillOff}`}>
                              {ticket.inPlay ? 'In gioco' : 'Non in gioco'}
                            </span>
                            {ticket.drawnAt && (
                              <span className={`${styles.pill} ${styles.pillDrawn}`}>Estratto</span>
                            )}
                            {ticket.userLocked && (
                              <span
                                className={`${styles.pill} ${styles.pillLocked}`}
                                title="Riservato all'organizzazione: solo un admin può rimetterlo in gioco"
                              >
                                Solo admin
                              </span>
                            )}
                          </td>
                          <td className={styles.dateCell}>{formatDateTime(ticket.drawnAt)}</td>
                          <td className={styles.actionsCell}>
                            <button className={styles.ghostBtn} onClick={() => openEditTicket(ticket)}>
                              Modifica
                            </button>
                            <button
                              className={styles.ghostBtn}
                              onClick={() => handleToggleTicketInPlay(ticket)}
                              title={
                                ticket.userLocked && !ticket.inPlay
                                  ? 'Riammette il biglietto e azzera il blocco (solo admin)'
                                  : undefined
                              }
                            >
                              {ticket.inPlay ? 'Togli' : 'Metti'} in gioco
                            </button>
                            <button className={styles.dangerBtn} onClick={() => setDeleteTicketTarget(ticket)}>
                              Elimina
                            </button>
                          </td>
                        </tr>
                      ))}
                      {tickets.length === 0 && (
                        <tr>
                          <td colSpan={5} className={styles.emptyCell}>
                            {loadingTickets ? 'Caricamento...' : 'Nessun biglietto con questo filtro.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className={styles.pagination}>
                  <span>
                    {filteredTotal} biglietti · pagina {page} di {totalPages}
                  </span>
                  <div className={styles.paginationButtons}>
                    <button
                      className={styles.ghostBtn}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page <= 1}
                    >
                      ← Precedente
                    </button>
                    <button
                      className={styles.ghostBtn}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                    >
                      Successiva →
                    </button>
                  </div>
                </div>

                <div className={styles.historySection}>
                  <h3 className={styles.sectionTitle}>Storico estrazioni ({history.length})</h3>
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Codice</th>
                          <th>Estratto il</th>
                          <th>Ambito</th>
                          <th>Esito</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map((entry) => (
                          <tr key={entry.id}>
                            <td className={styles.codeCell}>{entry.code}</td>
                            <td className={styles.dateCell}>{formatDateTime(entry.drawnAt)}</td>
                            <td>
                              {entry.scope === 'all' ? 'Tra tutti i biglietti' : 'Tra i biglietti in gioco'}
                            </td>
                            <td>
                              <span
                                className={`${styles.pill} ${entry.claimedAt ? styles.pillOn : styles.pillOff}`}
                              >
                                {entry.claimedAt ? 'Ritirato' : 'Non ritirato'}
                              </span>
                              {entry.claimedAt && (
                                <span className={styles.dateCell}>
                                  il {formatDateTime(entry.claimedAt)}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {history.length === 0 && (
                          <tr>
                            <td colSpan={4} className={styles.emptyCell}>
                              Nessuna estrazione registrata per questa estrazione.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      <ConfirmModal
        open={modal.open}
        variant={modal.variant}
        title={modal.title}
        message={modal.message}
        confirmLabel="OK"
        onConfirm={() => setModal((prev) => ({ ...prev, open: false }))}
        onCancel={() => setModal((prev) => ({ ...prev, open: false }))}
      />

      <ConfirmModal
        open={deleteDrawTarget !== null}
        variant="confirm"
        title="Eliminare l'estrazione?"
        message="Verranno eliminati anche tutti i suoi biglietti. L'azione è irreversibile."
        danger
        confirmLabel="Elimina"
        onConfirm={confirmDeleteDraw}
        onCancel={() => setDeleteDrawTarget(null)}
      />

      <ConfirmModal
        open={renameTarget !== null}
        variant="confirm"
        title="Rinomina estrazione"
        message={renameTarget ? `Nome attuale: ${renameTarget.name}` : ''}
        confirmLabel="Salva"
        onConfirm={confirmRenameDraw}
        onCancel={() => setRenameTarget(null)}
      >
        <input
          className={styles.input}
          value={renameDraft}
          onChange={(e) => setRenameDraft(e.target.value)}
          placeholder="Nome estrazione"
        />
      </ConfirmModal>

      <ConfirmModal
        open={editTicket !== null}
        variant="confirm"
        title="Modifica codice biglietto"
        message={editTicket ? `Codice attuale: ${editTicket.code}` : ''}
        confirmLabel="Salva"
        onConfirm={confirmEditTicket}
        onCancel={() => setEditTicket(null)}
      >
        <input
          className={styles.input}
          value={editCode}
          onChange={(e) => setEditCode(e.target.value)}
          placeholder="Nuovo codice"
        />
      </ConfirmModal>

      <ConfirmModal
        open={deleteTicketTarget !== null}
        variant="confirm"
        title="Eliminare il biglietto?"
        message={deleteTicketTarget ? `Il biglietto ${deleteTicketTarget.code} verrà rimosso.` : ''}
        danger
        confirmLabel="Elimina"
        onConfirm={confirmDeleteTicket}
        onCancel={() => setDeleteTicketTarget(null)}
      />

      <ConfirmModal
        open={putAllInPlayConfirm}
        variant="confirm"
        title="Mettere in gioco tutti i biglietti?"
        message={`Tutti i ${counts.total} biglietti di questa estrazione verranno messi in gioco, a prescindere da pagina, ricerca e filtri attivi. Anche i biglietti bloccati (vincenti «tra tutti») vengono riammessi: il blocco viene azzerato.`}
        confirmLabel="Metti in gioco tutto"
        onConfirm={confirmPutAllInPlay}
        onCancel={() => setPutAllInPlayConfirm(false)}
      />

      <ConfirmModal
        open={bulkDeleteConfirm}
        variant="confirm"
        title="Eliminare i biglietti selezionati?"
        message={`${selectedIds.size} biglietti verranno rimossi. Se tra loro c'è l'ultimo estratto, lo snapshot mostrato in slideshow verrà svuotato. Lo storico delle estrazioni resta. L'azione è irreversibile.`}
        danger
        confirmLabel="Elimina selezionati"
        onConfirm={confirmBulkDeleteTickets}
        onCancel={() => setBulkDeleteConfirm(false)}
      />

      <ConfirmModal
        open={deleteAllConfirm}
        variant="confirm"
        title="Eliminare tutti i biglietti?"
        message={`Tutti i ${counts.total} biglietti di questa estrazione verranno rimossi, a prescindere da ricerca e filtri attivi. Anche lo snapshot in slideshow verrà svuotato. Lo storico delle estrazioni resta. L'azione è irreversibile.`}
        danger
        confirmLabel="Elimina tutti"
        onConfirm={confirmDeleteAllTickets}
        onCancel={() => setDeleteAllConfirm(false)}
      />

      <ConfirmModal
        open={claimConfirm}
        variant="confirm"
        title="Segnare il premio come ritirato?"
        message={
          drawnInfo
            ? `Il biglietto ${drawnInfo.code} verrà rimosso dalle pagine pubbliche (pagina lotteria e slideshow). Qui nel pannello resta visibile finché non arriva un'altra estrazione.`
            : ''
        }
        confirmLabel="Premio ritirato"
        onConfirm={confirmClaimDrawn}
        onCancel={() => setClaimConfirm(false)}
      />

      <ConfirmModal
        open={resetConfirm}
        variant="confirm"
        title="Azzerare l'estrazione?"
        message="I biglietti estratti normalmente tornano disponibili e lo snapshot in slideshow viene svuotato. I biglietti usciti «tra tutti» restano fuori e riservati all'organizzazione, finché un admin non li rimette in gioco."
        confirmLabel="Azzera"
        onConfirm={confirmReset}
        onCancel={() => setResetConfirm(false)}
      />
    </div>
  )
}
