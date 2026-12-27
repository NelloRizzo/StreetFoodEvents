import { useEffect, useState } from 'react'

import { apiRequest } from '../lib/api'
import { ConfirmModal } from '../components/ConfirmModal'
import styles from './UserRolesPage.module.scss'

type ModalState = { open: boolean; variant: 'alert' | 'confirm'; title: string; message: string; onConfirm?: () => void; danger?: boolean }
type User = { id: string; firstName: string; lastName: string; email: string; isActive: boolean; activatedAt: string | null }
type Role = { id: string; name: string; slug: string; scope: string }
type Event = { id: string; name: string }
type Stand = { id: string; name: string }
type PopulatedRole = { _id: string; name: string; slug: string; scope: string } | null
type UserRole = {
  id: string
  userId: { _id: string; firstName: string; lastName: string; email: string } | string | null
  roleId: PopulatedRole
  eventId: string | null
  standId: string | null
  isActive: boolean
}

const scopeLabels: Record<string, string> = { platform: 'Piattaforma', event: 'Evento', stand: 'Stand' }

export function UserRolesPage() {
  const [users, setUsers] = useState<User[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [events, setEvents] = useState<Event[]>([])
  const [stands, setStands] = useState<Stand[]>([])
  const [byUser, setByUser] = useState<Record<string, UserRole[]>>({})
  const [loadingRolesFor, setLoadingRolesFor] = useState<string | null>(null)

  const [searchDraft, setSearchDraft] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const limit = 20

  const [addingFor, setAddingFor] = useState<string | null>(null)
  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [selectedEventId, setSelectedEventId] = useState('')
  const [selectedStandId, setSelectedStandId] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [modal, setModal] = useState<ModalState>({ open: false, variant: 'alert', title: '', message: '' })
  const [deleteTarget, setDeleteTarget] = useState<UserRole | null>(null)

  const selectedRole = roles.find((r) => r.id === selectedRoleId)

  const loadUsers = async (nextPage = page, nextSearch = search) => {
    const params = new URLSearchParams({ page: String(nextPage), limit: String(limit) })
    if (nextSearch.trim()) params.set('search', nextSearch.trim())
    const data = await apiRequest<{ items: User[]; total: number; page: number }>('/user-roles/users?' + params.toString())
    setUsers(data.items)
    setTotal(data.total)
    setPage(data.page)
    const entries = await Promise.all(data.items.map(async (u) => {
      const res = await apiRequest<{ items: UserRole[] }>(`/user-roles?userId=${u.id}`)
      return [u.id, res.items] as const
    }))
    setByUser((prev) => {
      const next = { ...prev }
      for (const [id, items] of entries) next[id] = items
      return next
    })
  }

  useEffect(() => {
    Promise.all([
      apiRequest<{ items: Role[] }>('/roles'),
      apiRequest<{ items: Event[] }>('/events'),
      apiRequest<{ items: Stand[] }>('/stands'),
    ]).then(([r, e, s]) => { setRoles(r.items); setEvents(e.items); setStands(s.items) }).catch(() => {})
    void loadUsers(1, '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const reloadUserRoles = async (userId: string) => {
    setLoadingRolesFor(userId)
    try {
      const res = await apiRequest<{ items: UserRole[] }>(`/user-roles?userId=${userId}`)
      setByUser((prev) => ({ ...prev, [userId]: res.items }))
    } finally { setLoadingRolesFor(null) }
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const next = searchDraft.trim()
    setSearch(next)
    await loadUsers(1, next)
  }

  const openAdd = (userId: string) => {
    setAddingFor((prev) => (prev === userId ? null : userId))
    setSelectedRoleId(''); setSelectedEventId(''); setSelectedStandId('')
  }

  const handleCreate = async (userId: string) => {
    if (!selectedRoleId) return
    setIsSubmitting(true)
    try {
      const body: Record<string, string | undefined> = {
        userId,
        roleId: selectedRoleId,
        eventId: selectedRole?.scope === 'event' ? selectedEventId || undefined : undefined,
        standId: selectedRole?.scope === 'stand' ? selectedStandId || undefined : undefined,
      }
      await apiRequest('/user-roles', { method: 'POST', bodyJson: body })
      await reloadUserRoles(userId)
      setSelectedRoleId(''); setSelectedEventId(''); setSelectedStandId('')
      setAddingFor(null)
    } catch (err) {
      setModal({ open: true, variant: 'alert', title: 'Errore', message: err instanceof Error ? err.message : 'Errore' })
    } finally { setIsSubmitting(false) }
  }

  const handleToggle = async (assignment: UserRole, userId: string) => {
    try { await apiRequest(`/user-roles/${assignment.id}/toggle`, { method: 'PATCH' }); await reloadUserRoles(userId) }
    catch (err) { setModal({ open: true, variant: 'alert', title: 'Errore', message: err instanceof Error ? err.message : 'Errore' }) }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    const userId = typeof deleteTarget.userId === 'object' && deleteTarget.userId ? deleteTarget.userId._id : String(deleteTarget.userId)
    try { await apiRequest(`/user-roles/${deleteTarget.id}`, { method: 'DELETE' }); setDeleteTarget(null); await reloadUserRoles(userId) }
    catch (err) { setModal({ open: true, variant: 'alert', title: 'Errore', message: err instanceof Error ? err.message : 'Errore' }) }
  }

  const roleLabel = (r: PopulatedRole) => { if (!r) return 'Ruolo sconosciuto'; return `${r.name} (${scopeLabels[r.scope] ?? r.scope})` }
  const eventName = (id: string | null) => events.find((e) => e.id === id)?.name ?? id ?? ''
  const standName = (id: string | null) => stands.find((s) => s.id === id)?.name ?? id ?? ''
  const totalPages = Math.max(1, Math.ceil(total / limit))

  return (
    <div className={styles.page}>
      <div className="page-shell">
        <div className={styles.header}>
          <div>
            <span className="eyebrow">Amministrazione</span>
            <h1 className={styles.title}>Ruoli utenti</h1>
            <p className={styles.subtitle}>Un utente per riga: qui vedi e gestisci tutti i suoi ruoli.</p>
          </div>
        </div>

        <section className={styles.section}>
          <form className={styles.filterRow} onSubmit={handleSearch}>
            <input
              className={styles.searchInput}
              type="search"
              placeholder="Cerca per nome, cognome o email"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
            />
            <button className={styles.primaryBtn} type="submit">Cerca</button>
            {search && <button className={styles.secondaryBtn} type="button" onClick={() => { setSearchDraft(''); setSearch(''); void loadUsers(1, '') }}>Pulisci</button>}
            <span className={styles.count}>{total} utenti</span>
          </form>
        </section>

        <section className={styles.section}>
          <div className={styles.list}>
            {users.map((u) => {
              const userRoles = byUser[u.id] ?? []
              const isAdding = addingFor === u.id
              return (
                <article key={u.id} className={styles.userCard}>
                  <div className={styles.userHeader}>
                    <div className={styles.cardBody}>
                      <strong className={styles.cardName}>{u.firstName} {u.lastName}</strong>
                      <span className={styles.cardMeta}>{u.email}</span>
                      <span className={styles.cardMeta}>{u.isActive ? (u.activatedAt ? 'Attivo' : 'Invito in attesa') : 'Disattivato'}</span>
                    </div>
                    <div className={styles.cardActions}>
                      <button className={styles.secondaryBtn} onClick={() => openAdd(u.id)}>{isAdding ? 'Chiudi' : '+ Aggiungi ruolo'}</button>
                    </div>
                  </div>

                  <div className={styles.rolesBlock}>
                    <div className={styles.rolesTitle}>Ruoli assegnati {loadingRolesFor === u.id ? '…' : `(${userRoles.length})`}</div>
                    {userRoles.length === 0 && <p className={styles.emptyInline}>Nessun ruolo assegnato.</p>}
                    <div className={styles.roleChips}>
                      {userRoles.map((a) => (
                        <div key={a.id} className={`${styles.roleChip} ${!a.isActive ? styles.roleChipOff : ''}`}>
                          <span className={styles.roleChipName}>{roleLabel(a.roleId)}</span>
                          {a.eventId && <span className={styles.roleChipScope}>Evento: {eventName(a.eventId)}</span>}
                          {a.standId && <span className={styles.roleChipScope}>Stand: {standName(a.standId)}</span>}
                          {!a.isActive && <span className={styles.roleChipScope}>disattivato</span>}
                          <div className={styles.roleChipActions}>
                            <button className={styles.textBtn} onClick={() => void handleToggle(a, u.id)}>{a.isActive ? 'Disattiva' : 'Attiva'}</button>
                            <button className={styles.textBtnDanger} onClick={() => setDeleteTarget(a)}>Rimuovi</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {isAdding && (
                    <div className={styles.addBox}>
                      <div className={styles.linkRow}>
                        <select value={selectedRoleId} onChange={(e) => setSelectedRoleId(e.target.value)}>
                          <option value="">— Ruolo da assegnare —</option>
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>{r.name} ({scopeLabels[r.scope] ?? r.scope})</option>
                          ))}
                        </select>
                        {selectedRole?.scope === 'event' && (
                          <select value={selectedEventId} onChange={(e) => setSelectedEventId(e.target.value)}>
                            <option value="">— Evento —</option>
                            {events.map((ev) => (<option key={ev.id} value={ev.id}>{ev.name}</option>))}
                          </select>
                        )}
                        {selectedRole?.scope === 'stand' && (
                          <select value={selectedStandId} onChange={(e) => setSelectedStandId(e.target.value)}>
                            <option value="">— Stand —</option>
                            {stands.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
                          </select>
                        )}
                        <button className={styles.primaryBtn} disabled={!selectedRoleId || isSubmitting} onClick={() => void handleCreate(u.id)}>
                          {isSubmitting ? 'Salvataggio...' : 'Assegna'}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
            {users.length === 0 && <p className={styles.empty}>Nessun utente trovato.</p>}
          </div>

          <div className={styles.pager}>
            <button className={styles.secondaryBtn} disabled={page <= 1} onClick={() => void loadUsers(page - 1, search)}>Precedente</button>
            <span className={styles.cardMeta}>Pagina {page} di {totalPages}</span>
            <button className={styles.secondaryBtn} disabled={page >= totalPages} onClick={() => void loadUsers(page + 1, search)}>Successiva</button>
          </div>
        </section>
      </div>

      <ConfirmModal
        open={modal.open}
        variant={modal.variant}
        title={modal.title}
        message={modal.message}
        danger={modal.danger}
        confirmLabel="OK"
        onConfirm={() => { modal.onConfirm?.(); setModal((prev) => ({ ...prev, open: false })) }}
        onCancel={() => setModal((prev) => ({ ...prev, open: false }))}
      />
      <ConfirmModal
        open={deleteTarget !== null}
        variant="confirm"
        title="Rimuovere ruolo?"
        message="Questa azione è irreversibile."
        danger
        confirmLabel="Rimuovi"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
