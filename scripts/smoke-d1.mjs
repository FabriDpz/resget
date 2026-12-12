// Smoke del trasporto reale core/d1-api.mjs contro D1 dev (nessun dato reale).
//   node scripts/smoke-d1.mjs
import { d1Client } from '../core/d1-api.mjs';
import { kvStore, saveBlob, loadBlob } from '../core/registry-store.mjs';

const db = d1Client('dev');
const s = kvStore(db, '_smoke');
await s.load();
s.set('chiave:1', { ora: new Date().toISOString(), testo: "l'apice e l'accento à" });
await s.flush();
const s2 = kvStore(db, '_smoke');
const data = await s2.load();
if (!data['chiave:1']?.ora) throw new Error('KV round-trip remoto fallito');
await saveBlob(db, '_smoke_blob', { pad: 'x'.repeat(300 * 1024) });
const back = await loadBlob(db, '_smoke_blob');
if (back?.pad?.length !== 300 * 1024) throw new Error('blob round-trip remoto fallito');
await db.prepare("DELETE FROM registry WHERE store = '_smoke'").bind().run();
await db.prepare("DELETE FROM blobs WHERE store = '_smoke_blob'").bind().run();
console.log('SMOKE D1 OK (KV + blob chunked su dev, cleanup fatto)');