import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { packCatalog, unpackCatalog } from './core/catalog-codec.mjs';
import { writeCatalogAssets } from './core/catalog-assets.mjs';
import { loadPublishedData, publishedManifest } from './core/published-data.mjs';
import { publishedReference } from './core/scarti-memoria.mjs';
import { DatabaseSync } from 'node:sqlite';
import { dbLike } from './core/crm-db.mjs';
import { loadRegistri } from './core/registri.mjs';
import { saveBlob, loadBlob } from './core/registry-store.mjs';
import { parseSiteData } from './core/site-validation.mjs';

const data = { generatedAt: '2026-12-17T10:00:00Z', global: { ads: [] }, portals: [] };
const asset = '/catalog-00000000000000000000.json';
const manifest = { asset, datiOk: true, generatedAt: data.generatedAt };

await test('catalog round trip: strings, arrays, nested objects and independent copies', () => {
  const ad = { id: '1', descrizione: 'testo ripetuto '.repeat(100), nested: { x: 1 }, weird: '~r0', escape: '~~text', unicode: '<script>citta\u0300 🏠</script>' };
  const original = { ...data, global: { ads: [ad] }, portals: [{ id: 'p', ads: [structuredClone(ad)] }], arrays: [[1,2], [], ['~r0']], proto: JSON.parse('{"__proto__":{"test":true}}') };
  const packed = packCatalog(original), restored = unpackCatalog(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(restored, original);
  restored.global.ads[0].nested.x = 2;
  assert.equal(restored.portals[0].ads[0].nested.x, 1);
  assert.equal({}.test, undefined);
  assert.throws(() => unpackCatalog({version: 9}), /Catalogo/);
});

await test('real catalog: every field survives and transfer is smaller', () => {
  const original = parseSiteData(fs.readFileSync('site/data.js', 'utf8'));
  const packed = packCatalog(original);
  assert.deepEqual(unpackCatalog(packed), original);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(original).length);
});

await test('generated browser script works without fetch or server; filenames are stable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-catalog-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), '<script src="data.js?v=old"></script>');
    const first = writeCatalogAssets(dir, data);
    const second = writeCatalogAssets(dir, data);
    assert.deepEqual(second, first);
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    assert.ok(!html.includes('src="data.js'));
    const name = html.match(/src="([^"]+)"/)[1];
    const context = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(dir, name), 'utf8'), context);
    assert.deepEqual(JSON.parse(JSON.stringify(context.window.RADAR_DATA)), data);
    const changed = writeCatalogAssets(dir, {...data, generatedAt: '2026-12-17T11:00:00Z'});
    assert.notEqual(changed.asset, first.asset);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('radar-catalog-'));
    fs.rmSync(dir, {recursive:true, force:true});
  }
});

await test('Worker: status only reads manifest, concurrent callers share one catalog load', async () => {
  const calls = [];
  const env = {ASSETS: {fetch: async (req) => {
    calls.push(new URL(req.url).pathname);
    return Response.json(calls.at(-1) === '/catalog-manifest.json' ? manifest : packCatalog(data));
  }}};
  await publishedManifest(env);
  assert.deepEqual(calls, ['/catalog-manifest.json']);
  const [a,b] = await Promise.all([loadPublishedData(env), loadPublishedData(env)]);
  assert.strictEqual(a,b); assert.deepEqual(a,data);
  assert.deepEqual(calls, ['/catalog-manifest.json', asset]);
});

await test('Worker: failed asset load is retried and unavailable assets fail closed', async () => {
  let fail = true;
  const env = {ASSETS: {fetch: async (req) => new URL(req.url).pathname === '/catalog-manifest.json'
    ? Response.json(manifest) : fail ? new Response('', {status:503}) : Response.json(packCatalog(data))}};
  await assert.rejects(loadPublishedData(env), /503/);
  fail=false;
  assert.deepEqual(await loadPublishedData(env), data);
  await assert.rejects(loadPublishedData({}), /ASSETS/);
  assert.equal(await publishedReference(['p:1'], '', () => loadPublishedData({})), null);
});

await test('checkpoint preserves new detail immediately, final save recalculates the entire pool', async () => {
  const src=fs.readFileSync('core/runner.mjs','utf8');
  const begin=src.indexOf('  const save = async '), end=src.indexOf("  process.on('SIGINT'",begin);
  const ads=[{id:'old'}]; let flips=0, contents;
  const context={ads,jsonPath:'ads.json',detectAffitto:()=>false,correggiPrezzoDaTesto:()=>{},marcaSottoPrezzo:()=>{},marcaPrezzoSpesaDaTesto:()=>{},
    profileAd:(a)=>{a.profiled=(a.profiled||0)+1;},runFlip:async (pool)=>{flips++;pool.forEach(a=>a.flip='final');},
    fs:{writeFileSync:(file,text)=>{assert.equal(file,'ads.json.tmp');contents=JSON.parse(text);},renameSync:(a,b)=>{assert.equal(a,'ads.json.tmp');assert.equal(b,'ads.json');}}};
  vm.runInNewContext(src.slice(begin,end)+'globalThis.save=save;',context);
  const fresh={id:'new'};ads.push(fresh);
  await context.save([fresh]);
  assert.equal(flips,0); assert.equal(ads[0].profiled,undefined); assert.equal(contents[1].profiled,1);
  await context.save();
  assert.equal(flips,1); assert.equal(contents.length,2); assert.ok(contents.every(a=>a.flip==='final'));
});

await test('pagination: boundaries, shrinking results and empty list do not drop records', () => {
  const src=fs.readFileSync('site-src/app.js','utf8');
  const begin=src.indexOf('  function paginateRows('), end=src.indexOf('  function tableWindow(',begin);
  const context={TABLE_PAGE_SIZE:100};vm.runInNewContext(src.slice(begin,end)+'globalThis.paginate=paginateRows;',context);
  const rows=Array.from({length:235},(_,i)=>i), out=[];
  for(let page=0;page<3;page++) out.push(...context.paginate(rows,page).rows);
  assert.deepEqual(out,rows);
  assert.equal(context.paginate(rows,99).page,2);
  assert.equal(context.paginate([],2).page,0);
  assert.equal(context.paginate(rows.slice(0,20),2).rows.length,20);
});

await test('catalog preserves JSON serialization semantics', () => {
  const value = { missing: undefined, when: new Date('2026-12-17T10:00:00Z'), numbers: [NaN, Infinity, undefined] };
  assert.deepEqual(unpackCatalog(packCatalog(value)), JSON.parse(JSON.stringify(value)));
});

await test('D1 registries use one query and preserve order and malformed-row handling', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(fs.readFileSync('migrations/0007_registry.sql','utf8'));
    const db = dbLike(sqlite);
    for (const [store, key, value] of [['vision','p:1','{"ok":true}'], ['vision','broken','invalid'], ['decision','q:1','{"score":3}']]) {
      sqlite.prepare('INSERT INTO registry VALUES (?,?,?,1)').run(store,key,value);
    }
    let queries=0;
    const counted = { prepare(sql) { queries++; return db.prepare(sql); } };
    assert.deepEqual(await loadRegistri(['decision','vision'],{db:counted}), [{'q:1':{score:3}}, {'p:1':{ok:true}}]);
    assert.equal(queries,1);
    await assert.rejects(loadRegistri(['unknown'],{db:counted}), /ignoto/);
    assert.deepEqual(await loadRegistri([],{db:counted}), []);
    assert.equal(queries,1);
  } finally { sqlite.close(); }
});

await test('unchanged blob chunks cause zero database writes; changed values and shrinking still work', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(fs.readFileSync('migrations/0007_registry.sql','utf8'));
    const db=dbLike(sqlite), value={data:'x'.repeat(100000)};
    await saveBlob(db,'test',value,1);
    const before=sqlite.prepare('SELECT total_changes() AS n').get().n;
    await saveBlob(db,'test',value,2);
    assert.equal(sqlite.prepare('SELECT total_changes() AS n').get().n,before);
    await saveBlob(db,'test',{data:'short'},3);
    assert.deepEqual(await loadBlob(db,'test'),{data:'short'});
  }finally{sqlite.close();}
});

await test('Worker observes a new deployment after manifest cache expires', async () => {
  const clock=Date.now; let now=100; Date.now=()=>now;
  try {
    let latest=manifest; const newer={...data, generatedAt:'2026-12-17T11:00:00Z'};
    const env={ASSETS:{fetch:async(req)=>{
      const p=new URL(req.url).pathname;
      return Response.json(p==='/catalog-manifest.json'?latest:packCatalog(p===asset?data:newer));
    }}};
    assert.deepEqual(await loadPublishedData(env),data);
    latest={...manifest,asset:'/catalog-11111111111111111111.json'}; now+=30001;
    assert.deepEqual(await loadPublishedData(env),newer);
  }finally{Date.now=clock;}
});
