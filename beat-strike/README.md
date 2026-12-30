# Beat Strike

Gioco ritmico di TV Game Night per una persona con due Joy-Con della prima Nintendo Switch. Potete anche dividervi le due corsie. I punti e la combo sono condivisi.

## Avvio sul Mac

Dalla radice del progetto esegui `python3 -m http.server 8000 --bind 127.0.0.1` e apri [Beat Strike](http://127.0.0.1:8000/beat-strike/) in Chrome. Su GitHub Pages puoi entrare dalla scheda Beat Strike della home. Il gioco usa percorsi relativi e non richiede una build.

1. Abbina separatamente i due Joy-Con al Mac con Bluetooth. Chiudi altre app o demo che li stanno usando.
2. Scegli **Collega Joy-Con** e autorizza prima il sinistro e poi il destro. WebHID richiede un contesto sicuro, come HTTPS o localhost.
3. Tieni i controller fermi per circa mezzo secondo. Quando leggi **Pronto**, prova alcuni colpi in aria con i laccetti indossati. Se un gesto produce due colpi, abbassa la sensibilità.
4. Apri **Calibra** e segui la cassa per 12 battiti usando la stessa uscita audio della partita. La stima del ritardo include anche il tuo tempo di reazione.
5. Scegli la difficoltà e premi **Gioca**. Colpisci quando il quadrato raggiunge il centro del bersaglio. Azzurro a sinistra, rosa a destra. Per le note doppie usa entrambe le mani.

## Comandi

- Movimento, ZL o L, tasto F o tocco a sinistra per la corsia azzurra.
- Movimento, ZR o R, tasto J o tocco a destra per la corsia rosa.
- Spazio o pulsanti più e meno per pausa e ripresa. Perdita del focus e disconnessione mettono il gioco in pausa.
- V spegne la vibrazione. Il feedback è facoltativo e disattivato all'avvio. Ogni impulso ha un arresto programmato dopo 45 ms. Congestione Bluetooth, una scheda sospesa o un distacco fisico possono impedire la consegna puntuale dello stop.

## Musica e punteggio

Neon Rush è un brano strumentale originale di 49 secondi generato con Sound a 120 BPM. Per una traccia personale scegli **Cambia brano**. Il browser stima BPM e primo battito, entrambi modificabili. L'analisi funziona meglio con tempo costante. Il file resta in memoria nel browser.

Perfetto vale 100 punti e Bene 65. Ogni 8 colpi consecutivi il moltiplicatore sale fino a ×4. Una nota persa o un colpo fuori tempo azzera la combo. Il record di Neon Rush è locale per difficoltà. I punti arcade non modificano la classifica Firebase.

## Driver e test

Il gioco include una copia locale di [joy-con-webhid 0.11.0](https://github.com/tomayac/joy-con-webhid/tree/103d33214f0e530019006ea81e696ae1552a1a5e). Esporta solo le due classi dei Joy-Con e apre esclusivamente i dispositivi selezionati. Il modulo di vibrazione è condiviso con la [demo corretta nel fork](https://github.com/AndryX-08/joy-con-webhid/commit/3e5e76d5b5f4c9cd9ef14ae03a5072ef34cffe54). Vedi [licenze](LICENSES.txt).

Con Node.js 24, dalla cartella del gioco esegui `node --test beat.test.mjs`. I test simulano i pacchetti HID. La sensibilità e il ritardo Bluetooth vanno verificati sull'hardware in uso.
