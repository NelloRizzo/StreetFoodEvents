# GUIDA — Street Food Events

Guida di prodotto: **a chi serve l'app, come funziona e perché è fatta così**.
Questo documento descrive il punto di vista dell'utente; per le API e i dettagli tecnici vedi `AGENTS.md`.

| Documento | Versione | Ultimo aggiornamento |
|---|---|---|
| GUIDA — Street Food Events | **1.2** | 15 dicembre 2026 |

La 1.2 allinea la guida alle funzionalità implementate dopo la 1.1: **blog** e **coupon/promozioni** in cassa, **contest fotografici** e «mi piace» in galleria, la sezione **Statistiche** (analisi vendite, stima visitatori, confronto tra edizioni), il **banco cambio** maturo (casse multiple con richieste alla master, collegamento cliente via QR, correzione del saldo senza denaro), l'**app locale offline** con sincronizzazione, il blocco delle operazioni **prima dell'inizio** dell'evento, e le estrazioni complete (premio ritirato, storico, eliminazione biglietti). La storia delle modifiche è in `docs/CHANGELOG.md`: questo documento si aggiorna solo quando cambia il *perché* di un flusso, non a ogni novità.

---

## 1. La filosofia

L'app nasce da un problema concreto: **un evento di street food è una macchina che si accende per tre giorni e si spegne.** Non c'è tempo per configurare nulla, non c'è un ufficio, e ognuno fa un pezzo diverso. Tutto il resto discende da undici convinzioni.

### 1.1 L'evento è usa e getta, non un evergreen
Un evento è un **contenitore temporaneo**. Tutta la configurazione (moneta, tema, fasce di commissione, tagli, categorie, sponsor) si duplica con un click in "Duplica evento" per l'edizione dell'anno dopo. I dati operativi — wallet, ordini, transazioni, foto, contest — **non** vengono copiati: sono la storia di quell'evento, non la sua configurazione. Neppure le scadenze si copiano, perché un nuovo evento riparte da zero su quelle.

### 1.2 Il visitatore non installa e non si registra per guardare il menu
L'obiettivo è che tra la piazza e la bocca passino **meno di trenta secondi**: si scansiona un QR, si legge il menu, si ordina dal telefono. Per questo esiste una PWA installabile (con app-shell offline) e non un'app dagli store, e per questo il menu è pubblico e navigabile senza account. **Per ordinare serve però l'accesso**: la registrazione serve a rintracciare l'ordine, non a consultare il menu.

### 1.3 Il credito è una moneta locale, non un pagamento
Il modello storico è che l'ospite **cambia in token al banco cambio** e con quelli paga lo stand: niente commissioni per transazione e organizzatore **indipendente dal proprio POS**. Chi non ha crediti paga comunque alla cassa dello stand — la parte reale in contanti o col POS, il resto in token se ne ha già. Il credito esiste solo per quell'evento e non vale nulla fuori.

### 1.4 Si delega per ruolo, non condividendo un account
In un evento working, il gestore del cambio non è il gestore delle foto, non è il cassiere e non è il gestore stand. L'app ha **13 ruoli** su tre ambiti (piattaforma, evento, stand) perché ognuno riceve solo la sua fetta di comandi. Nessuno deve mai "loggarsi con l'account di un altro" per aiutare: è così che i problemi diventano impossibili da attribuire.

### 1.5 Ogni postazione risponde di sé
Ogni cassa ha un **nome, un fondo iniziale e un contenuto proprio**. Chiude quando finisce il turno e riporta il conto. Questo vale sia per le casse stand (ordini) sia per i banchi cambio (crediti), ed è la ragione per cui il Master Cambio mostra tutte le casse affiancate: nessuno risponde per un altro.

### 1.6 Tutto ciò che si conta deve uscire su carta
Si lavora in piazzola, spesso senza rete e senza stampante di rete. Quindi ogni resoconto — vendite, liquidazioni, casse, visitatori — è **stampabile** in un click, pensato per essere archiviato o spedito per email.

### 1.7 I dati del visitatore sono il minimo necessario
Nella coda ordini, nel display pubblico e nel tracking del visitatore **non compaiono nome del cliente né prezzi**. Chi serve sa solo "ordine 42 in preparazione". Il nome del cliente esiste solo dove serve: la cassa che lo serve.

### 1.8 Ogni stand è un'azienda indipendente
Chi possiede uno stand ha i **propri ordini, il proprio menu, il proprio resoconto**. Può lavorare senza mai rivolgersi all'organizzatore, e l'organizzatore non può impedirglielo. È la garanzia che chi compra uno spazio possa continuare a gestirlo anche se l'evento finisce male.

### 1.9 Si premia la presenza, non la spesa
I badge riconoscono quello che un visitatore **fa** — ordina per la prima volta, si muove fra più stand, resta la sera, scatta foto, segue l'evento — e mai **quanto spende**. Il premio è la soddisfazione di essere riconosciuto, non un premio materiale: per questo sono cinque, banali da ottenere, e visibili solo a chi li ha. Un badge che premiasse chi ha speso di più sarebbe il messaggio sbagliato in un evento dove si consumano token, e su un evento di tre giorni l'ultima cosa che l'organizzatore vuole è incentivare a spendere.

### 1.10 La postazione lavora anche senza rete
In piazza la connessione cade e il turno non può fermarsi. Per questo esiste l'**app locale offline**: la postazione vende e gestisce la coda da sola e sincronizza col cloud quando la rete torna. La sincronizzazione ha una regola sola e dichiarata: un ordine **registrato dopo la chiusura dell'evento viene rifiutato e segnalato**, non accettato in silenzio né perso — fuori periodo i numeri non sono più riconciliabili coi report, e nessuno deve scoprire la discrepanza a consuntivo.

### 1.11 Le stime alternative non si sommano mai
I visitatori di un evento non si contano: si stimano. L'app ne offre **tre basi indipendenti** — prodotti venduti, token netti, crediti liquidati — e non le somma mai: sono tre risposte alla stessa domanda, non tre pezzi dello stesso totale. Se una base non ha dati (per esempio nessuna liquidazione è mai stata fatta) la stima mostra «—», perché **zero è un dato assente, non una misura**. Anche la sovrapposizione fra categorie si corregge sui carrelli reali, così chi ha comprato due cose non diventa due visitatori.

---

## 2. I ruoli in sintesi

I ruoli hanno un **ambito** (*scope*): *platform*, *event*, *stand*.

| Ruolo | Ambito | Serve a |
|---|---|---|
| `platform-admin` | platform | Gestisce la piattaforma: eventi, stand, utenti, ruoli, pubblicità, social, estrazioni, configurazione globale |
| `blog-admin` | platform | Gestisce il blog e modera i commenti |
| `writer` | platform | Scrive articoli del blog (non può cancellare né gestire categorie) |
| `event-admin` | event | Gestisce **un evento**: dati, stand, prodotti, adesioni, riassegnazioni, ordine del menu |
| `exchange-admin` | event | Gestisce il **banco cambio**: casse, crediti, rimborsi, liquidazioni stand |
| `event-cashier` | event | Cassa **unica per l'evento** (ordini di qualunque stand) |
| `contest-admin` | event | Gestisce contest e punti di interesse |
| `photo-admin` | event | Carica e cancella foto/video, gestisce le cornici e la pubblicazione social |
| `photo-print` | event | Vede le foto per poterle stampare |
| `stand-admin` | stand | Gestisce **un singolo stand**: configurazione, menu, ordini, pagamenti |
| `cashier` | stand | Cassa di **un singolo stand** |
| `kitchen` | stand | Cucina: legge il menu e avanza gli ordini |
| `stand-pickup` | stand | Ritiro: legge e aggiorna gli ordini |

Due regole da conoscere:

- **`event-admin` è il ruolo più ampio sull'evento**: chi lo ha non è bloccato dai guard dei ruoli specifici (`exchange-admin`, `contest-admin`…) sul **proprio** evento. Delega bene senza perdere il controllo generale.
- **`platform-admin` è intenzionalmente escluso** da alcune operazioni (per esempio l'approvazione delle adesioni stand), per non poter auto-convalidarsi ciò che dovrebbe convalidare l'organizzatore.

Un utente senza ruoli vede solo il lato pubblico. Chi ha ruoli vede, in area admin, **solo gli eventi per cui ne ha uno** — derivati anche dagli stand posseduti.

---

## 3. Il visitatore (utente)

Il visitatore è l'ospite dell'evento. Non ha ruoli e non vede l'area admin.

**Cosa può fare**

| Azione | Serve accesso? |
|---|---|
| Vedere gli eventi pubblici e la loro pagina | no |
| Sfogliare il menu di uno stand | no |
| **Ordinare** | **sì** |
| Seguire il proprio ordine | no: basta il QR / link di tracking |
| Scattare foto al photobooth | no |
| Valutare un evento o uno stand | sì, oppure come ospite con il solo nome (email facoltativa) |
| Partecipare ai contest scansionando i POI | no |
| Votare il contest fotografico e mettere «mi piace» alle foto in galleria | no (un voto / un like per dispositivo) |
| Registrare il proprio biglietto della lotteria (`/lotteria`) | no |
| Leggere le notizie del blog | no; commentarle: **sì** |
| Aggiungere eventi ai preferiti | sì |
| Vedere i propri badge e il progresso di quelli ancora bloccati | sì |

**Il momento critico è l'ordine.** Il menu è una vetrina aperta a tutti; l'ordine richiede l'accesso perché è ciò che lega la persona al biglietto dell'ordine e al tracking. Chi non ha un account può comunque recensire: gli si rilascia un token ospite. Prima che l'evento inizi, ordini, scansioni dei contest e foto sono bloccati con un messaggio che ne spiega il motivo: fuori dal periodo dell'evento quei dati non sarebbero riconciliabili coi report, e mostrarlo subito è meglio che scoprirlo in liquidazione.

**Il tracking** (`/track/:orderId`) mostra solo l'ordine: cosa contiene e in che stato è. Nessun prezzo, nessun dato del cliente. Quando l'ordine diventa pronto la schermata diventa verde — e su richiesta esplicita dell'utente può suonare e mandare una notifica.

**I badge** sono nella pagina del profilo: si vincono **da soli**, senza che nessuno li assegni, e chi li ha vede la data in cui sono arrivati; chi non li ha ancora vede **a che punto è** ("2 su 3"), perché un obiettivo quasi raggiunto è più motivante di uno lontano. Chi si registra dopo che la feature è esistita li riceve lo stesso, perché il riconoscimento guarda alla **storia** e non al momento in cui è stato scritto il codice. I cinque badge sono globali sull'account e non hanno a che fare con un evento in particolare: sono un curriculum del visitatore, non un premio dell'evento. Nessuno può vedere i badge di un altro, e non esiste una classifica: l'app non mette le persone l'una contro l'altra.

**Le recensioni non chiedono la prova d'acquisto.** Chi è registrato può recensire qualsiasi evento o stand, e una seconda recensione sullo stesso obiettivo viene rifiutata. Al posto del vecchio bollino «acquisto verificato» le pagine mostrano la **percentuale di recensioni da utenti registrati**: è un segnale di affidabilità leggibile da tutti, senza trasformare un controllo tecnico in un giudizio. Nelle recensioni di stand il visitatore può scrivere «cosa hai comprato». La moderazione è *a posteriori*: le recensioni sono visibili subito e l'amministrazione le nasconde solo se serve.

**Foto, voti e contest fotografici.** Le foto della galleria partecipano automaticamente al contest fotografico dell'evento, se ce n'è uno aperto: non esistono foto «iscritte» a mano. Si vota **una volta per dispositivo per evento** — non per contest — e «mi piace» in galleria è un gesto separato, sempre per dispositivo, che si può togliere ripremendo. I conteggi dei voti restano nascosti al pubblico finché l'organizzazione non li pubblica o chiude il contest: il pubblico vede la gara, non il punteggio parziale.

---

## 4. Admin di piattaforma

Vede l'app dall'alto. È il ruolo che vede **tutti** gli eventi, anche quelli di organizzatori terzi.

**Responsabilità**

- **Eventi**: creazione, modifica, duplicazione per la nuova edizione, pubblicazione (pubblico / non pubblico).
- **Stand**: anagrafiche e numerazione. Ogni stand ha un **numero progressivo per evento**, che si riassegna da un'unica schermata.
- **Utenti e ruoli**: inviti, attivazione, assegnazione dei ruoli per evento e per stand.
- **Sponsor**: sono una configurazione dell'evento, non un'entità a sé.
- **Pubblicità e social**: advertisement trasversali (non legati a un evento) che ruotano nella slideshow, con peso di frequenza e contatore di apparizioni azzerabile; pubblicazione delle foto selezionate su Facebook e Instagram da **un unico account di piattaforma**: se le credenziali Meta non sono configurate la feature resta spenta in silenzio e i post vengono marcati falliti subito, mai persi in attesa. Le foto scelte e **ordinate dall'admin** nel pannello «Carosello del giorno» escono come **un unico post** su ciascuna piattaforma (2–10 foto, al massimo un carosello al giorno per evento): è il recap della giornata, non dieci post singoli da annegare nelle home.
- **Blog**: le notizie sono **trasversali** come gli advertisement — non appartengono a un evento, al più vi si collegano; si scrivono in bozza, si pinnano in home e si moderano nei commenti. Lo `writer` scrive e modifica, il `blog-admin` gestisce anche categorie, commenti ed eliminazione. Commentare richiede un account registrato, al massimo un commento per utente e articolo: la discussione resta attribuibile, il blog resta leggibile da tutti senza account.
- **Estrazioni**: lotterie trasversali (non legate a un evento) con l'elenco dei biglietti. L'estrazione **attiva** compare nella slideshow e il biglietto estratto viene rivelato lettera per lettera. I biglietti importati restano **fuori dal sorteggio** finché qualcuno non li ammette: l'admin con «Metti in gioco» (o la spunta «Metti subito in gioco» all'import), oppure il visitatore che registra il proprio codice dalla pagina pubblica `/lotteria` (QR stampato dal pannello). L'organizzatore apre e chiude la **registrazione** a piacere: in fase registrazione la slideshow mostra il QR della pagina `/lotteria`, in fase estrazione il form si chiude e si attende solo il biglietto vincente. Registrare il codice **ammette il cartoncino**, non dichiara la proprietà: il premio si ritira sempre col biglietto fisico, e di chi ha registrato non resta nulla sul server. Oltre a «Estrai tra i biglietti in gioco» c'è «Estrai tra tutti i biglietti»: il vincente esce bloccato («Solo admin») e solo l'organizzazione può rimetterlo in gioco. «Azzera estrazione» rimette in gioco i vincenti normali, **non** quelli estratti tra tutti. Il pannello può anche mettere in gioco **l'intera tiratura** in un colpo solo, a prescindere da pagina e filtri, ed eliminare i biglietti selezionati o tutta la tiratura. Quando un premio viene **ritirato**, il codice sparisce dalle pagine pubbliche e dalla slideshow — lo snapshot resta solo nel pannello — e ogni estrazione finisce in uno **storico** che sopravvive ad azzeramenti ed eliminazioni: serve solo l'eliminazione dell'estrazione a cancellarlo, perché «chi ha vinto e ritirato» è un fatto da poter rileggere a fine manifestazione.
- **Reset**: azzeramento completo di un evento (ordini, transazioni, liquidazioni, saldi). È un'operazione distruttiva e va confermata due volte.

**Cosa non fa**: non approva le adesioni stand al posto dell'organizzatore, per la regola di cui sopra.

---

## 5. Admin evento

È il ruolo del **gestore della manifestazione**. Configura l'evento e coordina gli stand.

**Configurazione dell'evento**
Identità e descrizione, immagini, date, luogo, sito ufficiale. Poi le impostazioni che definiscono il funzionamento:

- **Moneta dell'evento**: nome, simbolo, tasso di cambio. Da qui dipende tutto il resto.
- **Tagli di valuta**: le denominazioni accettate dal banco cambio.
- **Fasce di commissione**: percentuali e quote fisse applicate sulle liquidazioni. Una fascia senza tetto copre gli incassi eccedenti le altre.
- **Tema colore**: si applica alle pagine e alle postazioni dell'app locale.
- **Fuso orario**: da cui dipende tutto ciò che ragiona sull'ora locale dell'evento. Per un evento italiano non serve quasi mai cambiarlo, ma per un evento serale all'estero sì.
- **Adesione stand**: apertura, scadenza e regolamento. Se manca il regolamento, l'adesione non si può inviare; se la scadenza è passata, il wizard si chiude con un avviso esplicito anziché far fallire l'invio. Per gli stand nuovi il modulo è compilabile **anche da anonimo** e si riprende con un token salvato sul dispositivo.
- **Sponsor e partner**: si caricano in anticipo con `enabled` spento e si accendono quando l'accordo è firmato. Compaiono **solo sul volantino stampabile** dell'evento, per scelta: sulle pagine web gli sponsor non si espongono, e il volantino è già il documento che la manifestazione distribuisce.

**Operatività**
- **Stand dell'evento**: approvare le adesioni (creando lo stand e assegnando il suo ruolo al richiedente), rifiutare o chiedere integrazioni — lo stato «Da integrare» rimette la palla allo stand senza bocciare la domanda — e rinumerare. L'adesione fa accettare **le fasce di commissione** all'atto della candidatura (una fascia senza tetto copre gli incassi oltre gli altri) e contiene una sezione facoltativa di **riduzione degli sprechi alimentari**: solo pratiche operative e verificabili, con punteggio dichiarato, perché una casella generica che chiunque può spuntare senza fare nulla non vale niente.
- **Prodotti e menu**: catalogo e categorie, con riordino. Dal menu si generano i poster per i social, coi prezzi nella moneta dell'evento; ingredienti e allergeni entrano nel poster solo se spuntati, perché sono un'informazione dello stand, non un obbligo del formato.
- **POI e contest**: punti di interesse, regole di estrazione automatica e QR. A fianco, i **contest fotografici** sulle foto di galleria: si aprono e chiudono dall'amministrazione, si possono riaprire, e la classifica vive nel pannello «Info» anche quando il pubblico non vede i conteggi.
- **QR dell'evento**: menu, galleria, photobooth, contest, recensioni di ogni stand. La sezione admin li genera tutti in una volta, con nomi file descrittivi (cosa + evento), pronti per la stampa: in piazza un QR senza nome è un pezzo di carta anonimo.
- **Banchi cambio**: il Master Cambio vede tutte le casse di cambio — aperte e chiuse — con fondo, contenuto e transazioni nel periodo scelto. È il rendiconto di chi risponde del contante, non delle casse degli stand.
- **Statistiche**: analisi delle vendite (ore, prodotti, tempi di preparazione, mappa per stand) ed **esportazione CSV** di ogni sezione, oltre alla stampa; stima dei visitatori sulle **tre basi alternative** (§1.11) con la sovrapposizione fra categorie corretta sui carrelli reali; **confronto tra edizioni** della stessa manifestazione — quantità, fatturato per canale, lordo e trattenute delle liquidazioni, le tre stime — perché «com'è andata?» si risponde confrontando, non ricordando. I tre conti restano separati anche qui: il confronto non somma ciò che l'evento tiene distinto.

**La delega è il punto chiave.** Il gestore evento non deve fare il lavoro in prima persona: assegna `exchange-admin` a chi gestisce i crediti, `photo-admin` a chi gestisce le foto, `event-cashier` a chi gestisce la cassa unica. Lui resta il responsabile complessivo.

---

## 6. Gestore stand

Possiede uno o più stand. Per lui l'app è un'azienda, e non ha bisogno dell'organizzatore per lavorare.

**Cosa gestisce**

- **Profilo dello stand**: nome, descrizione, immagine di copertina, categorie.
- **Menu e prodotti**: cosa vende e a quanto (i prezzi sono in crediti dell'evento).
- **Ordini**: riceve, avanza gli stati, marca i prodotti come pronti, stampa la ricevuta. Dalla gestione stand si apre anche la **pagina tracking dedicata** dello stand — identità in verticale a sinistra, solo il tracking degli ordini a destra — da tenere su uno schermo rivolto al cliente: è la coda che il cliente legge mentre aspetta, senza dover chiedere «il mio è pronto?».
- **Cassa**: apre la sua postazione, incassa in contanti, con POS o in crediti. Ogni postazione ha la sua cassa.
- **Resoconto**: il venduto per prodotto, distinguendo i prodotti in omaggio (che non generano fatturato) e la parte incassata col POS. In cassa un **contatore omaggi** mostra in tempo reale quanti ordini omaggio sono passati e si accende oltre la soglia del 5%: l'omaggio è legittimo, ma deve restare una scelta, non un'abitudine invisibile.
- **Il rapporto con l'ordine è diretto**: chi ha creato l'ordine è il proprietario della ricevuta, quindi non serve alcun intermediario per stamparla o cancellarlo.

**Liquidazione**: quando l'evento chiude, il gestore stand **non incassa in autonomia**. Va in liquidazione presso il `exchange-admin`, che converte i crediti guadagnati in euro applicando la commissione prevista dall'evento. La liquidazione può andare in due direzioni:

- **AVERE** — lo stand ha crediti e riceve euro (è il caso normale).
- **DARE** — si caricano crediti allo stand, senza pagamento in euro (per es. un reso o una correzione).

La percentuale e la quota fissa si applicano sul **lordo di quella singola liquidazione**; chi opera può sovrascriverle al volo quando serve, e la sostituzione resta tracciata nel campo `feeSource`.

---

## 7. L'operatore

Non "amministra": **usa**. Ha un compito preciso per turno. È il ruolo più diffuso e quello in cui l'app deve essere più veloce.

| Ruolo | Cosa fa, schermata |
|---|---|
| `cashier` | Cassa dello stand: prende ordini, incassa, stampa ricevuta |
| `kitchen` | Cucina: legge gli ordini e segna i prodotti pronti |
| `stand-pickup` | Ritiro: legge gli ordini e li consegna |
| `exchange-admin` | Banco cambio: carica crediti, rimborsa, gestisce le casse e le richieste alla cassa master, collega il cliente registrato via QR e corregge i saldi senza movimento di denaro |
| `event-cashier` | Cassa unica: ordini di tutti gli stand dell'evento |
| `photo-print` | Stampa le foto ai visitatori |
| `photo-admin` | Carica e cancella foto e cornici |

**Il flusso dell'ordine, nella sua forma tipica**
1. **Cassa** — il cassiere prende l'ordine e lo incassa (contanti, POS, o crediti se l'ospite ha converts). L'ordine entra in *preparing*.
2. **Cucina** — segna i prodotti come pronti uno a uno.
3. **Display / coda** — lo stand espone la coda a uno schermo, aggiornata da sola ogni pochi secondi.
4. **Consegna** — l'ordine passa a *ready* e resta in coda per un tempo limitato, poi sparisce.
5. **Notifica** — al cliente arriva l'avviso che è pronto (schermata e, se l'ha chiesto, notifica push).

**I coupon si applicano in cassa**, digitando il codice o scansionando il QR: sconto in percentuale o in crediti, prodotto in omaggio — riferito a **uno o più prodotti scelti**, oppure a **tutti i prodotti** (dello stand del coupon, se è limitato a uno stand; altrimenti dell'evento) — anche con formula tipo 2×1 calcolata per singolo prodotto, con tetto di omaggi per presentazione; con la formula **0×n** ogni gruppo completo di n pezzi è interamente gratis), oppure **buono valore** che accredita token direttamente sul portafoglio del cliente. Due regole che proteggono i conti: lo sconto **percentuale non si applica ai pagamenti in crediti** — sarebbe un doppio sconto sulla moneta dell'evento — e ogni regola (presentazioni massime, limite per utente, scadenza) è verificata dal server, non dal pulsante in pagina.

**Il banco cambio è un caso a parte** perché ha una catena di fiducia. Ogni postazione apre la **propria** cassa con un nome; alla fine del turno la chiude e il fondo torna al banco master. Se il contenuto scende sotto la soglia di sicurezza impostata per quella cassa, la postazione **manda da sola la richiesta** di rifornimento — e lo stesso vale se il contenuto diventa **negativo**, anche a soglia spenta: un buco non aspetta la guardia bassa. Le richieste sono mono-valuta per scelta: una richiesta di euro e una di crediti restano due richieste distinte, perché accorparle nasconderebbe al cassiere master che cosa è stato davvero chiesto. Il **rimborso si chiede in euro** (l'operatore vede l'importo in euro e converte in token solo per l'API, che rifiuta prima di scrivere se il saldo non basta: niente saldi negativi silenziosi). Il cliente può collegare il proprio portafoglio mostrando il **QR personale**: l'operatore lo scansiona e il cliente registrato compare in elenco, già selezionato. Gli accrediti di ogni cliente sono visibili in lista (quanti e quando), perché «me l'ha già caricato?» è una domanda da banco, non da assistenza. Una **cassa chiusa è sola lettura** — restano i rendiconti — e l'azzeramento totale del banco cambio cancella le casse per ripartire puliti: le postazioni devono riaprirne una, perché un riferimento a una cassa cancellata non deve sopravvivere in silenzio.

**Senza rete non ci si ferma** (§1.10): la postazione compie il suo lavoro sull'**app locale offline** e la sincronizzazione porta tutto sul cloud quando la connessione torna — ordini compresi, coi loro istanti reali, così un ordine delle 23:50 sincronizzato alle 00:05 non finisce nel giorno sbagliato dei report. Gli ordini registrati **dopo la chiusura dell'evento** (§1.10) vengono rifiutati al push e mostrati in un'apposita sezione «rifiutati», con data/ora locale e motivo: l'operatore li vede, li gestisce e li archivia; gli altri ordini del pacchetto proseguono, perché un rifiuto singolo non deve bloccare la coda.

**La foto, infine, è un flusso a parte dal cibo**: il photobooth compone la foto con cornice e hashtag e la rende subito scaricabile, anche a chi non ha un account. Dalla galleria si stampano le foto ai visitatori, si inviano più foto insieme a un unico indirizzo email (col consenso marketing registrato) e si pubblicano sui social solo immagini — un video non diventa un post. Per il recap di fine giornata le foto scelte si assemblano nel **carosello**: l'ordine nel pannello è l'ordine delle slide, e il sistema pubblica un solo post per piattaforma invece di inondarle di singole. Chi stampa non ha permessi di cancellazione; chi amministra le foto sì.

---

## 8. Il denaro in sintesi

Tre conti distinti, spesso confusi. Tenerli separati è la regola.

| Contatore | Cosa misura | Chi lo tocca |
|---|---|---|
| **Ordini** | Cosa è stato venduto e come è stato pagato (contanti / POS / crediti) | cassa stand o cassa unica |
| **Banco cambio** | Quanti crediti sono entrati e usciti, e quanto denaro c'è in cassa | `exchange-admin` |
| **Liquidazione** | Quanto euro spetta allo stand sui crediti guadagnati | `exchange-admin`, dopo l'evento |

Due conseguenze pratiche che vale la pena ricordare:

- **I POS non passano dalla cassa.** Il POS alimenta i **report**, non il contenuto fisico della cassa. Il contenuto si muove solo con i flussi `cash`.
- **Il saldo del visitatore è unico per evento**, non per cassa. Un rimborso dato dalla cassa 2 può rimborsare crediti caricati alla cassa 1: è lo stesso portafoglio.
- **Correggere un saldo non è incassare.** La correzione (accredito o addebito deciso dall'operatore, per esempio per un errore di caricamento) muove il portafoglio **senza toccare il contenuto della cassa né generare un incasso**: è registrata come aggiustamento, così i tre conti restano quadrati e la correzione resta spiegabile a chi legge il rendiconto.

---

## 9. Glossario

| Termine | Significato |
|---|---|
| **Evento** | La manifestazione, con la sua moneta, le sue regole e le sue scadenze |
| **Stand** | Il banco di un venditore; può partecipare a più eventi |
| **Numero stand** | Progressivo **per evento**: serve a mappa, menu e volantino |
| **Credito / token** | Moneta locale dell'evento (1 token = 1€ × tasso) |
| **Banco cambio** | Il punto in cui si caricano e rimborsano crediti |
| **Cassa** | Registro fisico di una postazione, con fondo e contenuto |
| **Fondo cassa** | Il denaro/crediti con cui si apre la cassa |
| **Contenuto** | Quanto c'è in cassa **dentro**, al netto del fondo |
| **Liquidazione** | La conversione dei crediti guadagnati dallo stand in euro |
| **POI** | Punto di interesse di un contest |
| **Cornice** | Bordo grafico applicato alle foto del photobooth |
| **Omaggio** | Ordine senza pagamento: conta nei prodotti, non nel fatturato |
| **Coupon** | Codice promozionale applicato in cassa: sconto, prodotto in omaggio o buono valore che accredita token. Le regole di validità le verifica il server |
| **Buono valore** | Coupon «value»: al riscatto accredita token sul portafoglio del cliente, senza passare da un ordine |
| **App locale** | La versione offline dell'app, installata nella postazione dell'evento: vende senza rete e si sincronizza col cloud al ritorno della connessione |
| **Master Cambio** | Il rendiconto unico di tutte le casse di cambio dell'evento: fondi, contenuti e transazioni per cassa |
| **Adesione** | Domanda di partecipazione di uno stand, con i propri stati |
| **Badge** | Riconoscimento che il visitatore si assegna da solo; nessuno lo concede e nessuno può premiare in base alla spesa |
| **Fuso orario dell'evento** | Da quale ora locale si misura l'evento; gli orari sono salvati in UTC e convertiti con questo |