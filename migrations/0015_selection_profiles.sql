-- ---------------------------------------------------------------------------
-- D64: profili autonomi di selezione (radar + sito).
--
-- Un profilo è un'area indipendente del sito con la propria maschera di
-- parametri, il proprio archivio di output/media (profiles/<id>/... su disco)
-- e il proprio comando di run locale. I quattro profili di base (big, sma,
-- mic, colline) sono qui come seed: i DEFAULT autorevoli vivono in
-- core/profiles-defaults.mjs e test-profiles.mjs verifica che il seed
-- coincida (anti-disallineamento).
--
-- `params_json` contiene i parametri di SELEZIONE (soglie del valutatore) e
-- di RACCOLTA (`collect`: filtri iniettati negli adapter): vedi
-- core/profiles.mjs validateProfileParams per schema e limiti.
-- `status` = 'deleted' è la cancellazione logica (annunci e media restano su
-- disco finché l'operatore non esegue il purge locale: il Worker non vede il
-- filesystem della macchina del radar).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS selection_profiles (
  id          TEXT PRIMARY KEY,               -- slug: big, sma, mic, colline, custom-...
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,                  -- 'vendita' | 'colli'
  params_json TEXT NOT NULL,                  -- JSON dei parametri (selezione + collect)
  built_in    INTEGER NOT NULL DEFAULT 0,     -- 1 = profilo di base (D64)
  status      TEXT NOT NULL DEFAULT 'active', -- 'active' | 'deleted'
  created_at  INTEGER NOT NULL,               -- epoch ms
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_selection_profiles_status ON selection_profiles (status);

INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at)
VALUES ('big', 'Split BIG', 'vendita', '{"family":"big","maxPrezzo":170000,"minCamere":2,"maxCamere":null,"minLocali":2,"minSuperficie":45,"bilocaliRule":true,"maxKm":3,"minPoi":25,"collect":{"maxPrice":170000,"minAreaSqm":20}}', 1, 'active', 1766102400000, 1766102400000);

INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at)
VALUES ('sma', 'Split SMA', 'vendita', '{"family":"sma","maxPrezzo":150000,"minCamere":1,"maxCamere":1,"minLocali":1,"minSuperficie":45,"bilocaliRule":false,"maxKm":3,"minPoi":25,"collect":{"maxPrice":170000,"minAreaSqm":20}}', 1, 'active', 1766102400000, 1766102400000);

INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at)
VALUES ('mic', 'Split MIC', 'vendita', '{"family":"mic","maxPrezzo":130000,"minCamere":0,"maxCamere":0,"minLocali":1,"minSuperficie":20,"bilocaliRule":false,"maxKm":3,"minPoi":25,"collect":{"maxPrice":170000,"minAreaSqm":20}}', 1, 'active', 1766102400000, 1766102400000);

INSERT OR IGNORE INTO selection_profiles (id, name, kind, params_json, built_in, status, created_at, updated_at)
VALUES ('colline', 'Colline BO/MO', 'colli', '{"prezzoMax":40000,"prezzoTarget":25000,"mqMin":40,"minPoi":15,"quotaMin":600,"climaDeltaMin":5,"comuni":["sasso-marconi","zola-predosa","casalecchio-di-reno","monte-san-pietro","valsamoggia","pianoro","monzuno","marzabotto","ozzano-dell-emilia","monterenzio","loiano","monghidoro","san-benedetto-val-di-sambro","castiglione-dei-pepoli","vergato","castel-di-casio","castelnuovo-rangone","castelvetro-di-modena","spilamberto","vignola","marano-sul-panaro","guiglia","zocca","montese","serramazzoni","pavullo-nel-frignano","lama-mocogno","polinago"],"collect":{"maxPrice":40000,"minAreaSqm":40}}', 1, 'active', 1766102400000, 1766102400000);
