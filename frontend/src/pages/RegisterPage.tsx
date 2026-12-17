import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { useAuth } from '../features/auth/auth-context'
import { apiRequest } from '../lib/api'
import styles from './LoginPage.module.scss'

export function RegisterPage() {
  const { register } = useAuth()

  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState('')
  const [resendStatus, setResendStatus] = useState<'idle' | 'sending' | 'sent'>('idle')

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    try {
      await register({ firstName, lastName, email })
      /* SEC-12: nessuna sessione e nessun accesso immediato. Si resta in pagina
         con l'indicazione di controllare la email per confermare l'indirizzo. */
      setRegisteredEmail(email.trim().toLowerCase())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registrazione non riuscita')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleResend = async () => {
    setResendStatus('sending')
    try {
      await apiRequest('/auth/resend-activation', {
        method: 'POST',
        bodyJson: { email: registeredEmail },
      })
      setResendStatus('sent')
    } catch {
      setError('Non è stato possibile reinviare il link. Riprova più tardi.')
      setResendStatus('idle')
    }
  }

  return (
    <div className={styles.page}>
      <div className={`page-shell ${styles.layout}`}>
        <section className={styles.panel}>
          <span className="eyebrow">Registrazione</span>
          <h1 className={styles.panelTitle}>Crea il tuo account.</h1>
          <p className={styles.panelCopy}>
            Registrati per salvare il tuo profilo. L&apos;accesso diventa disponibile
            dopo la conferma dell&apos;indirizzo email.
          </p>
          <ul className={styles.bulletList}>
            <li>
              <strong>Conferma email</strong>
              <span>Il link nella email ti permette di scegliere la password e attivare l&apos;account.</span>
            </li>
            <li>
              <strong>Account standard</strong>
              <span>La registrazione non assegna ruoli operativi: per gestire eventi serve un invito.</span>
            </li>
            <li>
              <strong>Dati personali</strong>
              <span>Nome, cognome ed email necessari per il profilo.</span>
            </li>
          </ul>
        </section>

        <section className={styles.formCard}>
          <div className={styles.formHeader}>
            <strong>Nuovo account</strong>
            <p>Compila i campi per registrarti.</p>
          </div>

          {registeredEmail ? (
            <div className={styles.notice} role="status">
              <p>
                <strong>Controlla la tua email.</strong> Abbiamo inviato un link di conferma
                a <strong>{registeredEmail}</strong>. Segui il link per scegliere la password
                e attivare l&apos;account: senza conferma non è possibile accedere.
              </p>
              <button
                className={styles.secondaryBtn}
                type="button"
                onClick={handleResend}
                disabled={resendStatus === 'sending' || resendStatus === 'sent'}
              >
                {resendStatus === 'sent'
                  ? 'Link reinviato'
                  : resendStatus === 'sending'
                    ? 'Invio in corso...'
                    : 'Invia di nuovo il link'}
              </button>
              <p className={styles.error}>{error}</p>
            </div>
          ) : (
            <form className={styles.form} onSubmit={handleSubmit}>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="firstName">Nome *</label>
                  <input
                    id="firstName"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Mario"
                    required
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="lastName">Cognome *</label>
                  <input
                    id="lastName"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Rossi"
                    required
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label htmlFor="email">Email *</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="mario.rossi@esempio.it"
                  required
                />
              </div>

              <p className={styles.error}>{error}</p>

              <button className={styles.submit} type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Registrazione in corso...' : 'Registrati'}
              </button>
            </form>
          )}

          <p className={styles.switchLink}>
            Hai già un account?{' '}
            <Link to="/login">Accedi</Link>
          </p>
          <Link className="back-link" to="/">
            Torna alla Home
          </Link>
        </section>
      </div>
    </div>
  )
}
