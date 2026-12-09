import { useEffect, useState } from 'react'

type Props = {
  /** Codice da rivelare. `null`/vuoto = nessun biglietto estratto. */
  code: string | null
  /** Quando è `false` (pannello chiuso) il codice non viene animato. */
  active: boolean
  /** Intervallo fra una lettera e la successiva, in millisecondi. */
  speedMs?: number
  className?: string
}

/* Rivelazione lettera per lettera del biglietto estratto: la slideshow è
 * davanti al pubblico, quindi il codice non deve comparire di colpo. Il
 * componente riparte dall'inizio quando cambia il codice e resta vuoto con
 * il pannello chiuso. */
export function DrawReveal({ code, active, speedMs = 140, className }: Props) {
  const [revealed, setRevealed] = useState('')

  useEffect(() => {
    const target = code ?? ''
    if (!active || !target) {
      setRevealed('')
      return
    }
    setRevealed('')
    let index = 0
    const id = setInterval(() => {
      index += 1
      setRevealed(target.slice(0, index))
      if (index >= target.length) clearInterval(id)
    }, speedMs)
    return () => clearInterval(id)
  }, [active, code, speedMs])

  const typing = active && revealed.length < (code?.length ?? 0)

  return (
    <span className={className} data-typing={typing ? 'true' : 'false'} aria-live="polite">
      {revealed || ' '}
    </span>
  )
}
