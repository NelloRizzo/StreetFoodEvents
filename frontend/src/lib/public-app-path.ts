/**
 * URL della parte pubblica apribili dall'area operatore.
 *
 * I link puntano alle route pubbliche della build operatore (`/events/...`,
 * `/guide/...`), che esistono anche nel router admin (`frontend/src/router.tsx`).
 * Non si riscrivono verso `/customers/` (PWA clienti): la PWA non espone le
 * funzioni admin e rimanderebbe l'utente amministrativo fuori dal contesto
 * operativo. Il deep-link su Render richiede il Rewrite SPA `/* -> /index.html`
 * (solo Rewrite, nessun Redirect) configurato nel Dashboard.
 *
 * GOTCHA: usare sempre navigazione HARD (`<a href>`, o `<Link target="_blank">`)
 * quando si esce dal contesto router corrente verso un'altra build/entrypoint.
 */
export function publicAppPath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`
}
