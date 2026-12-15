import { useEffect, useState } from 'react'

import styles from './SocialCarouselPanel.module.scss'

export type CarouselPhotoItem = {
  id: string
  imageUrl: string
  label: string
}

export type CarouselPlatform = 'facebook' | 'instagram'

export type CarouselResultItem = {
  id: string
  platform: CarouselPlatform
  status: string
  permalink: string | null
  lastError: string | null
}

type Props = {
  photos: CarouselPhotoItem[]
  config: { facebook: boolean; instagram: boolean } | null
  initialCaption: string
  submitting: boolean
  error: string
  results: CarouselResultItem[] | null
  onClose: () => void
  onRemove: (photoId: string) => void
  onMove: (photoId: string, direction: -1 | 1) => void
  onPublish: (payload: { platforms: CarouselPlatform[]; caption: string }) => void
}

/**
 * Pannello «Carosello del giorno»: le foto scelte dall'admin in ordine
 * (l'ordine della lista È l'ordine delle slide), piattaforme e didascalia,
 * poi l'esito per piattaforma. Presentazionale: stato e chiamate stanno
 * nella pagina, qui arrivano solo props e callback.
 */
export function SocialCarouselPanel({
  photos,
  config,
  initialCaption,
  submitting,
  error,
  results,
  onClose,
  onRemove,
  onMove,
  onPublish
}: Props) {
  const [platforms, setPlatforms] = useState({ facebook: true, instagram: true })
  const [caption, setCaption] = useState(initialCaption)

  useEffect(() => {
    if (config) {
      setPlatforms({ facebook: config.facebook, instagram: config.instagram })
    }
  }, [config])

  const selectedPlatforms = (['facebook', 'instagram'] as const).filter((p) => platforms[p])
  const canPublish = !submitting && photos.length >= 2 && selectedPlatforms.length > 0

  return (
    <div>
      <h2 className={styles.title}>Carosello del giorno</h2>
      {!results ? (
        <>
          <p className={styles.info}>
            {photos.length}/10 foto — l’ordine qui sotto è quello delle slide. Ne servono almeno 2.
          </p>

          {photos.length === 0 ? (
            <p className={styles.empty}>
              Nessuna foto nel carosello: aggiungile con il pulsante 🎞 sulle foto in galleria.
            </p>
          ) : (
            <ol className={styles.list}>
              {photos.map((photo, index) => (
                <li key={photo.id} className={styles.item}>
                  <span className={styles.position}>{index + 1}.</span>
                  <img src={photo.imageUrl} alt={photo.label} className={styles.thumb} />
                  <span className={styles.label}>{photo.label}</span>
                  <span className={styles.itemActions}>
                    <button
                      type="button"
                      className={styles.moveBtn}
                      onClick={() => onMove(photo.id, -1)}
                      disabled={submitting || index === 0}
                      aria-label={`Sposta su ${photo.label}`}
                      title="Sposta su"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={styles.moveBtn}
                      onClick={() => onMove(photo.id, 1)}
                      disabled={submitting || index === photos.length - 1}
                      aria-label={`Sposta giù ${photo.label}`}
                      title="Sposta giù"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className={styles.removeBtn}
                      onClick={() => onRemove(photo.id)}
                      disabled={submitting}
                      aria-label={`Togli ${photo.label} dal carosello`}
                      title="Togli dal carosello"
                    >
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          )}

          <div className={styles.platforms}>
            {(['facebook', 'instagram'] as const).map((p) => (
              <label key={p} className={styles.platform}>
                <input
                  type="checkbox"
                  checked={platforms[p]}
                  disabled={!config?.[p]}
                  onChange={() => setPlatforms((prev) => ({ ...prev, [p]: !prev[p] }))}
                />
                {p === 'facebook' ? 'Facebook' : 'Instagram'}
                {config && !config[p] && ' (non configurata)'}
              </label>
            ))}
          </div>

          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Didascalia"
            rows={3}
            className={styles.caption}
          />

          {error && <p className={styles.error}>{error}</p>}

          <div className={styles.actions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose} disabled={submitting}>
              Annulla
            </button>
            <button
              type="button"
              className={styles.publishBtn}
              onClick={() => onPublish({ platforms: selectedPlatforms, caption })}
              disabled={!canPublish}
            >
              {submitting ? 'Pubblicazione...' : 'Pubblica carosello'}
            </button>
          </div>
        </>
      ) : (
        <>
          <ul className={styles.results}>
            {results.map((r) => (
              <li
                key={r.id}
                className={`${styles.resultItem} ${r.status === 'published' ? styles.ok : r.status === 'failed' ? styles.ko : ''}`}
              >
                <span>{r.platform === 'facebook' ? 'Facebook' : 'Instagram'}:</span>
                {r.status === 'published' && r.permalink ? (
                  <a href={r.permalink} target="_blank" rel="noreferrer">
                    Visualizza post
                  </a>
                ) : (
                  <span>
                    {r.status === 'published'
                      ? 'Pubblicato'
                      : r.status === 'failed'
                        ? `Errore: ${r.lastError ?? 'sconosciuto'}`
                        : 'In pubblicazione...'}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button type="button" className={styles.publishBtn} onClick={onClose}>
              Chiudi
            </button>
          </div>
        </>
      )}
    </div>
  )
}
