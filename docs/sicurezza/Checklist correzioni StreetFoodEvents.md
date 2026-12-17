# StreetFoodEvents — checklist correzioni

Basata sulla verifica non invasiva delle pagine pubbliche del 16 dicembre 2026. Header di sicurezza e flag dei cookie non sono stati verificati: vanno controllati, non dati per assenti.

## Primo passo (10 minuti)

- [ ] Nel codice/configurazione, verifica quale ruolo viene assegnato di default a chi si registra da `/register` e da `/customers/register`.
- [ ] Se il ruolo di default ha privilegi operativi (eventi, ordini, wallet), tratta il punto 1 come urgente e chiudi temporaneamente la registrazione operatore finché non è corretta.

## 1. Registrazione operatori — priorità alta da verificare

- [ ] Registrazione operatori solo su invito o con approvazione admin.
- [ ] Separare nettamente account clienti e account operatori (route, ruoli e permessi).
- [ ] Ruolo di default sempre a privilegio minimo; nessun accesso a dashboard operativa senza assegnazione esplicita.
- [ ] Verifica email prima dell'attivazione.
- [ ] CAPTCHA e rate-limit su registrazione e login.
- [ ] Password più robusta degli attuali 8 caratteri minimi; MFA per admin.
- [ ] Test di accettazione: un nuovo account cliente non può raggiungere nessuna funzione operatore, né da interfaccia né chiamando direttamente le API.

## 2. Recensioni pubbliche — priorità media

- [ ] Moderazione preventiva o coda di approvazione prima della pubblicazione.
- [ ] CAPTCHA e rate-limit sul form di recensione.
- [ ] Limiti di lunghezza per nome, commento ed email; validazione lato server.
- [ ] Sanitizzazione/escaping in output ovunque la recensione venga mostrata.
- [ ] Informativa breve in pagina su come viene usata l'email facoltativa.
- [ ] Test di accettazione: invii ripetuti vengono limitati e una recensione non approvata non è visibile pubblicamente.

## 3. Deep link, 404 e robots.txt — priorità media (funzionale)

- [ ] Fallback SPA lato server: le route del frontend devono servire `index.html` anche a freddo.
- [ ] Pagina 404 personalizzata, senza dettagli tecnici del framework.
- [ ] `robots.txt` reale (e valutare una sitemap).
- [ ] Test di accettazione: aprendo direttamente in una finestra privata `/login`, `/privacy` e una pagina evento condivisa/QR, i contenuti si caricano; una route inesistente mostra la 404 personalizzata.

## 4. HTTPS e header — da verificare

- [ ] Redirect permanente HTTP → HTTPS.
- [ ] Valutare HSTS dopo aver verificato che tutto il sito funzioni in HTTPS.
- [ ] Verificare e, se mancano, aggiungere: Content-Security-Policy, protezione anti-iframe (`X-Frame-Options` o `frame-ancestors`), `X-Content-Type-Options`, Referrer-Policy.
- [ ] Verificare i flag del cookie di sessione `sid`: `Secure`, `HttpOnly`, `SameSite` appropriato.
- [ ] Test di accettazione: header e flag risultano presenti nelle risposte reali del sito in produzione.

## 5. Pulizia e verifiche successive

- [ ] Rendere più generici i testi pubblici che dichiarano ruoli interni e modello di sessione.
- [ ] Aggiungere recupero password sicuro con token monouso a scadenza.
- [ ] Verificare che eventuali script di analytics/tracciamento non partano prima del consenso ai cookie; allineare la privacy policy allo stato reale.
- [ ] Controlli di autorizzazione lato server su ogni risorsa: non fare affidamento sulla segretezza degli ID di eventi e stand.
- [ ] Per un audit più profondo servono: codice sorgente e lockfile, configurazione Render (solo nomi delle variabili d'ambiente, rewrite/redirect, log) e account di prova per ciascun ruolo (admin, cassa, cucina, cliente).
