# StreetFoodEvents — audit di sicurezza backend, autenticazione e autorizzazione

- **Repository analizzato:** copia locale già scaricata in `~/workspace/streetfoodevents-audit/repo`
- **Commit dichiarato:** `14b80e996856c77a177799e830c7633fa5210f47`
- **Metodo:** sola lettura testuale del codice (lettura file, `grep`/`find`). Nessun codice del repository è stato eseguito, installato, compilato o testato; nessun `git` o package manager è stato eseguito nel repository; il sito in produzione non è stato contattato; nessun login o payload è stato tentato.
- **Ambito:** backend Express/Mongoose, con focus su registrazione, login, sessione, middleware di autorizzazione, copertura delle route API, controlli di proprietà/scope (evento/stand/stazione), wallet/ordini/cassa/cucina/admin, validazione input, upload, CORS/CSRF, errori e logging.
- **Convenzioni:** ogni finding indica gravità, evidenza con path relativo e righe, impatto e correzione. "Verificato" = dedotto direttamente dal codice letto; "inferenza" = conseguenza probabile ma dipendente da dati/configurazione di produzione; "non determinabile" = richiede ambiente, dati o test dinamici. Nessun valore di segreto è riportato: eventuali segreti sono citati solo per file/riga/tipo, redatti.

## Sintesi esecutiva

La domanda aperta dalla verifica esterna — *quale ruolo riceve chi si registra da `/register` o `/customers/register`?* — ha una risposta rassicurante a metà: **nessun ruolo**. Le due pagine frontend sono la stessa pagina e chiamano lo stesso endpoint `POST /api/auth/register`, che crea un utente attivo senza alcuna assegnazione di ruolo (unica eccezione: il primissimo utente del database diventa `platform-admin`). Non è possibile auto-assegnarsi ruoli con campi extra: il controller legge solo quattro campi espliciti.

Il problema è a valle: **"autenticato" viene trattato in molte route come se significasse "operatore fidato"**. Poiché la registrazione è aperta, senza verifica email, CAPTCHA o rate-limit, chiunque può ottenere in pochi secondi un account valido e con esso creare ordini omaggio o pagati senza incasso, addebitare il wallet di altri clienti, annullare ordini altrui con rimborso, elencare tutti gli utenti (email/telefono) e tutti gli ordini, modificare prezzi e menu, cancellare media Cloudinary arbitrari e usare numerosi altri endpoint di scrittura protetti dalla sola autenticazione. A questo si aggiungono un CORS che riflette qualsiasi origine con credenziali (CSRF con lettura delle risposte, dato `SameSite=None` in produzione), controlli di scope evento/stand assenti o aggirabili in diverse route amministrative, una sincronizzazione stand che non vincola i dati inviati allo stand autenticato, deploy hook Render con chiave in chiaro nel workflow GitHub e credenziali seed note (con platform-admin) senza guardie anti-produzione — da verificare subito se presenti nel DB di produzione.

Le basi crittografiche sono invece buone: password con Argon2, token di sessione casuali da 32 byte salvati solo come hash SHA-256, cookie `HttpOnly` e `Secure` in produzione, token di attivazione casuali hashati con scadenza.

## 1. Registrazione, login, sessione

### 1.1 Nessun ruolo di default; niente mass assignment in registrazione — verificato (positivo, con una riserva)

- `frontend/src/router.tsx:105` e `frontend/src/customer-router.tsx:62` montano la stessa `RegisterPage`; `frontend/src/features/auth/auth-context.tsx:76-77` chiama `POST /auth/register`. Non esiste una registrazione "operatore" distinta lato backend: clienti e operatori condividono account e login, la differenza è solo nei ruoli assegnati successivamente.
- `backend/src/controllers/auth.controller.ts:68-72` estrae solo `firstName`, `lastName`, `email`, `password` (con controllo di tipo stringa); `auth.controller.ts:96-103` crea l'utente con campi espliciti. Campi extra nel body (es. `role`, `isAdmin`, `isActive`) vengono ignorati: **niente mass assignment, niente auto-assegnazione di ruoli**.
- Unica assegnazione automatica: `auth.controller.ts:105-116` — se dopo la creazione il conteggio utenti è 1, il primo utente riceve `platform-admin`. È un bootstrap ragionevole, ma ha due riserve: (a) su un database nuovo/ripristinato, il primo estraneo che si registra diventa admin di piattaforma — il bootstrap andrebbe disattivato dopo il primo avvio o protetto da un segreto di setup; (b) la sequenza crea-utente → conta → assegna non è atomica: due registrazioni concorrenti su DB vuoto possono entrambe vedere conteggio ≠ 1 (nessun admin) oppure, a seconda del timing, una sola vince. Impatto pratico basso in produzione già avviata, ma da chiudere.
- L'assegnazione ruoli vera e propria (`POST /api/user-roles`) è protetta da `hasRole('platform-admin')` per tutto il router (`backend/src/routes/user-roles.routes.ts:15-16`), e `createUserRole` richiede `eventId` per ruoli scope `event` e `standId` per ruoli scope `stand` (`backend/src/controllers/user-roles.controller.ts:84-89`). Bene.

### 1.2 [MEDIA] Registrazione aperta senza verifica email, CAPTCHA o rate-limit; account attivo subito con sessione

- Evidenza: `auth.controller.ts:96-103` crea l'utente con `isActive: true`; `auth.controller.ts:118-134` emette immediatamente una sessione. Nessuna verifica dell'indirizzo email (si può registrare l'email di un'altra persona, bloccandole poi la registrazione con 409), nessun CAPTCHA, nessun rate-limit: nel backend non c'è alcun uso di `express-rate-limit` (presente tra le dipendenze, `backend/package.json:40`, ma mai importato in `backend/src`) né di CAPTCHA/Turnstile/reCAPTCHA; le route auth sono nude (`backend/src/routes/auth.routes.ts:9-11`).
- Impatto: creazione massiva di account (spam, abuso degli endpoint "solo autenticati" di cui alla sezione 2, enumerazione), occupazione di email altrui, credential stuffing senza freni sul login (vedi 1.4).
- Correzione: verifica email prima dell'attivazione (il meccanismo di attivazione esiste già per gli inviti admin, vedi 1.6: riusarlo), rate-limit per IP e per account su `/register`, `/login`, `/activate`, CAPTCHA o proof-of-work leggero sulla registrazione pubblica, e soprattutto ridurre ciò che un account senza ruoli può fare (sezione 2).

### 1.3 [BASSA] Policy password debole; nessuna validazione formato email in registrazione

- Evidenza: unico requisito `password.length < 8` (`auth.controller.ts:80-84`, ripetuto in cambio password `auth.controller.ts:302-304` e attivazione `auth.controller.ts:436-438`). Nessun controllo di complessità, nessuna lista di password compromesse, nessuna lunghezza massima (password enormi fanno lavorare Argon2: con body JSON limitato a 1 MB, `backend/src/app.ts:82`, è un vettore di CPU denial-of-service minore ma reale in assenza di rate-limit). L'email in registrazione non è validata nel formato (`auth.controller.ts:71`), a differenza della creazione utente da admin che usa una regex (`backend/src/controllers/users.controller.ts:84`); lo schema Mongoose non impone formato né lunghezze su email/telefono (`backend/src/models/user.model.ts:32-52`).
- Correzione: minimo 12 caratteri o controllo contro liste di password note, lunghezza massima (es. 128), validazione email condivisa (zod è già una dipendenza ma è usato solo per l'env, `backend/src/config/env.ts`).

### 1.4 [MEDIA] Login senza rate-limit/lockout; enumerazione utenti e timing

- Evidenza: `auth.controller.ts:137-194`. Se l'utente non esiste, risposta 401 immediata senza verifica Argon2 (`auth.controller.ts:149-153`): differenza di timing misurabile rispetto a password errata (che paga il costo Argon2, `auth.controller.ts:166`). Inoltre gli account non attivati/disattivati ricevono 403 con messaggi distinti (`auth.controller.ts:155-164`), e la registrazione conferma l'esistenza dell'email con 409 (`auth.controller.ts:86-92`): enumerazione utenti banale. Nessun contatore di tentativi, lockout progressivo o CAPTCHA dopo N fallimenti.
- Impatto: credential stuffing e brute force online senza ostacoli (mitigati solo dal costo Argon2 per tentativo), raccolta di email registrate per phishing mirato.
- Correzione: rate-limit per IP+account, ritardo progressivo, verifica Argon2 "dummy" quando l'utente non esiste, messaggi uniformi (la distinzione 403 può restare solo dopo password corretta), alerting sui picchi di 401.

### 1.5 Sessione: basi buone, ma SameSite=None in produzione e nessuna revoca globale

- Positivo (verificato): token `randomBytes(32)` base64url (`backend/src/utils/session.ts:7-9`), in DB solo hash SHA-256 (`session.ts:11-13`, `backend/src/models/session.model.ts:11-16`), cookie `HttpOnly`, `Secure` in produzione, scadenza assoluta da `AUTH_SESSION_TTL_HOURS` (default 12 ore, `backend/src/config/env.ts:20-24`), indice TTL Mongo sulle sessioni scadute (`session.model.ts:51`), logout che revoca la sessione lato server (`auth.controller.ts:196-216`), middleware che ricontrolla revoca, scadenza e `isActive` a ogni richiesta (`backend/src/middlewares/auth.middleware.ts:14-31`).
- [MEDIA] `sameSite: isProduction ? 'none' : 'lax'` (`session.ts:23` e `:33`): in produzione il cookie viaggia su richieste cross-site. Combinato col CORS permissivo (sezione 3) è la condizione che rende possibile il CSRF "completo" con lettura delle risposte. Se frontend e API sono sullo stesso sito (o sottodomini dello stesso dominio registrabile), `Lax` o `Strict` sono possibili; `None` serve solo se l'API è davvero cross-site rispetto alla pagina. Da verificare rispetto alla topologia reale di produzione (non determinabile dal solo codice: gli origin ammessi in `app.ts:55-62` suggeriscono frontend e API su host `onrender.com` diversi, quindi cross-site a tutti gli effetti — in quel caso la difesa deve venire da CORS corretto + token anti-CSRF o header custom obbligatorio).
- [BASSA] Nessuna scadenza per inattività: `lastActivityAt` viene aggiornato a ogni richiesta (`auth.middleware.ts:33-34`, con una scrittura DB per richiesta) ma mai usato per far scadere la sessione; vale solo la scadenza assoluta. Sessioni concorrenti illimitate: ogni login crea una nuova sessione senza revocare le precedenti (`auth.controller.ts:174-184`). Il cambio password (`auth.controller.ts:289-308`) e il reset da admin (`users.controller.ts:229-234`) **non revocano le altre sessioni**: chi ha rubato una sessione la conserva fino a scadenza (max 12 ore di default) anche dopo il cambio password. La disattivazione utente invece è efficace subito grazie al controllo `isActive` nel middleware.
- [BASSA] `updateMe` non valida i tipi: assegna `req.body.firstName/lastName/phone/avatar` senza controlli (`auth.controller.ts:275-278`); un `currentPassword` non stringa può far sollevare un'eccezione ad Argon2 (500). L'avatar è trattato alla sezione 5.
- Correzione: `SameSite=Lax` se la topologia lo consente, altrimenti token anti-CSRF; revoca di tutte le altre sessioni al cambio password; tetto alle sessioni concorrenti; timeout di inattività per i ruoli privilegiati; validazione tipi con schema.

### 1.6 Attivazione account da invito: buona, ma niente reset password self-service

- Positivo: token di attivazione `randomBytes(32)`, salvato hashato, scadenza 7 giorni (`backend/src/utils/activation-token.ts:7-14`); attivazione monouso che azzera il token (`auth.controller.ts:440-460`); creazione/invio invito solo `platform-admin` (`backend/src/routes/users.routes.ts:21-22`).
- [BASSA] Se l'invio email fallisce, l'URL di attivazione completo viene restituito nella risposta API all'admin (`users.controller.ts:123-127` e `:162-166`): comodo per il supporto, ma il token finisce potenzialmente in log di rete/browser dell'admin; accettabile se consapevole, meglio un canale dedicato. Il token viaggia nel path (`/attiva/<token>`, `users.controller.ts:113`): finisce in log di accesso (morgan `combined` in produzione, `app.ts:80`, registra l'URL completo delle richieste API — il path di attivazione è una pagina frontend, ma eventuali chiamate API con token in query string verrebbero loggate; vedi sezione 6).
- [INFORMATIVA] Non esiste un flusso "password dimenticata": nessuna route forgot/reset in backend o frontend (ricerca testuale negativa). Chi perde la password dipende dall'admin che la reimposta (`users.controller.ts:229-234`), con password comunicata fuori banda: processo fragile. Aggiungere reset self-service con token monouso a breve scadenza, come l'attivazione.
- [INFORMATIVA] Nessuna MFA per nessun ruolo, inclusi `platform-admin` ed `exchange-admin` che muovono saldi. Da valutare almeno per i ruoli piattaforma.

### 1.7 [BASSA] Confusione scope/slug nei flag "admin"

- Evidenza: `getUserAdminInfo` tratta **qualsiasi** ruolo scope `platform` come `isPlatformAdmin` e qualsiasi ruolo scope `event` come `isEventAdmin` (`auth.controller.ts:23-44`), senza guardare lo slug. I ruoli seed includono `blog-admin` e `writer` con scope `platform` (`backend/src/scripts/roles-populate.ts:136-150`) e ruoli evento non amministrativi (`event-cashier`, `photo-admin`, `contest-admin`, `exchange-admin`, `photo-print`). Stesso pattern in `getMyRoles` (`auth.controller.ts:343-344`), `getMyStands` (`auth.controller.ts:356-398`: un `writer` ottiene elenco di **tutti** gli stand e le stazioni) e `getEventAccess` (`backend/src/services/event-access.service.ts:23-27`: un ruolo platform qualsiasi "vede" tutti gli eventi anche non pubblici nella lista di gestione, `backend/src/controllers/events.controller.ts:185-201`).
- Impatto: i guard veri (`hasRole`) usano lo slug, quindi non è un bypass diretto delle route protette da ruolo; ma espone dati di gestione (eventi nascosti, stand, stazioni) a ruoli editoriali e rende i flag `isAdmin/isPlatformAdmin` inaffidabili per qualsiasi controllo futuro lato frontend o backend che vi si appoggi.
- Correzione: confrontare sempre slug espliciti (`platform-admin`, `event-admin`), mai il solo scope.

## 2. Il problema strutturale: "autenticato" ≠ "autorizzato"

La registrazione aperta (1.2) rende ogni controllo basato sulla sola autenticazione equivalente a "pubblico, con un passaggio in più". Diverse route si fermano ad `authMiddleware` senza `hasRole` e senza controlli di proprietà nel controller. Esempi verificati direttamente (l'elenco completo, controller per controller, è nelle sezioni 4 e 5):

- `GET /api/users` e `GET /api/users/:userId`: solo autenticati (`backend/src/routes/users.routes.ts:17-20`); `listUsers` restituisce **tutti** gli utenti con nome, email, telefono, avatar, stato e ultimo login, senza paginazione (`users.controller.ts:42-51`, risposta a `:27-39`). [ALTA — privacy: un estraneo registrato scarica l'anagrafica completa, inclusi operatori e admin, utile anche per credential stuffing mirato.]
- `GET /api/orders` e `GET /api/orders/:orderId`: solo autenticati (`backend/src/routes/orders.routes.ts:37,44,50`); `listOrders` non filtra per utente/ruolo e restituisce tutti gli ordini con nome cliente, note, importi, stato pagamento e codici promozionali (`backend/src/controllers/orders.controller.ts:122-168`, forma della risposta `:77-120`); `getOrderById` non verifica proprietà né ruolo (`orders.controller.ts:304-320`). [ALTA — riservatezza commerciale e dati clienti.]
- Scritture solo-autenticate su cataloghi e configurazioni (prodotti, POI, stazioni, event-products, usage-contracts, alias, user-stations…): dettaglio in sezione 5.

Correzione di fondo: introdurre un ruolo base esplicito (o il concetto "account senza ruoli = solo funzioni cliente: profilo, preferiti, recensioni, wallet proprio") e applicare `hasRole`/controlli di proprietà a ogni endpoint operativo; aggiungere test di autorizzazione negativi (utente senza ruoli, ruolo di altro evento/stand) per ciascuna route.

## 3. CORS e CSRF

### 3.1 [ALTA] CORS riflette qualsiasi origine, con credenziali

- Evidenza: `backend/src/app.ts:55-77`. L'allowlist esiste, ma il ramo `else` risponde `callback(null, origin)`: **qualsiasi** `Origin` viene riflessa in `Access-Control-Allow-Origin`, con `credentials: true` e metodi/headers permissivi (`Content-Type`, `Cookie`, `Authorization`, `x-access-token`).
- Impatto (verificato dal codice; sfruttabilità in produzione dipende da `SameSite=None`, che è il default di produzione nel codice, `session.ts:23`): un sito malevolo visitato da un utente loggato (anche admin) può eseguire fetch cross-origin **con cookie di sessione**, superare il preflight per richieste JSON e **leggere le risposte**. È insieme CSRF e furto dati cross-origin: l'attaccante può chiamare le API come la vittima (inclusi endpoint admin/wallet se la vittima ha quei ruoli) e leggere l'output. L'allowlist è di fatto decorativa.
- Correzione: nel ramo `else` rifiutare (`callback(new Error(...))` o `callback(null, false)`), mantenere l'allowlist esplicita (inclusi eventuali domini custom), valutare `Vary: Origin`. Aggiungere difesa in profondità anti-CSRF: controllo `Origin`/`Referer` sulle mutazioni autenticate o token anti-CSRF, soprattutto finché il cookie resta `SameSite=None`.

### 3.2 Header di sicurezza

- Positivo: `helmet()` con default (`app.ts:78`), `x-powered-by` disabilitato (`app.ts:52`). Nota: la CSP di default di Helmet si applica alle risposte API; la protezione reale delle pagine dipende da come il frontend viene servito (fuori ambito qui). HSTS dipende da `NODE_ENV=production` e dal proxy Render: non determinabile dal solo codice.
- [BASSA] Nessun `trust proxy` impostato (ricerca negativa in `backend/src`): dietro il proxy di Render, `req.ip` registrato nelle sessioni (`auth.controller.ts:127,183`) sarà l'IP del proxy, rendendo inutili eventuali futuri rate-limit per IP e riducendo il valore forense dei log di sessione. Impostare `app.set('trust proxy', 1)` se dietro un solo hop fidato.

## 4. Middleware di ruolo e scope evento/stand

### 4.1 Come funziona (e cosa fa bene)

`hasRole` (`backend/src/middlewares/role.middleware.ts:13-99`) richiede utente autenticato, valida il formato ObjectId dei parametri di scope (`:42-48`), aggiunge implicitamente `event-admin` quando la route dichiara `eventParam` (`:57-59`) e costruisce clausole di scope in `$and` per non far sovrascrivere i due `$or` (`:68-82`, commento esplicativo incluso). Richiede ruolo attivo e assegnazione attiva (`:78-89`).

### 4.2 [MEDIA] Scope `null`/assente = wildcard per qualsiasi evento/stand

- Evidenza: `role.middleware.ts:70-76` — la clausola evento è soddisfatta da `eventId` uguale **oppure assente oppure `null`**; idem per `standId`. È il meccanismo che fa funzionare `platform-admin` (assegnato con entrambi null) sulle route con scope, ma vale per **qualsiasi** ruolo: un'assegnazione `event-cashier`/`exchange-admin`/`photo-admin` con `eventId: null` (creata da script, migrazione o dato legacy; `createUserRole` oggi lo impedisce per i ruoli scope event/stand, `user-roles.controller.ts:84-89`) autorizzerebbe su **tutti** gli eventi. Simmetricamente, un ruolo evento (che ha `standId: null`) soddisfa sempre la clausola stand: sulle route con solo `standParam` che ammettono `event-admin` (es. modifica/cancellazione stand, `backend/src/routes/stands.routes.ts:26-27`), **l'event-admin di un evento può modificare o cancellare stand di qualsiasi altro evento**, perché lo scope evento non viene mai confrontato.
- Impatto: isolamento tra eventi/stand (tenant) non garantito; dipende da come le assegnazioni sono state create in produzione (non determinabile dal codice).
- Correzione: wildcard solo per slug `platform-admin` esplicito; per gli altri ruoli richiedere uguaglianza stretta di scope; sulle route stand, derivare l'evento dello stand e verificare il ruolo su quell'evento.

### 4.3 [ALTA] Route amministrative senza scope: un event-admin agisce su tutti gli eventi

- Evidenza: `POST /api/events`, `POST /api/events/:eventId/duplicate`, `PATCH /api/events/:eventId`, `DELETE /api/events/:eventId` richiedono `hasRole(['platform-admin','event-admin'])` **senza** `eventParam` (`backend/src/routes/events.routes.ts:36-39`), e i controller non aggiungono controlli di scope (`updateEvent` opera direttamente sull'evento richiesto, `events.controller.ts:371-386` e salvataggio `:568`; `deleteEvent` cancella per id, `events.controller.ts:683-698`). Quindi l'event-admin di un singolo evento può modificare (incluse tariffe, denominazioni, visibilità) o **cancellare qualsiasi altro evento**, e crearne di nuovi.
- Stesso pattern da verificare route per route (dettaglio in sezione 5): stand create/reorder/sync-password senza scope (`stands.routes.ts:23-25`), photo-contests create/update/close/reset senza `eventParam` (`backend/src/routes/photo-contests.routes.ts:24-28`, dove anche un `photo-admin` di un evento agisce sugli altri).
- Correzione: `hasRole(..., { eventParam: 'eventId' })` dove l'evento è nel path; per create/duplicate decidere esplicitamente chi può creare eventi (solo platform-admin, o event-admin con assegnazione automatica al nuovo evento); test negativi cross-evento.

### 4.4 [BASSA] `startsAt`/`endsAt` delle assegnazioni mai controllati; `findOne` con populate-match

- Le assegnazioni hanno finestra temporale (`backend/src/models/user-role.model.ts:39-47`) ma nessun controllo la applica: `hasRole` filtra solo `isActive` (`role.middleware.ts:78-82`), e lo stesso fanno `getUserAdminInfo`/`getEventAccess`. Un ruolo scaduto o futuro resta efficace finché qualcuno non lo disattiva a mano. [MEDIA se le finestre sono usate per operatori stagionali.]
- `hasRole` fa `findOne` sulle assegnazioni e poi `populate` con `match` sullo slug (`role.middleware.ts:78-95`): se l'utente ha più assegnazioni compatibili con lo scope, Mongo può restituire per prima una il cui ruolo non è tra quelli ammessi, causando 403 anche a chi ha il ruolo giusto (falso negativo, disponibilità — non un bypass). Correzione: risolvere prima gli id dei ruoli ammessi e filtrare `roleId: { $in: ... }` nella query.

## 5. Sincronizzazione stand (sync) e recensioni pubbliche

### 5.1 [ALTA] Sync push non vincolato allo stand autenticato (cross-tenant, mass assignment)

- Autenticazione sync a due fattori condivisi: token globale `SYNC_API_TOKEN` confrontato con `!==` non a tempo costante (`backend/src/controllers/sync.controller.ts:28-36`; se il token manca, 503: bene) più password per-stand verificata con Argon2 (`sync.controller.ts:49-58`). Nessun rate-limit sui tentativi di password stand.
- Il push (`POST /api/sync/push`, `sync.controller.ts:155-287`) autentica **uno** stand (`body.standId` + sua password, `:164-173`) ma poi accetta ordini, transazioni, contatori e saldi **senza verificare che appartengano a quello stand o ai suoi eventi**:
  - ordini: creati o sovrascritti per `_id` con l'intero documento in ingresso (`:225-232`); `sanitizeDoc` rimuove solo `createdAt` e `__v` (`:338-345`) — mass assignment completo dei campi dell'ordine (importi, stato pagamento, cliente, stand/evento di destinazione);
  - transazioni wallet: stessa sovrascrittura per `_id` (`:243-247`);
  - saldi: `balance` impostato a valore arbitrario per qualsiasi `EventUser` per `_id` (`:274-278`), o creazione di nuovi record saldo da documento intero (`:275`);
  - contatori: `seq` di qualsiasi stand (`:254-263`).
- Impatto: chi possiede (o compromette) le credenziali sync di **un** stand — token globale condiviso da tutte le installazioni locali + password di quello stand — può alterare ordini, transazioni e saldi wallet di **tutti** gli eventi/stand. Il token globale è un segreto unico ad alto valore: la sua compromissione da una qualsiasi postazione locale espone l'intera superficie sync (resta la password per-stand come secondo fattore, ma senza rate-limit è attaccabile online se debole; la password sync richiede 8-128 caratteri, `backend/src/controllers/stands.controller.ts:311-324`, ma la route che la imposta ammette qualsiasi `event-admin` senza scope stand/evento, `stands.routes.ts:24`: un event-admin può reimpostare la password sync di uno stand altrui).
- Anche lo snapshot (`GET /api/sync/events/:eventId/stands/:standId`, `:112-153`) restituisce **tutti** gli `EventUser` dell'evento con i saldi (`:134`, `:150`): necessario al funzionamento offline, ma significa che ogni postazione stand detiene i saldi di tutti i clienti dell'evento.
- Correzione: vincolare ogni record in ingresso a `standId`/eventi dello stand autenticato (rifiutare `_id` esistenti di altri stand/eventi), whitelist dei campi accettati invece di `sanitizeDoc`, token per-postazione revocabile invece di token globale, confronto a tempo costante, rate-limit e policy di lunghezza sulla password sync, audit log dei push.

### 5.2 [MEDIA] Recensioni pubbliche: visibili subito, duplicati aggirabili, nessuno spam control

- Evidenza: `POST /api/events/:eventId/reviews` è pubblico con auth opzionale (`backend/src/routes/reviews.routes.ts:24`); la recensione nasce `status: 'visible'` (`backend/src/models/review.model.ts:60-65`), senza moderazione preventiva, CAPTCHA o rate-limit. Il limite "una recensione per stand/evento" per gli ospiti si basa sul `guestTokenHash` (`review.model.ts:80-83`), ma se il client **omette** il token il server ne genera uno nuovo a ogni richiesta (`backend/src/controllers/reviews.controller.ts:306-314`): duplicati illimitati con nomi/email arbitrari (impersonificazione inclusa). Lo stand recensito non viene verificato come appartenente all'evento (`reviews.controller.ts:243-251`: esiste, ma può essere di un altro evento).
- Positivo: rating validato 1-5, lunghezze limitate, commento sanitizzato con whitelist HTML (`reviews.controller.ts:253-280`, `backend/src/utils/html-sanitizer.ts:3-29` — consente però tag `a`/`img` con `href`/`src` http/https: link e immagini esterne nelle recensioni pubbliche, vettore di spam/SEO e tracking; per le recensioni valutare testo puro). Moderazione e cancellazione sono correttamente limitate a event-admin/platform-admin dell'evento e filtrate per `eventId` (`reviews.routes.ts:27-33`, `reviews.controller.ts:420-449`).
- Correzione: stato iniziale `hidden`/coda di moderazione o almeno rate-limit per IP + CAPTCHA, legame stand↔evento, testo puro o sanitizzazione più stretta per i contenuti ospite.

## 6. Ordini, wallet/exchange, promozioni

Il router ordini ha solo `authMiddleware` (`backend/src/routes/orders.routes.ts:37`) e nessun `hasRole`: con la registrazione aperta, ogni operazione sotto è alla portata di un estraneo con account auto-creato. È l'area più grave dell'audit.

### 6.1 [CRITICA] Creazione ordini senza ruolo: omaggi, pagato senza incasso, addebito wallet altrui

- Evidenza: `createOrder` (`backend/src/controllers/orders.controller.ts:560-872`) non verifica ruoli su evento/stand. `isGift: true` dal body produce ordine confermato e pagato a totale 0 (`orders.controller.ts:567,788,818-824`). `paymentOnCreate` truthy marca l'ordine pagato senza prova di incasso contanti/POS (`:788,824`). `customerId` arbitrario dal body (`:566,657`) con `creditAmount > 0` addebita il wallet di un altro cliente (`:746-785`) senza verificare che il chiamante sia cassiere o il cliente stesso. Se il wallet del cliente non esiste ma il chiamante ha un qualsiasi ruolo, l'ordine nasce pagato con crediti "spesi" e nessuna transazione (`:754-773`).
- Impatto: cibo gratuito, svuotamento saldi altrui, report di cassa falsati.
- Correzione: ruolo con scope evento/stand per la creazione operativa; eventuale flusso cliente separato e vincolato (niente `isGift`/`paymentOnCreate`, `customerId` forzato al chiamante); addebito wallet solo con ruolo cassa o consenso dimostrabile del cliente (QR/token); mai `paid` senza transazione o incasso registrato.

### 6.2 [CRITICA] Mutazioni su ordini altrui senza ruolo o proprietà

- `payOrder` (`orders.controller.ts:1017-1162`): chiunque marca pagato qualsiasi ordine, a costo zero o forzando l'addebito del wallet del cliente dell'ordine (`:1107-1138`); non controlla `order.status`, quindi anche un ordine annullato non pagato è pagabile. Solo `useEventCredits` richiede un ruolo, e basta qualsiasi ruolo sullo stand (`:1085`).
- `updateOrderStatus` (`:874-944`): chiunque avanza o annulla ordini altrui; il passaggio a `completed` marca pagato un ordine non pagato (`:928-935`).
- `cancelOrder` (`:946-1015`): chiunque annulla ordini pagati altrui innescando rimborso crediti (`:986-1000`) — loop di frode consuma/annulla/riordina.
- `cancelOrderItems` (`:1269-1371`), `markStationReady` (`:1164-1214`), `markItemReady` (`:1216-1267`): nessuna verifica stazione/stand. `resetOrderCounter` (`:1531-1545`): chiunque azzera il contatore di qualsiasi stand. `getOrderReceiptQrCode` (`:392-418`): QR ricevuta di qualsiasi ordine.
- Correzione: guard per operazione con scope evento/stand/stazione (stazione da `UserStation` per i "ready"), proprietà cliente solo per lettura/track del proprio ordine, transizioni di stato condizionali e atomiche (6.5).

### 6.3 [CRITICA] Lettura integrale ordini e report stand per qualsiasi autenticato

- `listOrders` (`orders.controller.ts:122-168`): nessun filtro di scope, query libere, **nessun limite**: dump completo di tutti gli ordini con cliente, note, importi, codici promozionali, id transazioni (serializer `:77-120`). `getOrderById` (`:304-320`): IDOR puro. `getStandReport` (`:1867-2091`): nessun controllo ruolo (a differenza di `getEventReport`, `:1547-1585`, corretto) — fatturato e 200 ordini completi di qualsiasi stand. `getGiftStats` (`:221-264`): statistiche omaggi di qualsiasi evento/stand.
- Correzione: scope obbligatorio derivato dai ruoli, paginazione con tetto, serializer ridotto.

### 6.4 [ALTA] Endpoint pubblici ordini: gli id non sono segreti, la ricevuta espone il codice coupon

- `getStandDisplayOrders` (`orders.controller.ts:170-219`) e `getStandKioskRecent` (`:459-547`) sono pubblici (`orders.routes.ts:32-35`) e restituiscono gli `id` degli ordini in coda/ultimo ordine; con quegli id, `getOrderReceipt` pubblico (`:331-390`) espone totale, crediti, sconto e **`promotionCode`** — codice bearer riutilizzabile. Il kiosk accetta inoltre `?url=` arbitrario come origine di QR/trackUrl (`:499-504`): QR verso dominio dell'attaccante se il display lo renderizza.
- Correzione: token opaco firmato per ricevuta/track, niente codice coupon/importi nella ricevuta pubblica, niente id interni in queue/kiosk, ignorare `?url=`.

### 6.5 [ALTA] Race condition su annullo/pagamento: doppio rimborso, doppio addebito

- `cancelOrder`, `payOrder`, `cancelOrderItems`, `updateOrderStatus` leggono e verificano stato/pagamento fuori dalla transazione e salvano senza update condizionale né optimistic concurrency (assente in `backend/src`). Due richieste concorrenti possono entrambe superare il controllo e generare due rimborsi (coniazione crediti) o due addebiti. L'esito esatto dipende dai write-conflict Mongo (inferenza), ma il check-then-act non atomico è verificato.
- Correzione: claim atomico `findOneAndUpdate` con predicato su `status`/`paymentStatus` dentro la transazione, verifica del numero di documenti modificati.

### 6.6 [ALTA] Promozioni: IDOR cross-evento e riscatto senza scope stand

- `getPromotion`, `getPromotionQrCode`, `getPromotionUsage` caricano per id senza verificare `promotion.eventId === eventId` (`backend/src/controllers/promotions.controller.ts:172-185,436-466`; il controllo esiste in update/delete, `:388,421`): un event-admin legge codice, QR, valore e utilizzi dei coupon di un altro evento. I codici sono bearer.
- `validate` e `redeem-value` sono solo autenticati (`backend/src/routes/promotions.routes.ts:22-23`): `validatePromotion` (`promotions.controller.ts:468-522`) è un oracolo per interrogare codici a piacere su qualsiasi evento, senza rate-limit, anche con `customerId` altrui; i codici non hanno lunghezza minima (solo `maxlength: 40` nel modello), quindi brute-force realistico. `redeemValue` (`:563-680`) chiama la validazione senza `standId` (`:633-637`) e il servizio salta il controllo stand se il contesto non lo passa (`backend/src/services/promotions.service.ts:124-126`): buoni vincolati a uno stand riscattabili da operatori di altri stand, anche sul proprio wallet. `perUserLimit` (`promotions.service.ts:183-200`) si applica solo se esiste un wallet per l'utente: aggirabile ruotando `customerId` senza wallet o riscattando su wallet ospite.
- Correzione: lookup `{_id, eventId}`, validate solo a ruoli cassa con rate-limit, codici ad alta entropia, passare sempre `standId`, contare i limiti per `eventUserId` (ospiti inclusi) con vincolo atomico.

### 6.7 [ALTA] `deleteStandOrders` cancella ordini di tutti gli eventi senza rimborsi

- `orders.controller.ts:1479-1529`: basta qualsiasi ruolo sullo stand o event-admin di uno dei suoi eventi; `deleteMany({standId})` senza filtro evento cancella anche ordini di altri eventi, azzera il contatore, senza transazione né rimborso crediti/ripristino coupon. (Contrastano `deleteEventOrders`/`resetEventOrders`, `:1373-1477`: solo platform-admin, reset in transazione.)
- Correzione: scope evento obbligatorio, ruolo admin specifico, soft-delete e rimborsi in transazione.

### 6.8 [MEDIA] Exchange: privilegiati per design, ma senza limiti né separazione dei compiti

- Le route exchange sono tutte protette da `hasRole(['exchange-admin','platform-admin'], {eventParam})` e i lookup sono filtrati per evento: nessun IDOR cross-evento trovato in questo controller. Restano rischi insider: in `topUp`/`refund` il controllo sul contenuto della cassa si applica solo se il client manda `cashRegisterId` (`backend/src/controllers/exchange.controller.ts:908-921,1030-1042`): omettendolo si emettono crediti oltre i token disponibili e si rimborsa oltre il contante. Nessuna verifica di proprietà della cassa (`openedByUserId`): qualsiasi exchange-admin usa/chiude/forza casse altrui; `resetAllCashRegisters` (`:1807-1838`) cancella transazioni/movimenti/usage e azzera i wallet senza conferma server-side né audit residuo, e non è atomico (`Promise.all` di delete/update, non azzera `Promotion.usedCount`). `adjustBalance` (`:425-475`) conia/addebita senza tetto; `createSettlement` (`:1410-1570`) registra payout senza verifica rispetto al guadagnato e accetta override client delle commissioni, anche a zero (`:1518-1540`). Race su contenuto cassa, tagli dei settlement e consegne cash-request (doppia consegna concorrente = doppi movimenti; stessa persona può creare/prendere/consegnare/confermare).
- Correzione: cassa aperta obbligatoria per top-up/refund, proprietà o ruolo master per le casse altrui, tetti e doppia conferma per adjustment/settlement/reset, transazioni con claim condizionale, indici unici per le deduplicazioni.

### 6.9 [MEDIA] Validazione numerica e integrità contabile

- Quantità ordini frazionarie e senza tetto (`orders.controller.ts:614-616`), nessun controllo `EventProduct.available` né fine evento in `createOrder` (solo evento iniziato). `customerId`/filtri query non validati per tipo: valori oggetto-operatore possono entrare nelle query Mongoose (in `listOrders` i filtri sono grezzi, `:129-151`; esito completo non determinabile senza esecuzione). `creditAmount` non numerico in `payOrder` produce `NaN` non intercettato (`:1052-1055`).
- Parsing permissivo ricorrente in exchange/promozioni (`parseFloat`/`Number` con solo controllo NaN/segno): `"Infinity"`, `"10abc"`, booleani accettati, nessun tetto; conteggi tagli e limiti promozioni frazionari; `expiresAt` invalida non validata.
- `cancelOrderItems` ricalcola il totale ignorando sconto coupon e flag gift (`:1334`): il totale può salire rispetto al pagato. `updatePromotion` permette di cambiare codice/tipo/valore anche dopo utilizzi (`promotions.controller.ts:382-413`). Il modello transazioni impone `amount min: 1` mentre i controller ammettono frazioni: errori incoerenti.
- Positivo: prezzi e nomi prodotto da DB con match evento/stand/stazione, sconto coupon calcolato server-side e cappato, consumo coupon atomico sul limite globale, saldo wallet mai negativo con scrittura in transazione (`backend/src/services/event-user-transactions.service.ts`), contatore ordini atomico.

## 7. Upload e media

### 7.1 [ALTA] Cancellazione media arbitraria e upload senza ruolo né quota

- Tutto il router upload richiede solo autenticazione (`backend/src/routes/upload.routes.ts:35`). `DELETE /api/upload/image|gallery|document` cancella da Cloudinary qualsiasi `publicId` fornito nel body (`backend/src/controllers/upload.controller.ts:35-81`, servizio `backend/src/services/cloudinary-upload.service.ts:89-107`), senza verificare proprietà, cartella o ruolo. I `publicId` sono esposti nelle risposte API e negli URL pubblici delle immagini: un estraneo registrato può cancellare in blocco le immagini di eventi, stand, prodotti e blog. Stesso problema, in piccolo, nell'avatar: `updateMe` assegna il nuovo avatar e poi cancella da Cloudinary il `publicId` che trova in `user.avatar` — che a quel punto è già il valore appena fornito dal client (`auth.controller.ts:278-286`): impostando `avatar: {publicId: <vittima>}` si fa cancellare un'immagine arbitraria.
- Upload immagine/galleria/documento aperti a qualsiasi autenticato, in qualsiasi cartella tra quelle mappate (`upload.routes.ts:16-31,37-85`), senza quota né rate-limit: abuso di storage/costi e contenuti non moderati ospitati sul dominio Cloudinary del progetto.
- Correzione: cancellazione solo per ruoli operativi e solo per `publicId` appartenenti a risorse che il chiamante può gestire (verifica su DB, non sul body); upload con ruolo o, per gli avatar, vincolato all'utente; quota e rate-limit; nell'avatar, catturare il vecchio `publicId` prima dell'assegnazione e validare che il nuovo provenga da un upload proprio.

### 7.2 [MEDIA] Upload foto evento pubblico, senza moderazione

- `POST /api/events/:eventId/photos` è pubblico con auth opzionale (`backend/src/routes/event-photos.routes.ts:21-29`): immagini (video solo autenticati, `backend/src/controllers/event-photos.controller.ts:177-179`) caricate nella galleria pubblica senza moderazione, CAPTCHA o rate-limit; se l'evento non esiste il controllo di inizio evento non blocca (`event-photos.controller.ts:158-164`). `DELETE /:photoId` richiede solo autenticazione, senza ruolo né proprietà (`event-photos.routes.ts:58-62`, controller `:218-241`): chiunque si registri cancella qualsiasi foto di galleria.
- Controlli file: whitelist MIME dichiarata dal client (jpeg/png/webp/avif, niente SVG: bene), limiti 10 MB immagini / 100 MB media / 20 MB PDF, storage in memoria (`backend/src/middlewares/upload.middleware.ts:3-56`). Nessuna verifica magic-bytes lato server (ci si affida a Cloudinary con `resource_type` esplicito, `cloudinary-upload.service.ts:30-39`); file grandi in memoria con richieste concorrenti sono un vettore di pressione RAM, specie l'upload pubblico e la galleria da 10 file.
- Correzione: moderazione o coda di approvazione per i contenuti pubblici, rate-limit per IP, verifica esistenza/stato evento, cancellazione solo photo-admin/proprietario, limiti di concorrenza/dimensione più stretti per i pubblici.

## 8. Restanti controller: scritture solo-autenticate e scope mancanti

### 8.1 [CRITICA] Cataloghi e configurazioni modificabili da qualsiasi registrato

Route con solo `authMiddleware` e controller senza controllo ruolo/proprietà/scope (percorsi relativi a `backend/src/`):

| Risorsa | Evidenza | Impatto |
|---|---|---|
| Aliases | `routes/aliases.routes.ts:17-22`; `controllers/aliases.controller.ts:86-176` | Creare/rinominare/cancellare alias di qualsiasi evento/stand: hijacking di link brevi e QR; `entityRef` non verificato |
| Products | `routes/products.routes.ts:18-20`; `controllers/products.controller.ts:74-207` | Modificare nome, ingredienti, allergeni e prezzo di qualsiasi prodotto; cancellazione con cascade sugli `EventProduct` (`:204`) |
| Event-products | `routes/event-products.routes.ts:19-24`; `controllers/event-products.controller.ts:118-319` | Collegare prodotti a qualsiasi evento/stand, modificare `priceOverride`/`available`/`stationIds`, riordinare, cancellare: alterazione di menu e prezzi |
| POIs | `routes/pois.routes.ts:18-20`; `controllers/pois.controller.ts:74-194` | CRUD POI di qualsiasi evento |
| Stations | `routes/stations.routes.ts:19-22`; `controllers/stations.controller.ts:64-212` | Creare/rinominare/cancellare stazioni di qualsiasi stand |
| Usage-contracts | `routes/usage-contracts.routes.ts:15-21`; `controllers/usage-contracts.controller.ts:41-205` | Leggere tutti i contratti (con email), crearne con `maxStands` arbitrario, sospenderli/cancellarli: bypass dei limiti contrattuali |
| User-stations | `routes/user-stations.routes.ts:14-19`; `controllers/user-stations.controller.ts:57-141` | Assegnare sé stessi o chiunque a qualsiasi stazione, leggere/cancellare assegnazioni altrui (privilege escalation se l'assegnazione concede accesso operativo alla postazione) |
| Foto evento (delete) | `routes/event-photos.routes.ts:58-62`; `controllers/event-photos.controller.ts:218-241` | Cancellare qualsiasi foto/video (vedi 7.2) |

Correzione: `hasRole` con scope corretto su ogni scrittura; `user-stations` e `usage-contracts` solo platform/event-admin.

### 8.2 [ALTA] Ruoli event-scoped usati come globali: contest, photo-contest, ads, frame

- `contest-admin` e `photo-admin` sono scope `event` (`backend/src/scripts/roles-populate.ts:106-123`), ma il CRUD contest/contest-POI, start, award e QR usa `hasRole(['contest-admin','platform-admin'])` senza `eventParam` (`backend/src/routes/contests.routes.ts:16-140`): un contest-admin crea/modifica/cancella/avvia contest e assegna premi in qualsiasi evento (`backend/src/controllers/contests.controller.ts:195-622,854-878`).
- Photo-contests create/update/reset-votes/close senza `eventParam` pur avendo `eventId` da `mergeParams` (`backend/src/routes/photo-contests.routes.ts:24-28`; solo `results` è scoped): chiudere o azzerare voti dei contest altrui.
- Advertisements e frame globali gestiti da `photo-admin` event-scoped (`backend/src/routes/advertisements.routes.ts:20-59`, `backend/src/routes/frames.routes.ts:19-32`): contenuti mostrati ovunque modificabili da un ruolo di singolo evento.
- Correzione: `eventParam` dove l'evento è in URL, verifica nel controller sull'oggetto/body altrove, ads/frame globali solo platform-admin.

### 8.3 [ALTA] Adesioni stand: approvazione cross-evento e "admin" troppo largo

- Approve/reject/integration sono protetti in route (`backend/src/routes/stand-adhesions.routes.ts:28-45`) ma i controller cercano l'adesione solo per `adhesionId`, senza `adhesion.eventId === req.params.eventId` (`backend/src/controllers/stand-adhesions.controller.ts:625-760` circa): un event-admin approva/rifiuta adesioni di un altro evento mettendo il proprio nell'URL; l'approvazione crea lo stand e assegna `stand-admin` (`:640-680`).
- `isAdminForEvent` (`stand-adhesions.controller.ts:106-124`) considera admin chi ha qualsiasi ruolo scope platform (anche writer/blog-admin) o qualsiasi ruolo scope event su quell'evento (event-cashier, contest-admin…): `listAdhesions` espone contatti e firma, `canManageAdhesion` consente lettura/modifica/invio/ritiro di adesioni altrui.
- Creazione pubblica senza controllo `event.adhesionEnabled` (`:340-403`); al submit, un'email esistente viene collegata all'adesione senza prova di possesso e all'approvazione riceve `stand-admin` (`:288-330,649-667`); se l'invio email fallisce, l'URL di attivazione torna al richiedente anonimo (`:299-318,572-590`). Token di accesso adesione forte e hashato, ma senza scadenza/revoca.
- Correzione: query `{_id, eventId}`, `isAdminForEvent` ristretto a platform-admin/event-admin, controllo `adhesionEnabled`, verifica possesso email, mai token di attivazione a anonimi, scadenza del token adesione.

### 8.4 [ALTA] Contest pubblico aggirabile da remoto; claimCode esposto

- Scan/complete/participation/claim/leaderboard pubblici (`contests.routes.ts:53-55,87-140`); la risposta pubblica include POI in ordine (`contests.controller.ts:340-418`) e `registerScan` richiede solo `participantId` scelto dal client e `poiId`, senza segreto nel QR verificato lato server (`:628-698`): percorso completabile da remoto e premio vinto (`:701-759`). Il `claimCode` è incluso nelle risposte pubbliche e recuperabile dalla leaderboard che espone i `participantId` dei vincitori (`:762-778,836-851,949-985`); è di 6 caratteri generati con `Math.random` (`:44-51`), enumerabile senza rate-limit.
- Correzione: segreto per-POI nel QR verificato allo scan, partecipante legato a token, claimCode fuori dalle risposte pubbliche, codice più lungo con CSPRNG e rate-limit.

### 8.5 [MEDIA] Eventi non pubblici accessibili; identità device Sybil; altri punti

- `getEventById`, menu, QR, foto, photo-contests e adhesion-form non controllano `isPublic` (`events.controller.ts:256-287,581-1014`, `event-photos.controller.ts:70-96`); gli id di eventi nascosti sono scopribili da liste pubbliche senza filtro (`GET /stands` con `eventIds`, `GET /event-products`, `GET /pois`, `GET /products`). Se `isPublic=false` è inteso come riservatezza, va applicato ovunque; altrimenti documentarlo come semplice esclusione dalle liste.
- Voto photo-contest e like foto con unicità per `deviceId` fornito dal client (`photo-contests.controller.ts:242-292`, `event-photos.controller.ts:98-149`): voti illimitati ruotando il deviceId; appearance pubblicità pubblica senza deduplica (`advertisements.controller.ts:63-77`).
- Email-subscriptions pubbliche senza prova di possesso: iscrizione/disiscrizione per conto terzi, riattivazione di opt-out, consenso falsificabile (`backend/src/controllers/email-subscriptions.controller.ts:37-106`; export CSV con possibile formula injection, `:149-199`). Draws: registrazione biglietti pubblica con risposte-oracolo ed enumerazione codici senza rate-limit (`backend/src/controllers/draws.controller.ts:701-765`). Blog: ogni writer legge bozze altrui, modifica e pubblica post di altri (`backend/src/controllers/blog.controller.ts:362-557`) — da confermare se modello editoriale voluto. Invio singola foto via email cross-evento (foto cercata solo per id, `event-photos.controller.ts:270-309`). Analytics compare accessibile a qualsiasi ruolo sull'evento (`backend/src/controllers/analytics.controller.ts:570-628`). Lista ruoli enumerabile da qualsiasi registrato (`backend/src/routes/roles.routes.ts:9-11`).
- Controlli corretti in quest'area: user-roles solo platform-admin con scope obbligatorio in creazione; categories/draws-gestione/email-list-export/users-scritture platform-admin; analytics/visitors/social/event-frames/adhesion-form-scritture con `eventParam`; favorites/my-photos/badges limitati all'utente; blog pubblico solo published/visible.

## 9. Segreti nel repository, SSRF, injection, logging

### 9.1 [ALTA, CRITICA se il repo è pubblico] Deploy hook Render hardcoded e credenziali seed note

- `.github/workflows/deploy.yml:11-12` contiene due URL di deploy hook Render con chiave in chiaro (valori qui redatti): chi legge il repo può innescare deploy a piacere. Correzione: ruotare entrambi gli hook, spostarli in GitHub Actions secrets o usare l'auto-deploy nativo.
- Password hardcoded per 4 utenti seed (`backend/src/scripts/users-populate.ts:42,50,59,67`, valori redatti), documentate anche in `backend/README.md:86-89`; `populate-database.ts:38-39` stampa email admin e password; l'upsert ripristina password e `isActive:true` a ogni esecuzione (`users-populate.ts:16-31`) e all'admin seed viene assegnato `platform-admin` (`roles-populate.ts:156-170`). Nessuna guardia `NODE_ENV`/produzione. Se il populate è mai girato sul DB di produzione (non determinabile dal codice), esiste un platform-admin con credenziali note a chi legge il repo: **verificare subito in produzione e rimuovere/ruotare**. Correlato: `reset-database.ts:7-8,48` accetta la password admin da argv e la ristampa.
- Puliti invece `render.yaml` (segreti con `sync:false`, `:21-36`), `.env.example` (placeholder), workflow frontend; scansione pattern di chiavi note negativa fuori dai casi sopra.

### 9.2 [MEDIA-ALTA] SSRF memorizzata via URL immagine frame

- `createFrame` (platform/photo-admin) accetta `image.url` arbitraria senza validazione (`backend/src/controllers/frames.controller.ts:37-38`); `GET /frames/:frameId/image` pubblico fa `fetch` server-side di quell'URL e streamma la risposta con il Content-Type upstream, senza allowlist host, timeout o limite dimensione (`frames.controller.ts:63-73`, route `frames.routes.ts:17`). Un photo-admin (o un frame avvelenato) ottiene SSRF con lettura della risposta verso host raggiungibili dall'istanza (raggiungibilità di metadata/interne: non determinabile) e un proxy aperto con cache 24h. Stesso fetch in event-frames ma con URL da upload Cloudinary, rischio inferiore (`backend/src/controllers/event-frames.controller.ts:61-66,90-103`).
- Correzione: solo URL `https://res.cloudinary.com/<cloud>/...`, timeout e cap, Content-Type forzato a immagini, o redirect invece del proxy. In generale validare URL/host di tutti i sotto-oggetti immagine/documento accettati in blocco (`backend/src/models/schemas/image.schema.ts:5-34`, `document.schema.ts:46-70`): `url`/`publicId` arbitrari alimentano anche la delete Cloudinary (7.1) e potenziali URL pericolose renderizzate dal frontend.

### 9.3 [BASSA-MEDIA] Injection NoSQL da query-string; validazione disomogenea

- Filtri costruiti con valori `req.query` non tipizzati (`orders.controller.ts:129-140`, `user-stations.controller.ts:64-65`, `aliases.controller.ts:49-54`, `roles.controller.ts:34`, `stations.controller.ts:31-32`, `pois.controller.ts:41-42`, `event-products.controller.ts:79-84`, `stands.controller.ts:73-74`, `user-roles.controller.ts:41-44`): con query parser esteso, `?userId[$ne]=...` diventa oggetto-operatore passato a Mongoose; `strictQuery` non rimuove operatori su path noti. Impatto pratico contenuto (molte liste sono già non ristrette) ma è un pattern da eliminare con validazione tipi/schema. Regex di ricerca escapate quasi ovunque; eccezione la ricerca email subscriptions, solo platform-admin (`email-subscriptions.controller.ts:123,165`).
- Assenze confermate: nessun `$where`, nessun SQL, sort/populate hardcoded, nessun `res.redirect`, nessun `sendFile/readFile` runtime (niente path traversal), nessun `...req.body`/`Object.assign` da body/`findByIdAndUpdate(req.body)` nei controller (eccezione: sync, sezione 5). Zod è usato solo per le env (`backend/src/config/env.ts:2-66`); la validazione manuale è disomogenea (tipi, lunghezze, URL).

### 9.4 [MEDIA] Logging ed esposizione errori

- `morgan('combined')` in produzione (`app.ts:80`) logga URL completa con query: il `claimCode` contest viaggia nel path (`contests.routes.ts:126,131`) e finisce nei log. `console.error(error)` integrale in `app.ts:155` e diversi controller può includere valori Mongoose/email. Al client tornano messaggi di validazione Mongoose/Multer (`app.ts:144-152`), `error.message` generici in ordini/promozioni e il corpo errore Brevo (`backend/src/services/email.service.ts:109-112,150-153`). Il token Meta viaggia in query string nelle GET Graph (`backend/src/services/social-publish.service.ts:51-53`), esposto a log di proxy/upstream.
- Positivo: morgan non logga body/cookie; 500 generico corretto (`app.ts:157-159`); nessun log di password/token nei controller runtime (solo script seed/reset).
- Correzione: redazione URL/query nei log, logger strutturato con redazione, messaggi client generici con codice errore, token Meta in header Authorization.

## 10. Priorità di correzione suggerita

1. **Immediato (segreti):** ruotare i deploy hook Render nel workflow; verificare in produzione l'esistenza degli utenti seed e rimuoverli/cambiare password; guardia anti-produzione sugli script populate/reset.
2. **Chiudere la superficie "qualsiasi registrato":** ruolo/scope su ordini (create/mutazioni/letture/report), users list/get, cataloghi (products/event-products/pois/stations/aliases), usage-contracts, user-stations, upload/delete media, delete foto. È il blocco che rende sfruttabile la registrazione aperta.
3. **CORS:** rifiutare origini non in allowlist; valutare SameSite/token anti-CSRF.
4. **Scope tenant:** `eventParam`/verifiche oggetto per events/stands/contests/photo-contests/ads/frames/promozioni/adesioni; wildcard `null` solo platform-admin; finestre temporali dei ruoli applicate; flag admin per slug, non per scope.
5. **Sync:** vincolare il payload allo stand autenticato, allowlist campi, token per-postazione, rate-limit.
6. **Auth hardening:** rate-limit/lockout login-register-activate e form pubblici, verifica email, CAPTCHA, reset password self-service, revoca sessioni al cambio password, MFA per ruoli privilegiati, bootstrap primo-utente protetto.
7. **Contenuti pubblici e frodi minori:** moderazione recensioni/foto, segreto QR contest e claimCode, double opt-in email, anti-enumerazione draws, SSRF frame allowlist, validazione zod sistematica, redazione log/errori.
8. **Test:** suite di autorizzazione negativa per route (senza ruolo, ruolo altro evento/stand, ruolo scaduto) da eseguire in CI; i test esistenti coprono alcuni casi (`integration-role-access`) ma non le superfici sopra.

## 11. Limiti e punti non determinabili dal solo codice

- Configurazione reale di produzione: valori env (TTL sessione, `NODE_ENV`), topologia frontend/API e quindi necessità di `SameSite=None`, eventuali protezioni edge Render/WAF o rate-limit a monte, impostazioni Cloudinary (formati serviti, SVG), visibilità effettiva del repository GitHub.
- Contenuto del DB di produzione: esistenza utenti seed, assegnazioni ruolo con scope `null`/legacy, finestre temporali in uso, eventi non pubblici e loro sensibilità.
- Esiti runtime non eseguibili in sola lettura: write-conflict Mongo nelle race, cast/validazione Mongoose su input operatore/NaN, raggiungibilità SSRF verso metadata/interne, comportamento esatto di Cloudinary su MIME dichiarati falsi.
- Dipendenze: versioni e vulnerabilità note dei pacchetti non valutate in questo rapporto (richiede analisi del lockfile con database advisory, fuori dal metodo di sola lettura testuale qui applicato); da fare separatamente.
- Frontend: rendering di URL/contenuti utente (XSS stored via campi immagine/descrizioni) fuori ambito backend, salvo sanitizzazione server già citata.
