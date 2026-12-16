import { useState, useRef, useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { useAuth } from '../features/auth/auth-context'
import { isCustomersPwa } from '../lib/app-mode'
import { Avatar } from './Avatar'
import styles from './PublicHeader.module.scss'

type PublicHeaderProps = {
  showTracking?: boolean
  trackingEnabled?: boolean
  onToggleTracking?: () => void
}

export function PublicHeader({ showTracking, trackingEnabled, onToggleTracking }: PublicHeaderProps) {
  const { isAuthenticated, user, logout } = useAuth()
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  /* Solo in home le due sezioni esistono come ancore: su altre pagine i link
     porterebbero a un id assente e non succederebbe nulla. */
  const isHome = location.pathname === '/'

  /* La PWA clienti non contiene la dashboard operatore (/admin/*): il link
     "Operatore" sparisce e l'avatar porta alla pagina profilo. */
  const isPwa = isCustomersPwa()

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link className={styles.brand} to="/" aria-label="Street Food Events home">
          <img className={styles.brandMark} src="/favicon.ico" alt="" aria-hidden="true" width={36} height={36} />
          <span className={styles.brandText}>Street Food Events</span>
        </Link>

        {isHome && (
          <nav className={styles.nav} aria-label="Sezioni della home">
            <a href="#eventi">Eventi</a>
            <a href="#come-funziona">Come funziona</a>
          </nav>
        )}

        <div className={styles.actions} ref={menuRef}>
          {showTracking && (
            <button
              type="button"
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
          {isAuthenticated ? (
            <>
              {!isPwa && (
                <Link className={styles.adminLink} to="/admin/dashboard">
                  Operatore
                </Link>
              )}
              {!isPwa ? (
                <button
                  type="button"
                  className={styles.avatarBtn}
                  onClick={() => setIsMenuOpen((v) => !v)}
                  aria-label="Menu utente"
                >
                  <Avatar
                    src={user?.avatar?.url ?? null}
                    firstName={user?.firstName ?? '?'}
                    lastName={user?.lastName ?? '?'}
                    size="sm"
                  />
                </button>
              ) : (
                <Link className={styles.avatarBtn} to="/profilo" aria-label="Profilo utente">
                  <Avatar
                    src={user?.avatar?.url ?? null}
                    firstName={user?.firstName ?? '?'}
                    lastName={user?.lastName ?? '?'}
                    size="sm"
                  />
                </Link>
              )}
            </>
          ) : (
            <Link className={styles.loginBtn} to="/login">
              Accedi
            </Link>
          )}

          {isMenuOpen && isAuthenticated && (
            <div className={styles.dropdown}>
              <span className={styles.dropdownName}>
                {user?.firstName} {user?.lastName}
              </span>
              <span className={styles.dropdownEmail}>{user?.email}</span>
              <Link className={styles.dropdownAction} to="/favorites" onClick={() => setIsMenuOpen(false)}>
                Preferiti
              </Link>
              <Link className={styles.dropdownAction} to="/guide/event-cashier" onClick={() => setIsMenuOpen(false)}>
                Guide
              </Link>
              <Link className={styles.dropdownAction} to="/privacy" onClick={() => setIsMenuOpen(false)}>
                Privacy
              </Link>
              <button
                type="button"
                className={styles.dropdownAction}
                onClick={async () => {
                  setIsMenuOpen(false)
                  await logout()
                }}
              >
                Esci
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
