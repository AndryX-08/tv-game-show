# Beat Strike

Gioco ritmico di TV Game Night per una persona con due Joy-Con della prima Nintendo Switch. Potete anche dividervi le due corsie. I punti e la combo sono condivisi.

## Avvio sul Mac

Dalla radice del progetto esegui `python3 -m http.server 8000 --bind 127.0.0.1` e apri [Beat Strike](http://127.0.0.1:8000/beat-strike/) in Chrome. Su GitHub Pages puoi entrare dalla scheda Beat Strike della home. Il gioco usa percorsi relativi e non richiede una build.

1. Abbina separatamente i due Joy-Con al Mac con Bluetooth. Chiudi altre app o demo che li stanno usando.
2. Scegli **Collega Joy-Con** e autorizza prima il sinistro e poi il destro. WebHID richiede un contesto sicuro, come HTTPS o localhost.
3. Tieni i controller fermi per circa mezzo secondo. Quando leggi **Pronto**, dai un colpo verso il basso, fermandoti in aria con i laccetti indossati. Se un gesto produce due colpi, abbassa la sensibilità.
4. Apri **Calibra** e segui la cassa per 12 battiti usando la stessa uscita audio della partita. La stima del ritardo include anche il tuo tempo di reazione.
5. Scegli la difficoltà e premi **Gioca**. Colpisci quando il quadrato raggiunge il centro del bersaglio. Azzurro a sinistra, rosa a destra. Per le note doppie usa entrambe le mani.

## Se le barre si muovono ma il contatore resta a zero

In **Gestisci Joy-Con** scegli **Impara gesto** per una mano. Tieni il controller fermo con il polso già alzato. Quando appare **Ora colpisci ↓**, dai un colpo in aria verso il basso come faresti in partita e fermati in basso. Aspetta **Pronto · gesto appreso** e verifica che il contatore salga di uno per ogni prova. Ripeti per l’altra mano. In partita puoi alzare il polso per caricare e scendere subito. Indossa i laccetti e non urtare oggetti.

La prova insegna al gioco la direzione e l’intensità della rotazione del polso, oppure regola le soglie di accelerazione per i gesti lineari. Il gesto viene appreso separatamente per mano e rimane solo in memoria fino a ricalibrazione o disconnessione. **Ricalibra sensori** azzera entrambi i profili e i contatori. **Calibra** nel menu regola invece la sincronizzazione audio.

## Comandi

- Colpo verso il basso del Joy-Con sinistro, tasto F o tocco a sinistra per la corsia azzurra.
- Colpo verso il basso del Joy-Con destro, tasto J o tocco a destra per la corsia rosa.
- Spazio o pulsanti più e meno per pausa e ripresa. Perdita del focus e disconnessione mettono il gioco in pausa.
- V spegne la vibrazione. Il feedback è facoltativo e disattivato all'avvio. Ogni impulso ha un arresto programmato dopo 45 ms. Congestione Bluetooth, una scheda sospesa o un distacco fisico possono impedire la consegna puntuale dello stop.

## Musica e punteggio

Neon Rush è un brano strumentale originale di 49 secondi generato con Sound a 120 BPM. Per una traccia personale scegli **Cambia brano**. Il file resta in memoria nel browser. Su tutte le tracce, incluse quelle con cambi di tempo, il gioco esamina l'intero segnale in passi di 5 ms, rileva gli attacchi in banda larga e nei bassi e stima il tempo locale in finestre sovrapposte di 6 secondi. I bersagli usano gli istanti degli accenti rilevati. La difficoltà regola la distanza minima tra colpi e le finestre di giudizio. Una linea di basso e una cassa possono essere confuse. Tempi dimezzati o raddoppiati, ritmi deboli e brani senza percussioni possono produrre stime incerte.

Il gioco usa il tempo di uscita di Web Audio anche dopo una pausa. Per compensare il ritardo Bluetooth o della TV, usa **Calibra**. Quando il Joy-Con è pronto, alterna la discesa e una breve frenata in aria. Non serve tenere la mano immobile tra due colpi. I pulsanti dorsali non generano punti.

Perfetto vale 100 punti e Bene 65. Ogni 8 colpi consecutivi il moltiplicatore sale fino a ×4. Una nota persa o un colpo fuori tempo azzera la combo. Il record di Neon Rush è locale per difficoltà. Quando avvii il gioco dalla home, i punti vengono sommati per intero all'account Firebase attivo alla partenza, anche anonimo. Il gioco aperto direttamente resta locale. La transazione aggiorna `users` e `leaderboard` e crea un evento immutabile in `scoreEvents` con ID per utente e partita. Il controllo si basa sulle regole in `firestore.rules`, che devono essere attive. Il pulsante di riprova riusa lo stesso ID. Attendi la conferma prima di uscire. Come negli altri giochi, il calcolo del punteggio avviene nel client e non offre verifica anti-cheat lato server.

## Sensore IR

Il gioco usa i pacchetti IMU 0x30. Il pannello controlla se il dispositivo destro dichiara il report HID 0x31 nel browser. Anche se compare, questo non garantisce di ricevere immagini o di poter stimare il battito. Il driver attuale non inizializza la modalità MCU della fotocamera e non raccoglie dati cardiaci.

## Driver e test

Il gioco include una copia locale di [joy-con-webhid 0.11.0](https://github.com/tomayac/joy-con-webhid/tree/103d33214f0e530019006ea81e696ae1552a1a5e). Esporta solo le due classi dei Joy-Con e apre esclusivamente i dispositivi selezionati. Il modulo di vibrazione è condiviso con la [demo corretta nel fork](https://github.com/AndryX-08/joy-con-webhid/commit/3e5e76d5b5f4c9cd9ef14ae03a5072ef34cffe54). Vedi [licenze](LICENSES.txt).

Con Node.js 24, dalla cartella del gioco esegui `node --test *.test.mjs`. I test simulano i pacchetti HID, tracce con ritmi diversi e transazioni Firestore. Il test di integrazione legge anche il file script.js nella radice del progetto. La sensibilità e il ritardo Bluetooth vanno verificati sull'hardware in uso.
