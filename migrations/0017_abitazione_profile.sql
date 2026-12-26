-- ---------------------------------------------------------------------------
-- Profilo built-in ABITAZIONE (Pianoro): seed D1 coerente con
-- core/profiles-defaults.mjs (DEFAULT_PROFILES id 'abitazione').
-- test-profiles.mjs verifica anti-disallineamento tra seed e DEFAULT.
-- ---------------------------------------------------------------------------

INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at)
VALUES ('abitazione', 'ABITAZIONE', 'vendita', '{"prezzoMin":0,"camereEsatte":null,"condizione":"default","comuni":["pianoro"],"escludiSeminterrati":true,"escludiPianiAltiSenzaAscensore":true,"escludiLocati":true,"escludiAste":true,"escludiNudaProprieta":true,"escludiQuoteParziali":true,"family":"abitazione","maxPrezzo":400000,"minCamere":3,"maxCamere":null,"minLocali":3,"minSuperficie":80,"bilocaliRule":false,"maxKm":3,"minPoi":25,"minBagni":2,"stazioneMaxM":500,"busMaxM":500,"giardinoMinMq":200,"corteMinMq":200,"pianoUnico":true,"camereFinestrate":true,"bagniFinestrati":true,"garageRichiesto":true,"cantinaRichiesta":true,"soggiornoCucinaSeparati":true,"terrazzoPanoramicoOpzionale":true,"collect":{"maxPrice":400000,"minAreaSqm":20}}', 1, 'active', 1766707200000, 1766707200000);
