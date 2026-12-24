# Note del Supervisore
_(Le note vanno analizzate e per ognuna va presa una decisione: implementazione e registrazione immediata in CHANGELOG o spostamento nei TODO)_
_(Ogni nota inizia con la priorità assegnata dal supervisore in parentesi quadra)_

[Alta] Gestione ruoli: si parte dall'elenco degli utenti e per ogni utente ci sono i ruoli assegnati e quelli assegnabili (modificabili in place da admin di evento o di piattaforma - admin di evento assegna i ruoli su uno specifico evento admin di piattaforma assegna solo ruoli di admin di evento)
[Sicurezza Alta] Solo l'amministratore di uno stand può vedere le informazioni relative al proprio stand (nemmeno l'event admin: occorre un ruolo dedicato). Event admin può vedere i dati aggregati della manifestazione (compreso i fatturati dei diversi stand).
[Bassa] La PWA presenta ancora la vecchia icona svg anziché la nuova
[Alta] Non esiste più la possibilità di gestire i POI di un evento: aggiungiamo una voce al menu di gestione per la gestione completa dei POI collegati all'evento attivo
[Alta] nella home page occorre dare più importanza al blog e agli eventi, piuttosto che alla piattaforma
    - la parte pubblica dovrebbe essere orientata ad una UX migliore con un enhancemente della UI verso stili liquid/glass massimamente responsive.
[Media] le notizie del blog devono prevedere opzionalmente data di pubblicazione (se assente viene pubblicata subito) e data di scadenza (se assente, la notizia viene mostrata sempre tra le notizie del blog, altrimenti viene mostrata solo nello storico -> prevedere pagina di ricerca nel blog)
