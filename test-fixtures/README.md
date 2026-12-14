Campioni versionati per regressioni offline. Nessun aggiornamento automatico.

quality.json: 67 record flatsearch del 15/11/2026, il caso nuda proprieta del
16/11/2026, quattro casi Subito del 23/11/2026 e il caso camere discordanti
Idealista del 16/11/2026. Mantiene descrizioni e input delle regole; omette foto,
planimetrie, contatti strutturati e stime finanziarie calcolate.

replay.json: snapshot fissato il 14/12/2026, 16 record per ciascuno degli otto
portali. Campiona esiti diversi BIG/SMA/MIC, poi completa in ordine di fonte.
Le descrizioni complete servono ai controlli del parsing: non accorciarle senza
verificare che i casi riproducano ancora lo stesso comportamento.

Per nuovi difetti aggiungere casi minimi espliciti e verifiche del risultato
atteso. Non rigenerare questi file dall'ultimo output durante i test.

dup-fonti.json: caso Via delle Fonti 22, Idealista 37775451 e cinque copie gia
raggruppate su altri portali, snapshot del 14/12/2026. Campione ridotto ai campi
di confronto; serve a mantenere coerenti dettaglio, gruppi e ricerca per titolo.
