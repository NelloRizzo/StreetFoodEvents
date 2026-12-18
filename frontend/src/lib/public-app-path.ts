/**
 * URL della parte pubblica apribili dall'area operatore.
 *
 * Su Render i due bundle convivono sulla stessa origine:
 *  - build operatore  -> `/`          (rewrite SPA NON configurato)
 *  - PWA clienti      -> `/customers/` (rewrite `/customers/* -> /customers/index.html`)
 *
 * I deep link della build operatore (`/events/<id>`, `/guide/...`, ...) tornano
 * un `200` con corpo vuoto: il browser mostra un index.html senza contenuto e
 * l'id evento/stand si perde. Aprire gli stessi contenuti nella PWA preserva il
 * riferimento: li' il fallback SPA esiste e le pagine pubbliche sono le stesse
 * (_componenti condivisi, vedi `customer-router.tsx`).
 *
 * In sviluppo non c'e' il rewrite di Render e la PWA non e' montata: i link
 * restano quelli storici, che Vite risolve col suo fallback SPA. Lo stesso vale
 * per un deploy con base diversa dalla radice (es. GitHub Pages
 * `/streetfoodevents/`), dove la PWA non viene pubblicata: non si peggiora il
 * comportamento storico.
 *
 * GOTCHA: usare sempre navigazione HARD (`<a href>`, o `<Link target="_blank">`).
 * Un `<Link>`/`<NavLink>` normale naviga lato client dentro il router operatore,
 * che non conosce il prefisso `/customers`: finirebbe di nuovo su una pagina
 * vuota. Le rotte di destinazione devono esistere in `customer-router.tsx`.
 */
const CUSTOMERS_BASE = '/customers'

export function publicAppPath(path: string): string {
  if (!import.meta.env.PROD || import.meta.env.BASE_URL !== '/') return path
  const withSlash = path.startsWith('/') ? path : `/${path}`
  if (withSlash === CUSTOMERS_BASE || withSlash.startsWith(`${CUSTOMERS_BASE}/`)) return withSlash
  return `${CUSTOMERS_BASE}${withSlash}`
}
