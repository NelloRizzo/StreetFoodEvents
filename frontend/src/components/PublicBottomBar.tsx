import { useEffect, useState, useRef } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'

import { useAuth } from '../features/auth/auth-context'
import { isCustomersPwa } from '../lib/app-mode'
import { Avatar } from './Avatar'
import styles from './PublicBottomBar.module.scss'

const iconProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

const HomeIcon = () => (
  <svg {...iconProps}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5.5 9.5V21h13V9.5" />
    <path d="M9.75 21v-6h4.5v6" />
  </svg>
)

const CalendarIcon = () => (
  <svg {...iconProps}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
    <path d="M8 3v4M16 3v4M3.5 10h17" />
    <circle cx="8.5" cy="14" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="14" r="1" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="14" r="1" fill="currentColor" stroke="none" />
  </svg>
)

const MapIcon = () => (
  <svg {...iconProps}>
    <path d="M12 21s6.5-5.6 6.5-10.4A6.5 6.5 0 0 0 5.5 10.6C5.5 15.4 12 21 12 21Z" />
    <circle cx="12" cy="10.5" r="2.4" />
  </svg>
)

const QrIcon = () => (
  <svg {...iconProps}>
    <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.6" />
    <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.6" />
    <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.6" />
    <path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM14 20.5h2.5M20.5 14v2.5" />
  </svg>
)

const UserIcon = () => (
  <svg {...iconProps}>
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M5 20.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8" />
  </svg>
)

export function PublicBottomBar() {
  const { isAuthenticated, user, logout } = useAuth()
  const location = useLocation()
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)

  /* Nella PWA clienti non esiste la dashboard operatore: il tab "QR"
     (che in app operatore porta a /admin/dashboard) diventa il profilo
     utente classico, e il link "Modalita operatore" sparisce. */
  const isPwa = isCustomersPwa()

  const lastEventId = localStorage.getItem('lastEventId') || ''

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    setIsUserMenuOpen(false)
  }, [location.pathname])

  const mapPath = lastEventId ? `/events/${lastEventId}/mappa` : '/'

  return (
    <nav className={styles.bar} aria-label="Navigazione principale">
      <NavLink
        className={({ isActive }) => `${styles.tab} ${isActive ? styles.tabActive : ''}`}
        to="/"
        end
      >
        <span className={styles.tabIcon}>
          <HomeIcon />
        </span>
        <span className={styles.tabLabel}>Home</span>
      </NavLink>

      <NavLink
        className={({ isActive }) => `${styles.tab} ${isActive && location.pathname.startsWith('/events') && !location.pathname.includes('/mappa') && !location.pathname.includes('/ordersqueue') ? styles.tabActive : ''}`}
        to={lastEventId ? `/events/${lastEventId}` : '/'}
      >
        <span className={styles.tabIcon}>
          <CalendarIcon />
        </span>
        <span className={styles.tabLabel}>Eventi</span>
      </NavLink>

      <NavLink
        className={({ isActive }) => `${styles.tab} ${isActive ? styles.tabActive : ''}`}
        to={mapPath}
        end
      >
        <span className={styles.tabIcon}>
          <MapIcon />
        </span>
        <span className={styles.tabLabel}>Mappa</span>
      </NavLink>

      {!isPwa && (
        <NavLink
          className={({ isActive }) => `${styles.tab} ${isActive ? styles.tabActive : ''}`}
          to={isAuthenticated ? '/admin/dashboard' : '/login'}
        >
          <span className={styles.tabIcon}>
            <QrIcon />
          </span>
          <span className={styles.tabLabel}>QR</span>
        </NavLink>
      )}

      {isPwa ? (
        <Link className={`${styles.tab} ${styles.tabUserLink}`} to="/profilo">
          <Avatar
            src={isAuthenticated ? (user?.avatar?.url ?? null) : null}
            firstName={user?.firstName ?? '?'}
            lastName={user?.lastName ?? '?'}
            size="sm"
          />
          <span className={styles.tabLabel}>{isAuthenticated ? 'Profilo' : 'Accedi'}</span>
        </Link>
      ) : (
        <div className={`${styles.tab} ${styles.tabUser}`} ref={userMenuRef}>
          <button
            type="button"
            className={styles.tabUserBtn}
            onClick={() => setIsUserMenuOpen((v) => !v)}
          >
            {isAuthenticated ? (
              <Avatar
                src={user?.avatar?.url ?? null}
                firstName={user?.firstName ?? '?'}
                lastName={user?.lastName ?? '?'}
                size="sm"
              />
            ) : (
              <span className={styles.tabIcon}>
                <UserIcon />
              </span>
            )}
            <span className={styles.tabLabel}>{isAuthenticated ? 'Profilo' : 'Accedi'}</span>
          </button>

          {isUserMenuOpen && (
            <div className={styles.userDropdown}>
              {isAuthenticated ? (
                <>
                  <span className={styles.userDropdownName}>
                    {user?.firstName} {user?.lastName}
                  </span>
                  <span className={styles.userDropdownEmail}>{user?.email}</span>
                  {!isPwa && (
                    <Link className={styles.userDropdownAction} to="/admin/dashboard">
                      Modalità operatore
                    </Link>
                  )}
                  <Link className={styles.userDropdownAction} to="/favorites">
                    Preferiti
                  </Link>
                  <button
                    type="button"
                    className={styles.userDropdownAction}
                    onClick={async () => {
                      setIsUserMenuOpen(false)
                      await logout()
                    }}
                  >
                    Esci
                  </button>
                </>
              ) : (
                <>
                  <Link className={styles.userDropdownAction} to="/login" onClick={() => setIsUserMenuOpen(false)}>
                    Accedi
                  </Link>
                  <Link className={styles.userDropdownAction} to="/register" onClick={() => setIsUserMenuOpen(false)}>
                    Registrati
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </nav>
  )
}
