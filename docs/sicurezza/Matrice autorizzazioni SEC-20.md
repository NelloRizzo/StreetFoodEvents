# Matrice autorizzazioni SEC-20 — route → guard attuale → classificazione → target

Dicembre 2026. **Matrice approvata** (decisioni D1–D6 adottate come raccomandato).
Inventario completo dei 37 file in `backend/src/routes/` (più i controlli
dentro i controller), fatto dopo SEC-12: da ora un utente auto-registrato **standard**
(nessun ruolo) è un chiamante autenticato a tutti gli effetti, quindi ogni route
"solo-auth" è raggiungibile anche da chi non ha nessun privilegio operativo.

## Regola proposta (da approvare)

> **Nessun ruolo assegnato = solo self-service cliente**: l'utente standard può accedere
> soltanto ai dati propri (`/auth/me*`, badge, preferiti, foto mie, mie recensioni/adesioni),
> sempre con ownership forzata sul chiamante. Tutto ciò che è dato operativo (altre persone,
> ordini/report di stand/eventi altrui, configurazione, scritture catalogo, contratti,
> assegnazioni) richiede un ruolo con scope coerente (`hasRole` con `eventParam`/`standParam`
> dove la route ha un contesto evento/stand).

Legenda guard attuali: **PUB** nessuna auth · **OPT** optional auth · **AUTH** solo
`authMiddleware` (nessun controllo di ruolo/ownership) · **AUTH+ROLE** `hasRole` ·
**CHECK-IN** controllo ruolo/ownership dentro il controller · **TOKEN** auth dedicata (sync).

## Risultati sintetici

- Aree già corrette (AUTH+ROLE/CHECK-IN su tutto): exchange, analytics, visitors, draws
  (gestione), advertisements (gestione), frames/event-frames (scritture), photo-contests
  (scritture), social, blog (gestione), email-subscriptions (gestione), reviews (gestione),
  adhesion-form (scritture), stand-adhesions (approvazioni), contests (gestione),
  categories (scritture), user-roles, stands/events (scritture, con riserva SEC-23),
  promotions (gestione), sync (TOKEN, regime SEC-34).
- **Route AUTH senza alcun controllo** (qualsiasi utente standard le può chiamare):
  `GET /users` e `GET /users/:userId`; l'intero router orders dopo `use(authMiddleware)`
  salvo i CHECK-IN elencati sotto (`listOrders`, `getOrderById`, `getStandReport`,
  `gift-stats`, mutazioni ordine); tutto `upload.routes` (POST e DELETE);
  `DELETE /events/:eventId/photos/:photoId`; scritture di products, event-products,
  pois, stations; tutto usage-contracts; tutto user-stations; aliases (letture e scritture);
  `GET /roles`; `POST promotions/validate` e `redeem-value` (target SEC-32).

## Matrice per area

### 1. Auth e self-service utente — mantenere AUTH (dati propri)

| Route | Guard attuale | Classificazione / target |
|---|---|---|
| `POST /auth/*` (register, resend-activation, activate, login) | PUB + limiter | OK (SEC-12/13) |
| `GET /auth/me`, `PATCH /me`, `/me/qrcode`, `/me/roles`, `/me/stands`, logout | AUTH | OK: solo dati del chiamante (`req.user`) |
| `GET /badges/me` | AUTH | OK per costruzione: nessun `userId` in query, nessuna lettura altrui |
| `GET /photos/mine` | AUTH | OK: foto dell'utente autenticato |
| `GET/POST/DELETE /favorites` | AUTH | OK a condizione di ownership stretta nel controller (verificare in SEC-21: delete deve essere solo del proprietario) |
| `GET /events/home` | AUTH | OK: eventi preferiti del chiamante, scoping su `req.user` nel controller |
| `GET /events/compare` | AUTH | Da verificare in SEC-21: se confronta eventi arbitrari per dashboard operatore → AUTH+ROLE (event-admin/platform-admin); se è personale → AUTH |
| `GET /reviews/mine`, adesioni `mine`/owner in `stand-adhesions` | OPT + ownership nel controller | OK: pattern corretto già presente |

### 2. Utenti, ruoli, assegna​zioni — target SEC-21

| Route | Guard attuale | Target SEC-21 |
|---|---|---|
| `GET /users`, `GET /users/:userId` | AUTH, zero controlli nel controller (`req.user` mai letto) | **platform-admin** per lista/dettaglio completi. ⚠️ Le pagine cassa (`CashierOrderPage`, `EventCashierPage`) usano `GET /users` per il selettore cliente: serve un endpoint leggero dedicato con campi minimi e guard da cassa (vedi decisione D1) |
| `POST /users`, `resend-invite`, `PATCH`, `DELETE /users/:userId` | AUTH+ROLE platform-admin | OK |
| `GET/POST/PATCH/DELETE /user-roles` | AUTH+ROLE platform-admin | OK |
| `GET /roles` | AUTH | SEC-21: platform-admin (serve alla pagina assegnazione ruoli) |
| `GET/POST/DELETE /user-stations` (+get by id) | AUTH, controller che stampa solo `assignedBy` | SEC-21: platform-admin + event-admin con scope (serve a `StaffPage`); mai utente standard |

### 3. Ordini — target SEC-21 (autorizzazione) e SEC-30 (atomicità)

| Route | Guard attuale | Target |
|---|---|---|
| `GET /:orderId/receipt`, `/:orderId/track`, `/stand/:standId/ordersqueue`, `/stand/:standId/kiosk-recent` | PUB | Fuori SEC-21: restano pubbliche per UX QR; hardening token opaco in SEC-31 |
| `GET /` (`listOrders`) | AUTH, **nessuno scoping**: filtra solo per query (`eventId`/`standId`/`userId`/`customerId` liberi) | Ruoli cassa/stazione con scope stand/evento; eventuale accesso cliente limitato ai propri ordini (`customerId = req.user.id` forzato). Nessun chiamante PWA cliente trovato per la lista (solo pagine cassa/operatore) |
| `GET /:orderId` | AUTH, **nessun controllo** (nemmeno `req.user`) | Cliente proprietario (`customerId` = chiamante) oppure ruoli stand/evento dell'ordine |
| `GET /gift-stats` | AUTH | Ruoli cassa (come `fetchGiftStats` nelle pagine cassa) |
| `GET /my-station` | AUTH | OK se resta derivato dalle postazioni dell'utente (verificare scoping nel controller in SEC-21) |
| `GET /report/stand/:standId` | AUTH, **nessun controllo** | stand-admin/cashier di quello stand, event-admin dell'evento, platform-admin |
| `GET /report/event/:eventId` | AUTH + CHECK-IN (event-admin/event-cashier/platform) | OK (uniformare a `hasRole` con `eventParam` in SEC-21) |
| `POST /` (`createOrder`) | AUTH, solo presenza `req.user` | Cassiere con ruolo stand/evento **oppure** cliente standard dal menu pubblico con `customerId` forzato al chiamante (decisione D2) |
| `PATCH /:orderId/status`, `cancel`, `cancel-items`, `mark-station-ready`, `mark-item-ready` | AUTH | Ruoli stand/evento coerenti con l'ordine (staff di quello stand/evento). L'autenticità dell'operazione resta SEC-30 |
| `POST /:orderId/pay` | AUTH + CHECK-IN parziale (blocco uso crediti altrui) | Come sopra; cliente self solo per ordini propri (decisione D3) |
| `POST /reset-counter` | AUTH | Ruoli stand/evento dello stand |
| `DELETE /event/:eventId`, `POST /event/:eventId/reset` | AUTH + CHECK-IN platform-admin | OK |
| `DELETE /stand/:standId` | AUTH + CHECK-IN (platform/event-admin/stand role) | OK |

### 4. Upload e media — target SEC-21 (upload/delete) e SEC-41 (foto evento)

| Route | Guard attuale | Target |
|---|---|---|
| `POST /upload/image`, `/upload/gallery`, `/upload/document` | AUTH | Almeno un ruolo assegnato qualsiasi (decisione D4: `ImageUploader` è usato da più strumenti admin); `document` (PDF regolamento) event-admin/platform-admin |
| `DELETE /upload/image`, `/upload/gallery`, `/upload/document` | AUTH | platform-admin (image/gallery) ed event-admin/platform-admin (document), con `eventParam` dove applicabile |
| `POST /events/:eventId/photos` (immagini) | OPT (anonimo ammesso) | Per scelta di prodotto (upload pubblico); vincoli rate-limit/evento in SEC-41 |
| `POST /events/:eventId/photos` (video) | AUTH (401 anonimo nel controller/multer) | SEC-41 |
| `DELETE /events/:eventId/photos` (tutti) | AUTH+ROLE photo-admin/platform-admin (evento) | OK |
| `DELETE /events/:eventId/photos/:photoId` | **AUTH soltanto** | photo-admin/event-admin/platform-admin con `eventParam` (allineare alla delete-all) — SEC-41/21 |
| `POST .../photos/send-email`, `/:photoId/send-email` | AUTH+ROLE photo-print/photo-admin/platform | OK |
| `POST .../photos/:photoId/like` | OPT, toggle per `deviceId` | OK (pubblico per design) |

### 5. Scritture catalogo — target SEC-21

| Route | Guard attuale | Target |
|---|---|---|
| `POST/PATCH/DELETE /products` (prodotti globali) | AUTH | platform-admin |
| `POST/PATCH/reorder/DELETE /event-products` | AUTH (`use(auth)` dopo le GET pubbliche) | event-admin (con `eventParam` ricavato dal body `eventId`) / stand-admin dello stand del prodotto / platform-admin |
| `POST/PATCH/DELETE /pois` | AUTH | contest-admin/platform-admin (allineare ai contest-pois, già AUTH+ROLE) |
| `POST/PATCH/reorder/DELETE /stations` | AUTH | stand-admin (`standParam`)/event-admin/platform-admin |
| `GET` products/event-products/pois/stations | PUB | OK: dati di menu/mappa pubblici |

### 6. Contratti e alias — target SEC-21

| Route | Guard attuale | Target |
|---|---|---|
| `GET/POST/GET:id/PATCH/DELETE /usage-contracts` | AUTH (controller stampa solo `createdBy`) | platform-admin + event-admin (pagine admin) — decisione D5 |
| `GET /aliases`, `GET /:aliasId` | AUTH | platform-admin (pagina `AliasManager`) |
| `POST/PATCH/DELETE /aliases` | AUTH | platform-admin (+ event-admin se si valida scope evento in SEC-21) |
| `GET /resolve/...` | PUB | OK: redirect pubblico |

### 7. Aree già protette — nessuna modifica in SEC-21

Exchange (tutto AUTH+ROLE exchange-admin/platform con `eventParam`), analytics e visitors
(event-admin/event-cashier/platform), draws gestione (platform-admin; `active`/`register`
pubblici per design), advertisements gestione (platform/photo-admin), categories scritture
(platform-admin), frames globali log/evento (scritture photo/platform), photo-contests
scritture (photo/event/platform — nota: alcune `hasRole` senza `eventParam`, rif. SEC-23),
social (photo/platform con evento), blog gestione (writer/manager per slug),
email-subscriptions gestione (platform-admin), reviews gestione (event/platform),
adhesion-form generate/patch/delete (event/platform), stand-adhesions approvazioni
(event-admin soltanto, platform escluso per scelta), contests gestione
(contest-admin/platform; list/detail/scan/complete pubblici per design),
promotions gestione (event/platform), sync (TOKEN stand, regime SEC-34),
sect. eventi/stand scritture `hasRole` (scope da completare in SEC-23).

Fuori perimetro SEC-21 ma annotate: `POST promotions/validate|redeem-value` sono AUTH —
target SEC-32 (solo cassa autorizzata + rate-limit). Le route pubbliche receipt/track/
ordersqueue/kiosk restano PUB — target SEC-31 (token opaco).

## Decisioni (D-SEC20) — APPROVATE

- **D1 — `GET /users`**: (a) lista/dettaglio completi solo platform-admin + nuovo endpoint
  leggero per il selettore cliente delle casse (campi minimi: id, nome, email; guard
  cashier/event-cashier/stand-admin/event-admin/platform-admin); (b) lista completa a
  chiunque abbia un qualsiasi ruolo assegnato. **Raccomandato (a)**: il selettore cassa non
  deve poter scaricare l'intera anagrafica.
- **D2 — `POST /orders` dal menu pubblico**: mantenere la creazione per utente standard
  autenticato (PWA cliente) con `customerId` forzato a `req.user.id`, oltre ai cassieri
  con ruolo. **Raccomandato sì**: chiuderla del tutto romperebbe l'ordinazione dal menu.
- **D3 — `POST /orders/:id/pay`**: cassieri con ruolo stand/evento; cliente standard solo
  sugli ordini propri e con i propri crediti. **Raccomandato sì.**
- **D4 — Upload**: POST consentito a chi ha almeno un ruolo assegnato (qualsiasi scope);
  DELETE ristretto per tipo (sopra). Alternativa: `hasRole` esplicito per tipo di upload.
  **Raccomandato il minimo-ruolo**: meno rotture per gli strumenti admin esistenti.
- **D5 — usage-contracts**: platform-admin + event-admin (non stand-admin). roles list e
  user-stations: platform-admin (+ event-admin per user-stations con scope evento).
- **D6 — Regola generale**: confermare «nessun ruolo = solo self-service con ownership
  forzata» come invariante anche per favorites/my-photos/home (già così ovunque tranne
  da verificare su favorites delete e `events/compare`).

## Ordine di esecuzione proposto per SEC-21 (dopo approvazione)

1. Users (D1: guard + endpoint leggero cassa) — sblocca la chiusura senza rompere le casse.
2. Ordini: list/detail/report/gift-stats/mutazioni con scope stand/evento (D2/D3 per
   create/pay); uniformare i CHECK-IN esistenti a `hasRole`.
3. Upload DELETE + photo delete singola; poi POST upload (D4).
4. Scritture catalogo: products, event-products, pois, stations.
5. usage-contracts, user-stations, aliases, `GET /roles`.
Ogni gruppo: test negativi (utente standard → 403; ruolo con scope sbagliato → 403;
ruolo giusto → 200) + suite completa. Adeguamento frontend solo se una pagina si
appoggia a un endpoint ora chiuso a ruoli che l'utente reale non ha ( atteso soprattutto
per D1).
