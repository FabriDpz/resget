-- ---------------------------------------------------------------------------
-- 2026-12-13: FLIP STALE rimosso. Lo storico prezzi su D1 (`prezzi_storico`)
-- serviva solo ai ribassi osservati del vecchio punteggio STALE e al grafico
-- prezzi del dettaglio: entrambi eliminati insieme alla funzionalità.
-- La tabella `registry` resta (KV condiviso dagli altri store); qui si
-- cancellano solo le righe dello store non più letto né scritto.
-- Idempotente: rieseguirlo su un DB già ripulito non fa nulla.
-- ---------------------------------------------------------------------------

DELETE FROM registry WHERE store = 'prezzi_storico';
-- Anche le copie di sicurezza dello stesso store (snapshot Admin del 13/12):
-- sarebbero l'unico residuo di una funzionalità che non legge più nessuno.
DELETE FROM registry WHERE store LIKE 'prezzi_storico_snap_%';