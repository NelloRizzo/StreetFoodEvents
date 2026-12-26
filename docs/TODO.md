# TODO — Street Food Events
_(ogni voce è separata dalle altre con una riga bianca)_

## Bug riscontrati in questa sessione
- _(nessun bug aperto: vedi CHANGELOG.md)_

## In corso
_(Regola generale: spostare qui come prima cosa ogni task che intendiamo affrontare nella sessione corrente. Quando chiusa, rimuoverla da qui e registrarla in CHANGELOG.md nello stesso commit del codice.)_

## Note del supervisore
_(Note ricevute dal supervisore. Ogni nota va analizzata e risolta: implementazione + registrazione in CHANGELOG, oppure decisione esplicita documentata qui. Priorità tra parentesi quadre.)_

- [Alta] **Gestione ruoli per utente (UX/admin)**: si parte dall'elenco degli utenti e per ogni utente si vedono i ruoli assegnati e quelli assegnabili, modificabili in place. Admin di evento assegna i ruoli su uno specifico evento; admin di piattaforma assegna solo ruoli di admin di evento. (Attuale `UserRolesPage` è una lista globale assegnazioni + form separato; da riprogettare.) _Decisione di prodotto (26/12/2026)_: «admin di piattaforma assegna solo ruoli di admin di evento» si interpreta come **platform-admin conserva la facoltà di assegnare tutti i ruoli**, mentre **event-admin resta limitato ai ruoli di evento/stand del proprio evento** (non può assegnare `event-admin` né ruoli platform). La riprogettazione UX parte dall'elenco utenti con assegnazioni modificabili in place.
- [Sicurezza Alta — **RISOLTA 26/12/2026**, vedi CHANGELOG] **Visibilità dati stand**: solo l'amministratore di uno stand può vedere le informazioni relative al proprio stand (nemmeno l'event-admin, che richiederebbe un ruolo dedicato). L'event-admin può vedere i dati aggregati della manifestazione (compresi i fatturati dei diversi stand). Verificare/auditare controller e report ordini/stand (oggi `getStandReport` e alcune letture consentono accesso event-admin/staff evento). _Decisione confermata_: il ruolo dedicato è lo `stand-admin` esistente (scope `stand`, assegnazione esplicita sullo stand, additiva a `event-admin`); `GET /orders/report/stand/:standId` ora è 403 per event-admin/event-cashier senza quell'assegnazione, mentre il report aggregato evento resta accessibile con i fatturati per stand. Invariati (conferma prodotto): lettura/gestione ordini operativa, `gift-stats`, `resetOrderCounter`, `deleteStandOrders`; `cashier` mantenuto.
- [Bassa] **PWA icona vecchia**: la PWA presenta ancora la vecchia icona SVG anziché la nuova. Verificare asset in `frontend/public` + `vite.customer.config.ts` manifest/icons e cache PWA.

- [Alta] **Home page: priorità a blog ed eventi + UI liquid/glass responsive**: dare più importanza a blog e agli eventi rispetto alla piattaforma; UX migliore con enhancement UI verso stili liquid/glass, massimamente responsive. (Impatto soprattutto `frontend/src/pages/HomePage.tsx` + stili.)
- [Media] **Blog: pubblicazione programmata e scadenza**: le notizie devono prevedere opzionalmente data di pubblicazione (se assente pubblica subito) e data di scadenza (se assente mostrata sempre; se scaduta solo nello storico). Prevedere pagina di ricerca/archivio nel blog. (Richiede model + API + filtri + UI edit/lista/archivio.)

## Prossime Implementazioni

### Piano sicurezza (priorità) — ref. `docs/sicurezza/`
Fonte: `docs/sicurezza/Checklist correzioni StreetFoodEvents.md` (verifica esterna 2026-12-16) + `docs/sicurezza/Rapporto backend e autenticazione StreetFoodEvents.md` (audit codice, commit `14b80e9`). Nessun codice modificato; solo piano. Stime: giorni/uomo (1 dev full-stack), includono test/verifica; parallelizzabile in 2 stream (backend sicurezza / frontend+contenuti) riducendo il calendario, non lo sforzo. **Nota Render**: `render.yaml` è stato **eliminato** (servizi gestiti manualmente, no Blueprint); redirect/rewrite/header/env/deploy hook si verificano/modificano nel **Render Dashboard**.

#### P0 — Contenimento immediato (0,5–1 giorno) — blocca il rischio esposto
- [ ] **SEC-00** Rotazione deploy hook Render (0,5 h). Ruotare i 2 hook esposti in `.github/workflows/deploy.yml`; sostituire con GitHub Actions secrets o auto-deploy nativo; invalidare i vecchi. _Esigenze_: accesso admin GitHub + Render Dashboard; confermare se repo pubblico. _Done_: nessun hook valido in chiaro.
- [ ] **SEC-01** Verifica credenziali seed in produzione (0,5–1 h). Verificare in DB prod utenti seed/password note e ruolo `platform-admin`; se presenti disabilitare/ruotare password/revocare sessioni. Valutare guardia anti-produzione per script populate/reset. _Esigenze_: accesso DB prod (o ops); decidere quale admin reale mantenere. _Done_: nessun account con credenziale nota attivo.
- [ ] **SEC-02** Contenimento registrazione (1–2 h). **Parzialmente completato da SEC-12** (Dic 2026): registrazione aperta solo come utente standard senza ruolo, conferma email obbligatoria prima di sessione/password, nessun bootstrap primo-utente admin, rate limit su register/login/activate/resend-activation (SEC-12/13). **Resta aperto**: CAPTCHA Turnstile sulla registrazione pubblica (2° strato, richiede chiavi provider) e il prerequisito SEC-21 (chiusura route solo-auth operative, completato) prima di considerare sicura la registrazione aperta (D1). _Esigenze_: chiavi Turnstile; accesso deploy. _Done_: nessun account self-service ottiene privilegi (verificato da SEC-12); registrazione pubblica protetta anche dai bot (Turnstile).
- [ ] **SEC-03** Inventario produzione manuale (0,5 h). Da Render Dashboard: topologia frontend/API (same-site/cross-site), redirect/rewrite reali, env presenti (solo nomi), HTTPS/HSTS, WAF/rate-limit edge, config cookie. _Esigenze_: accesso Render Dashboard; nessun segreto copiato. _Done_: inventario compilato (input per SEC-11/52/53).

#### P1 — Hardening auth/CORS + autorizzazioni + logica critica (9–14 giorni)
**Wave 1 — Auth + CORS/CSRF (2–3 g)**
- [x] **SEC-14** Session hardening (0,5 g). **Fatto (Dic 2026)**: revoca delle altre sessioni al cambio password (sessione corrente conservata) e di tutte le sessioni al reset da admin; tetto `AUTH_MAX_SESSIONS_PER_USER` (default 5) con revoca delle più vecchie al login, senza bloccare l'accesso; allowlist e validazione tipi in `updateMe`. **Timeout di inattività NON implementato per decisione D9**: le sessioni seguono eventi di 3-4 giorni, quindi resta solo il TTL assoluto di 12 h. _Done_: cambio password invalida sessioni vecchie.

**Wave 2 — Baseline autorizzazioni (4–6 g)**
- [x] **SEC-21** Chiudere route solo-auth ad alto impatto (1,5–2 g). **Fatto (Dic 2026)**: upload/media chiusi per ruolo (D4, già committato) + chiusura dei residui: `GET/GET:id/PATCH/DELETE /users` solo platform-admin (paginazione + serializer senza `passwordHash`), selettore cassa leggero `GET /users/select` e `/users/select/:userId` con scope evento/stand verificato nel controller (l'id evento arriva in query, non nel path); ordini list/get/report/gift-stats/mutazioni con scoping (platform-admin / staff evento-stand / cliente solo propri ordini) e controlli ownership nel controller; `usage-contracts` e `user-stations` limitati a platform/event-admin (e stand-admin per le postazioni) con scope derivato dal record; CRUD alias e scritture catalogo/config (`products`, `event-products`, `pois`, `stations`, `roles` lista) riservati ai ruoli operativi coerenti (scope evento/stand verificato nel controller quando l'id non è nel path). Nuovo `authorization-scope.service.ts` come fonte unica per gli scope lato controller. Frontend allineato al selettore cassa (`/users/select`). Test negativi: `sec-21-authorization.test.ts`. _Done_: utente senza ruolo → 403 su endpoint operativi; test negativi.
- [x] **SEC-22** Correzione `hasRole` e flag admin (1 g). **Fatto (Dic 2026)**: `hasRole` usa `getScopeAssignments` (tutte le assegnazioni correnti, con `startsAt/endsAt` e ruolo attivo) e risolve prima gli slug/id dei ruoli ammessi, poi verifica lo scope stretto per ogni assegnazione; wildcard `null` riservato al solo slug `platform-admin` (che resta esplicito nei guard), uguaglianza evento/stand e appartenenza dello stand all'evento su route con entrambi i parametri. Allineati `getEventAccess`/`listEvents`, `/auth/me`, `/auth/me/roles`, `/auth/me/stands` e `compareEvents` (flag admin solo per slug `platform-admin` esplicito, finestre temporali applicate). Test: `role.middleware.test.ts` riscritto (18) + `sec-22-role-scope.test.ts` (4) + adeguamento fixture exchange a ruoli event-scoped. _Done_: ruolo scaduto/cross-scope non autorizza.
- [x] **SEC-23** Scope route evento/stand/contest/photo/ads/frame/promozioni/adesioni (1–1,5 g). **Fatto (Dic 2026)**: `eventParam` e controllo di appartenenza su eventi/stand/contest/photo-contest/promozioni (get/qr/usage/patch/delete vincolati all'evento del path) e adesioni (`loadAdhesionFromParams` su tutte le operazioni per `:adhesionId`, `isAdminForEvent` e `isStandMember` allineati a `getScopeAssignments` di SEC-22, con `event-admin` dell'evento e `stand-admin` dello stand come unici gestori, platform-admin escluso dalle adesioni come da matrice); risorse globali `advertisements` e cornici `/api/frames` riservate a `platform-admin` (decisione esplicita), sidebar «Cornici» nascosta agli altri ruoli. _Done_: test cross-evento/cross-stand negativi.

**Wave 3 — Logica di business critica (3–5 g)**
- [ ] **SEC-30** Ordini: scope + atomicità (1,5–2 g). Scope mutazioni/letture; claim atomico condizionale in transazione per cancel/pay/status/cancelItems; no doppio rimborso/addebito; fix `cancelOrderItems` con sconti/gift; validare quantità intere/tetti/tipi. _Esigenze_: SEC-20; test concorrenza. _Done_: doppia richiesta non duplica effetti.
- [ ] **SEC-31** Ricevuta/kiosk/track pubblici (0,5–1 g). **(D5)** Ricevuta/track restano pubbliche senza login (UX QR), ma con token opaco firmato/non indovinabile (niente id raw sfruttabile) e senza campi sensibili (niente `promotionCode`); `?url` kiosk ignorato/validato. Valutare funzionamento in `.local/`. _Done_: QR pubblico funziona, nessun dato riutilizzabile esposto.
- [ ] **SEC-32** Promozioni (0,5 g). Lookup `{_id,eventId}` ovunque; validate/redeem solo cassa autorizzata + rate-limit; passare sempre `standId`; codici alta entropia; limiti per `eventUserId` atomici. _Done_: no oracolo codici.
- [ ] **SEC-33** Exchange hardening (1 g). Cassa aperta obbligatoria per top-up/refund (o policy); proprietà/ruolo master su cassa; tetti+conferma server-side per reset/adjust/settlement; operazioni atomiche; no `Promise.all` su transazioni Mongo. _Esigenze_: decisione separazione compiti. _Done_: operazioni critiche limitate e tracciabili.
- [ ] **SEC-34** Sync push scoped (1–1,5 g). Vincolare record a stand/evento autenticato; allowlist campi (no mass assignment); rifiutare cross-tenant; token per postazione revocabile/rotazione; confronto token constant-time; rate-limit; audit log. _Esigenze_: **coordinamento app `.local/`** (protocollo sync), test end-to-end; se si tocca `.local/` rigenerare `distro/local-app.tar` dopo verifica. _Done_: stand A non scrive dati stand B.

#### P2 — Superfici pubbliche, igiene, verifica (6–10 giorni, parziale parallelo)
**Wave 4 — Superfici pubbliche e anti-abuso (2–4 g)**
- [ ] **SEC-40** Recensioni (0,5–1 g). **(D6, post-moderation)**: rate-limit+CAPTCHA, limiti lunghezza/validazione server, dedup guest robusta (token server-side non riemettibile a vuoto), verifica stand appartenente a evento, sanitizzazione output, strumenti hide/gestione rapidi; auto-hold opzionale solo se volume lo richiede. _Esigenze_: provider CAPTCHA; soglie rate-limit.
- [ ] **SEC-41** Upload foto pubblico + delete (0,5 g). **(D6)**: rate-limit, verifica evento esistente/avviato, delete solo autorizzato (photo-admin/owner), limiti concorrenza; moderazione opzionale.
- [ ] **SEC-42** Contest/draw (1 g): segreto POI nel QR verificato server-side, participant token server-side, `claimCode` non pubblico, CSPRNG lungo, rate-limit. **(D4)** Nessun contest/QR stampato attivo → schema nuovo senza compatibilità.
- [ ] **SEC-43** Email subscription/GDPR (0,5 g): double opt-in, unsubscribe tokenizzato, no riattivazione silenziosa, CSV safe, privacy allineata.
- [ ] **SEC-44** SSRF frame/URL media (0,5 g): allowlist Cloudinary progetto, timeout/max size/content-type forzato o redirect; validare URL image/document.

**Wave 5 — Validazione, logging, header (2–3 g)**
- [ ] **SEC-50** Validazione input sistematica (1–1,5 g): Zod su body/query/params critici; blocco operatori oggetto in query; cap numerici/interi; normalizzazione tipi.
- [ ] **SEC-51** Logging/errori/proxy (0,5 g): redazione URL/query sensibili; logger strutturato; messaggi client generici; no `error.message`/upstream body al client; token Meta in header; `trust proxy` se dietro Render.
- [ ] **SEC-52** HTTPS/header/cookie (0,5 g, **Render Dashboard**): redirect HTTP→HTTPS, HSTS dopo verifica, CSP/anti-iframe/X-Content-Type-Options/Referrer-Policy, cookie `Secure/HttpOnly/SameSite`. _Esigenze_: SEC-03; accesso dashboard; verifica curl/browser.
- [ ] **SEC-53** SPA fallback / 404 / robots / privacy (0,5 g, **Render Dashboard**): fallback SPA e 404 custom via rewrite/redirect (solo Rewrite, nessun Redirect che mandi a `/index.html`); `robots.txt`/sitemap; testi pubblici generici; analytics solo post-consenso; privacy allineata. _Esigenze_: accesso dashboard; contenuto legale.
- [ ] **SEC-54** Dipendenze + secret scanning (0,5 g): audit lockfile, update vuln high/critical compatibili, secret scanning in CI.

**Wave 6 — Verifica e regressioni (2–3 g, in parallelo)**
- [ ] **SEC-60** Test autorizzazione negativi (1,5–2 g): matrice ruoli/scope/scadenza/disattivato; test CORS/CSRF; test race ordine.
- [ ] **SEC-61** Verifica produzione post-fix (0,5–1 g): checklist manuale prod (header/cookie/HTTPS/CORS/rate-limit/deep-link/404/robots/seed assenti/registrazione). _Esigenze_: account prova per ruolo.
- [ ] **SEC-62** Processo (0,5 g): regola PR “nuova route = auth+ruolo+scope+test negativo”; secret scanning; nota `.local/` + rigenerazione `distro/local-app.tar` quando fix security-critical toccano `.local/`.

**Totale stimato**: ~16–25 giorni/uomo (calendario ~4–6 settimane con 1 dev; ~2–3 con 2 stream). **Ordine**: Wave 0 subito → Wave 1+2 → Wave 3 → Wave 4/5 → Wave 6 continuo.

**Decisioni (chiuse 2026-12-17)**
- **D1 — Modello account (DECISA):** registrazione self-service aperta **solo come utente standard** (nessun ruolo/nessun privilegio operativo). **Conferma email obbligatoria** + **rate limit obbligatorio** su register/login/activate/(reset futuro); **CAPTCHA consigliato** (preferenza: Cloudflare Turnstile) sulla registrazione pubblica come 2° strato. Operatori solo via invito/assegnazione ruolo admin (flusso esistente). Bootstrap “primo utente = platform-admin” da proteggere/one-shot. _Condizione_: la conferma email non basta da sola — va insieme a SEC-12/SEC-13 e **SEC-21** (chiudere le route solo-auth operative) prima di considerare sicura la registrazione aperta.
- **D2 — Topologia prod / Render (DECISA, vincolo):** piano **Render free**, due servizi manuali separati (frontend static + backend web), no Blueprint. La topologia reale è **cross-site** (origin diversi). Same-site proxy `/api` non è dato per disponibile su static site Render free → assumere **cross-site**: mantenere `SameSite=None; Secure` sul cookie ma applicare **SEC-10 + SEC-11** (CORS allowlist rigida + difesa CSRF: verifica Origin/Referer sulle mutazioni e/o token anti-CSRF/header custom). HTTPS è fornito da Render; redirect/rewrite/header solo da Dashboard. Rate limit in-app (in-memory accettabile su istanza singola free; consapevole che resetta a restart/sleep). Nessun WAF edge garantito.
- **D3 — Registrazione pubblica (DECISA):** **B** — resta aperta, ma solo come “utente standard” con conferma email + rate limit (+ CAPTCHA consigliato) e subordinata a SEC-12/13/21 (vedi D1). Nessuna auto-promozione.
- **D4 — QR contest già stampati (DECISA):** **A** — non ci sono eventi/contest con materiale stampato; SEC-42 può invalidare/rigenerare QR (schema con segreto per-POI) senza vincolo di compatibilità.
- **D5 — Ricevuta/track pubblica (DECISA):** **A** — resta pubblica senza login (UX QR), ma con **token opaco firmato/non indovinabile** (niente id raw sfruttabile) e senza campi sensibili (niente `promotionCode`); `?url` kiosk ignorato/validato. Valutare funzionamento anche in contesto `.local/`.
- **D6 — Moderazione recensioni/foto (DECISA):** **B** — post-moderazione hardening (visibile subito) con rate-limit/CAPTCHA/limiti lunghezza/dedup robusta/anti-spam + strumenti di hide/gestione rapidi; (opzione C/auto-hold solo se volume lo richiede). Foto: post-moderation + rate-limit + delete solo autorizzato.
- **D7 — Porting in `.local/` (DECISA):** **A** — portare in `.local/` solo fix di protocollo condiviso/sync (SEC-34) e le fix strettamente necessarie alla compatibilità; le altre caso per caso. Ogni modifica a `.local/` verificata → rebuild + `docker save local-app -o distro/local-app.tar`.
- **D8 — Accessi (DECISA):** seguire raccomandazione — pacchetto accessi prima di Wave 0: GitHub admin/maintainer (secrets, visibilità repo), Render Dashboard (2 servizi: env/rewrite/redirect/deploy hook/header/HTTPS), DB prod read (write solo per bonifica), account prova per ruolo (`platform-admin`, `event-admin`, `stand-admin/cashier/cucina`, utente senza ruoli, cliente/anonimo).
- **D9 — Sessioni (DECISA 20/12/2026):** niente timeout di inattività per ruoli privilegiati: le sessioni sono sporadiche e legate a eventi di 3-4 giorni, quindi un idle timeout interromperebbe casse e display lasciati aperti. Limite effettivo = TTL assoluto (`AUTH_SESSION_TTL_HOURS`, default 12 h); in più tetto di 5 sessioni attive per utente (`AUTH_MAX_SESSIONS_PER_USER`) e revoca al cambio/reset password.

## Debiti tecnici noti

- _(nessun debito tecnico aperto)_

---

## Feature Implementabili (AI-ready)

### 1. Notifiche Push in Tempo Reale
- **Descrizione**: sistema di notifiche push per aggiornamenti ordini, promozioni eventi, scadenze contest
- **Tecnologia**: WebSocket o Server-Sent Events + Service Worker
- **API da implementare**: `/api/notifications` (CRUD), `/api/notifications/subscribe` (registrazione device)
- **Frontend**: componente toast/notification center, abilitazione/disabilitazione notifiche
- **Motivazione**: migliorare esperienza utente con aggiornamenti istantanei

### 2. Prenotazioni Stand
- **Descrizione**: sistema di prenotazione slot temporali per visitare stand specifici
- **Modello**: `Reservation { eventId, standId, userId, timeSlot, status }`
- **API**: CRUD prenotazioni, disponibilità slot, check-in
- **Frontend**: calendar picker, lista prenotazioni, QR code check-in
- **Motivazione**: ridurre code, migliorare gestione flussi visitatori

### 3. Statistiche Avanzate Evento — **IMPLEMENTATA** (Ott 2026)
- **Feature A (registrata, da implementare)**: tracciamento delle edizioni della stessa manifestazione tramite campo `Event.seriesKey` propagato da `duplicateEvent`, elenco edizioni per serie, confronto automatico tra edizioni. Oggi il confronto è manuale (opzione C). Motivazione: supporto decisionale su edizioni ricorrenti.
- **Fatto**: pagina `Analisi vendite` (`/admin/events/:eventId/analytics`) + endpoint `GET /api/events/:eventId/analytics` con vendite per ora, prodotti più venduti, tempo medio di preparazione (bucket a confini fissi) e vendite per stand. Grafici in CSS, non librerie. Vedi CHANGELOG Ottobre 2026.
- **Scostamento dal piano originale**: la `mappa calore presenze` è diventata una **mappa delle vendite per stand** (cerchi Leaflet proporzionali al fatturato): dei visitatori non c'è il GPS, quindi non esiste un dato di posizione aggregabile. **Export CSV fatto** (Ott 2026: pulsante «Esporta CSV» in testata con un unico file contenente tutte le sezioni e il filtro attivo; da una seconda iterativa anche i **pulsanti «Esporta CSV» in testa alle tabelle** — dettaglio per stand e prodotti più venduti in Analisi vendite, dettaglio per stand in Stima visitatori — per scaricare la sola tabella col filtro attivo — vedi CHANGELOG); per il PDF vale la stampa già esistente (`window.print`), non è previsto un export dedicato.
- **Motivazione**: supporto decisionale per organizzatori

### 6. Multi-lingua (i18n) — Piano dettagliato (Ago 2026)
- **Scope**: solo pagine pubbliche; admin resta in italiano
- **Lingue**: configurabili dall'admin (qualsiasi lingua)
- **Due domini**: (A) UI strings (react-i18next) e (B) Contenuti tradotti (DB + Groq AI)

#### UI Strings (react-i18next + i18next-browser-languagedetector)
- **Pagine pubbliche** (~12): LandingPage, EventsPage, EventDetailPage, EventStandMenuPage, EventGalleryPage, SlideshowPage, EventMenuPage, LoginPage, RegisterPage, ActivationPage, AliasRedirectPage, NotFoundPage
- **Componenti shared**: CookieConsentBanner, PublicHeader, PublicBottomBar, LanguageSelector (nuovo)
- **Setup**: `frontend/src/i18n/index.ts`, `frontend/src/locales/{it,en}.json`, hook `useTranslation()`
- **Detection**: localStorage → navigator.language → fallback `it`
- **LanguageSelector**: dropdown nella navbar pubblica (solo pagine pubbliche)

#### Content Multilingua (schema embedded + Groq)
- **Schema Mongoose**: `nameTranslations: Map<String, String>` + `descriptionTranslations: Map<String, String>` su Event, Stand, EventProduct
- **API**: `GET /api/events?lang=xx` ritorna contenuti tradotti con fallback a default
- **Admin UI**: tabs linguistiche nei form Evento/Stand/Prodotto (una tab per lingua attiva)
- **LanguagesPage** (sotto Platform): gestione lingue attive (codice, nome, flag, default)

#### Groq AI Fallback (eager on-save)
- **API**: `https://api.groq.com/openai/v1/chat/completions` (modello `llama-3.3-70b-versatile`, gratuito)
- **Strategia**: quando l'admin salva un contenuto → Groq traduce in tutte le lingue attive automaticamente
- **Admin**: può revisionare/correggere dopo; pulsante "Traduci in tutte le lingue"
- **Cache**: traduzioni salvate in `*Translations` fields, accesso diretto (niente cache extra)

#### Lingua visitatore
- **Auto-detect**: Accept-Language del browser
- **Selettore manuale**: dropdown opzionale nella PublicHeader
- **localStorage**: salva preferenza per visite successive

#### Tempistiche stimate
| Fase | Giorni |
|---|---|
| Schema DB (aggiungere *Translations fields) | 1-2 |
| Core i18next + locale files + detection | 2-3 |
| LanguageSelector + PublicHeader | 1 |
| API content con `?lang=` param | 2 |
| Groq service + eager translate on save | 2-3 |
| Admin UI: tabs linguistiche | 3-4 |
| Admin LanguagesPage | 1-2 |
| Public pages: sostituire hardcoded text | 3-4 |
| Test + polish | 2 |
| **TOTALE** | **~18-22 giorni** |

- **Motivazione**: internazionalizzazione eventi turistici, accesso visitatori stranieri

### 7. Esportazione Dati
- **Descrizione**: export ordini, transazioni, utenti in formati standard
- **Formati**: CSV, Excel (xlsx), PDF con grafe
- **API**: `/api/export/:type` con filtri data/evento/stand
- **Frontend**: pulsanti export con filtri, preview
- **Stato attuale**: esiste l'export CSV **client-side** del resoconto incassi (`EventOrdersPage`), quello di `Analisi vendite` (`lib/analyticsCsv.ts`, file unico + pulsanti in testa alle tabelle per singola sezione) e quello del dettaglio per stand della stima visitatori (`lib/visitorsCsv.ts`); tutti importano le convenzioni da **`frontend/src/lib/csv.ts`** (separatore virgola, punto decimale, BOM UTF-8, helper `num`/`pct`/`dateTime`) — non ricopiare le funzioni. L'export server-side di ordini/transazioni/utenti qui descritto resta da fare.
- **Motivazione**: compliance fiscale, analisi esterne

### 8. Sistema Abbonamenti
- **Descrizione**: abbonamenti periodici per accesso premium
- **Modello**: `Subscription { userId, plan, startDate, endDate, status }`
- **Piani**: Basic (ordini), Pro (analytics), Enterprise (multi-Evento)
- **API**: gestione abbonamenti, verifica accesso
- **Frontend**: pagina piani, gestione abbonamento
- **Motivazione**: monetizzazione SaaS

### 9. Integrazione Payment Gateway
- **Descrizione**: pagamento online con carte/bonifici
- **Provider**: Stripe, PayPal, bonifico bancario
- **API**: `/api/payments/create-intent`, webhook conferma
- **Frontend**: form pagamento sicuro, storico transazioni
- **Motivazione**: vendita online, pre-vendita

### 10. App Mobile (PWA) — **IMPLEMENTATA IN PARTE** (Set 2026)
- **Fatto**: PWA clienti installabile con app-shell offline (`vite-plugin-pwa` su `vite.customer.config.ts`: `display: standalone`, workbox con precache degli asset, `navigateFallback: '/customers/index.html'`, `navigateFallbackDenylist: [/^\/api\//]`, `registerType: 'prompt'` per non forzare l'aggiornamento). Le route admin sono in un bundle separato e non vengono cacheate.
- **Da fare**: vedi "Idee e implementazioni future" (touch, push, gesture, verifica responsive), con la valutazione di merito.
- **Descrizione originale**: esperienza mobile nativa, installazione home screen, push notifications
- **Motivazione**: esperienza mobile, accessibilità

### 11. Gestione Staff Avanzata
- **Descrizione**: turni, assegnazioni, timetable per personale
- **Modello**: `Shift { userId, standId, date, startTime, endTime, role }`
- **API**: CRUD turni, disponibilità staff, assegnazione automatica
- **Frontend**: calendar view, swap turni, notifiche assegnazioni
- **Motivazione**: organizzazione lavoro, riduzione conflitti

### 12. Sistema Badge e Gamification — **fatto (1° blocco)**
- **Stato**: modello, assegnazione automatica e profilo utente **implementati e testati** (Ott 2026: 13 test backend + 6 frontend). Nessun nuovo ruolo, nessuna classifica, nessuna assegnazione manuale.
- **Fatto**: `Badge { userId, type, earnedAt, eventId|null }` con indice unico `{ userId, type }`; `syncBadges(userId)` come **unico** punto di attacco (retroattivo e auto-guarente, niente script di backfill); `GET /api/badges/me` con solo `authMiddleware` (i dati sono del chiamante, nessun `userId` in query); sezione "I tuoi badge" in `ProfilePage` con **progresso** sui bloccati; `detachEventFromBadges()` alla cancellazione evento (il badge resta, perde solo il contesto).
- **Tipi reali**: "Primo ordine" 🧾, "Esploratore" 🧭 (3 stand distinti), "Nottefondista" 🌙 (dopo le 22 **locali**, da qui `Event.timezone`), "Fotografo" 📷 (3 foto), "Seguace" 💛 (2 eventi preferiti). Catalogo unico in `services/badge-catalog.ts` (label + icone viaggiano nella risposta).
- **Escluso di proposito**: "**Top Spender**" — premiare chi spende di più è il messaggio sbagliato in un evento dove si consumano token.
- **Rimandato — "Cacciatore POI"**: `ContestParticipation` **non ha `userId`** (partecipante anonimo con UUID in `localStorage`). Per farlo serve legare la partecipazione all'utente quando esiste: è una modifica al flusso contest, non un badge.
- **Leaderboard**: sempre rimandata, per privacy e per il messaggio che manderebbe.
- **Residuo (valutare)**: badge a "numero di ordine specifico impostabile da admin" — un traguardo arbitrario deciso da chi gestisce; da valutare solo se ha un uso concreto (es. "ordine n. 100 dell'evento").

### 13. Chat in Tempo Reale
- **Descrizione**: chat tra utenti e stand per ordini/assistenza
- **Tecnologia**: WebSocket + MongoDB per persistenza
- **Modello**: `Message { senderId, receiverId, standId, content, timestamp }`
- **Frontend**: chat window, notifiche messaggi
- **Motivazione**: supporto clienti, comunicazione diretta

### 14. Audit Log
- **Descrizione**: tracciamento modifiche critiche per sicurezza
- **Modello**: `AuditLog { userId, action, entityType, entityId, changes, timestamp }`
- **Middleware**: hook su operazioni CRUD sensibili
- **API**: `/api/audit-logs` con filtri (solo admin)
- **Frontend**: pagina audit log con filtri
- **Motivazione**: sicurezza, compliance, debugging

### 15. Integrazione GTM (eventi analytics)
- **Descrizione**: estendere il dataLayer/GTM (già presente per ordini cassa, coupon e ordini dal menu) con eventi aggiuntivi:
  - QR Code scansionati (scene contest, menu, recensioni);
  - utilizzo dei Token (top-up/refund/spese osservabili via GTM);
  - percorsi più frequentati nei contest;
  - performance delle diverse aree (discutere).
- **Nota**: la stima visitatori è già implementata in-app (`GET /api/events/:eventId/visitors`), l'eventuale push dei dati in GTM è valutabile in futuro.

### 16. PWA clienti — valutazioni rimandate (Ott 2026)
Queste voci completano **10. App Mobile (PWA)** e sono **non urgenti**: analizzate e rimandate di proposito, non dimenticate. Ogni voce porta con sé la misura e la valutazione, così non va rifatta da capo. **Indicazioni per gli agenti**: non vanno implementate d'iniziativa senza una richiesta esplicita; l'ultima voce descrive **cosa esiste già**, non un lavoro da fare.

- **Ottimizzazione touch** (valutata Ott 2026, **non fatta per scelta**): è l'unica voce di valutazione che merita davvero il lavoro, e costerebbe poco. Due difetti misurati: ① il pulsante più toccato dell'app (`.addBtn` nel menu stand, `EventStandMenuPage.module.scss:345`) ha `padding: 0.4rem 0.9rem` e **nessun `min-height`** → alta ≈29px: passa il minimo WCAG AA (24px) ma è sotto i 44px raccomandati da Apple e i 48dp di Material; sulle pagine pubbliche ci sono 316 blocchi di stile e sole 13 dichiarazioni `min-height`. ② **100+ regole `:hover` in ~60 file e zero `@media (hover: hover)`**: su telefono lo stile hover resta applicato dopo il tocco finché non si tocca altro. Intervento proposto, tutto CSS e senza toccare l'architettura: `touch-action: manipulation` in `global.scss`, hover sotto `@media (hover: hover)` e `min-height` con token condiviso. **Ambito consigliato: solo pagine pubbliche** — l'admin è desktop e lì il problema touch non esiste.
- **Push notifications** (valutata Ott 2026, **consigliata rimandare**): il caso d'uso ovvio ("il tuo ordine è pronto") è già coperto dalla pagina di tracking e dal display pubblico, che in un evento restano accese. Servirebbero davvero alla postazione di cucina, ma l'ostacolo è serio: `vite.customer.config.ts` usa la strategia predefinita `generateSW`, e **Workbox in quella modalità non supporta gli handler `push`** → serve passare a `injectManifest` con un `sw.ts` proprio, riscrivendo l'app-shell offline che oggi funziona. Servono inoltre VAPID, `web-push` lato backend, modello `PushSubscription`, gestione delle subscription morte (410) e il vincolo di Render free (un solo processo). **Decisivo: sull'app locale non è possibile**, perché `.local/docker-compose.yml:16` serve su `http://<host>:4000` e service worker e push richiedono un contesto sicuro: per usarle in piazza servirebbe TLS con certificato autofirmato da installare a mano su ogni telefono. Su iOS funzionano solo con la PWA installata nella home screen.
- **Gesture** (valutata Ott 2026, **consigliata cancellare**): non c'è nessuna interazione che le richieda (niente carousel da scorrere, niente drag-and-drop lato cliente; Leaflet gestisce già pan e zoom al tocco). Implementare gesture senza un caso d'uso porta a navigazioni accidentali proprio mentre un visitatore sta ordinando.
- **Verifica del layout responsive** (valutata Ott 2026): è QA, non una feature. Non esiste tooling di test visivo (solo vitest unitari), quindi sarebbe un giro manuale sulle pagine pubbliche; l'unico controllo automatico sensato coprirebbe la regola "bersagli di tocco", non l'aspetto reale.
- **Stato attuale**: installabile (manifest, `standalone`, icone maskable e apple-touch), con prompt di installazione (`CustomerPwaPrompt.tsx`: `beforeinstallprompt`, riconoscimento standalone, dismissal persistito), app-shell offline (workbox precache + `navigateFallback: '/customers/index.html'` con denylist delle API), viewport touch-ready (`width=device-width, viewport-fit=cover`) e 59 media query. Le route admin restano fuori dal bundle customer e non vengono cachate.

### 18. Visualizzazione Google Maps su EventMapPage (feature futura)
- Mostrare stand e POI dell'evento anche su una visualizzazione "Google Maps" scelta dall'utente nella mappa.
- Orientamento: soluzione **ufficiale con API key** (Google Maps JavaScript API), non endpoint tile non ufficiali (violano i ToS Google).
- Richiede: chiave API Google Cloud (Maps JavaScript API) configurata come `VITE_GOOGLE_MAPS_KEY`, vista/mappa dedicata con marker custom per evento, stand e POI (popup come l'attuale pagina Leaflet).
- Stato attuale: EventMapPage usa Leaflet con tile Esri (Satellite + Mappa); marker già renderizzati come overlay, ma nessuna base layer Google.

### 19. Warning di compilazione — inventario e stime (Ott 2026)
Risposta alla nota del supervisore «Quanto lavoro ci vuole per eliminare tutte le warnings di compilazione?». Inventario misurato il 19/10/2026, non a occhio:

- **Backend: zero warning.** `npm run lint` (0 errori, 0 warning), `npm run typecheck` pulito, `npm run build` senza avvisi. Non c'è nulla da fare.
- **Frontend — ESLint: 10 warning, tutti `react-hooks/exhaustive-deps`, 0 errori.** Per file:
  - `ImageUploader.tsx:19` — l'inizializzazione condizionale di `images` rende le dipendenze del `useCallback` instabili: va wrappata in un `useMemo` proprio. **Banale.**
  - `MapPicker.tsx:108` e `:117` — due `useEffect` senza dipendenze (`center`, `onChange`, `resetCenter`, `currentLat/Lng`…); il `onChange` però viene dai componenti chiamanti, quindi serve `useCallback` a monte in più pagine. **Il caso più scomodo.**
  - `EventCashierPage.tsx:181` (`stands`), `EventsPage.tsx:380` (`fetchEvents`), `OrderDetailPage.tsx:57` (`load`), `StandDetailPage.tsx:142` e `:239` (`fetchStand`, `fetchStations`, `checkFavorite`, `fetchEventProducts`) — `useEffect` che richiedono `useCallback` sui fetch definiti nel body: refactor meccanico, ma ognuno va verificato per non introdurre loop di fetch (il motivo per cui le dipendenze sono state lasciate fuori).
  - `EventDetailPage.tsx:117` e `EventStandMenuPage.tsx:168` — due `useMemo` che mancano `event`: aggiungere la dipendenza è un attimo, verificare che non ricalcoli troppo spesso.
  - **Stima: 2–4 ore** per tutti e 10.
- **Frontend — vite build: un solo chunk da 2,18 MB (621 kB gzip) > soglia 500 kB.** La correzione vera è il code splitting con `React.lazy`/`Suspense` sulle rotte del router principale: **mezza giornata** incluse la verifica dello stato di caricamento su ogni rotta. Alzare `chunkSizeWarningLimit` silenzia l'avviso senza ridurre il bundle — è mascheramento, non fix, e non va fatto.
- **`PLUGIN_TIMINGS`** (avviso del build tool sul tempo di `vite:css`): è un'informazione sugli strumenti di build, non un difetto del codice — non è eliminabile.
- **Totale realistico per arrivare a zero warning: circa 1 giorno** (2–4 h ESLint + mezza giornata code splitting). Non è urgente: i warning attuali non indicano bug, sono scelte note di dipendenze React.

### 20. Adesione Stand a Manifestazione
- **Aperti**: pagamento online di quota di partecipazione e caparra tramite Payment Gateway (oggi i campi `participationFee`/`deposit` su `Event` con scadenze `participationFeeDeadline`/`depositDeadline` sono informativi, accettati con checkbox nel wizard; il payment gateway resta fuori scope). Futuro ruolo `stand-owner` dedicato (oggi si riusa `stand-admin`).

