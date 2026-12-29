# Note del Supervisore
_(Le note vanno analizzate e per ognuna va presa una decisione: implementazione e registrazione immediata in CHANGELOG o spostamento nei TODO)_
_(Ogni nota inizia con la priorità assegnata dal supervisore in parentesi quadra)_

- [Alta] non è stato risolto il bug del confronto eventi. viene considerato SOLO l'evento corrente e gli altri mostrano tutti 0. se confronto eventi diversi dall'evento corrente, ottengo una pagina con tutti 0, mentre se utilizzo l'evento corrente vedo solo i dati di quell'evento. solo le date degli eventi e i nomi sono corretti, mentre per gli eventi non attivi ottengo sempre 0
- [Bassa] nel dropdown di selezione degli eventi (eventi attivi, confronto eventi) ordinare gli eventi per nome 
- [Bassa] l'applicazione potrebbe non gestire tutti gli stand di evento, quindi nella stima dei visitatori di dovrebbe poter impostare il numero totale di stand sul quale calcolare la stima dei visitatori, in maniera da ponderare mediamente una stima basata sugli stand gestiti e proiettata verso il numero di stand impostati (per la previsione, se uno stand ha 0 ordini va considerato come stand aggiuntivo non gestito)
- [Bassa] aggiungere un pulsante che manda a tutto schermo la pagina di slideshow e la pagina di pubblicità TV, perché su tablet non esiste l'opzione di visualizzazione a schermo intero