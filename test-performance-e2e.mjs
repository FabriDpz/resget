import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
import test from 'node:test'; import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { parseSiteData } from './core/site-validation.mjs';
import { packCatalog, unpackCatalog } from './core/catalog-codec.mjs';
const root=import.meta.dirname;
const data=parseSiteData(fs.readFileSync('site/data.js','utf8'));
// More than two pages of known eligible ads; no real API or external service.
const seed=data.global.ads.find(a=>a.comune==='Bologna' && a.esito==='Selezionato');
assert.ok(seed);
const ads=Array.from({length:235},(_,i)=>({...structuredClone(seed), id:'perf-'+i, titolo:'Annuncio prestazioni '+String(i).padStart(3,'0'), fonti:[], url:'https://example.test/'+i}));
const fixture={...data,global:{...data.global,ads},portals:[{id:seed.portale,name:'Test',active:true,ads}],colli:null,leadAffitti:[],opportunitaAffitti:[],novita:null};
const script='window.RADAR_DATA=('+unpackCatalog.toString()+')('+JSON.stringify(packCatalog(fixture))+');';
const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname;
  if(/^\/(?:data|catalog-[a-f0-9]+)\.js$/.test(name)){res.setHeader('Content-Type','text/javascript');return res.end(script);}
  const file=path.resolve(root,'site',name==='/'?'index.html':name.slice(1));
  if(!file.startsWith(path.resolve(root,'site')+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true});
try {
  for(const mobile of [false,true]) await test('pagination, full selection, CSV, search and deep link '+(mobile?'mobile':'desktop'),async()=>{
    const context=await browser.newContext(mobile?{...devices['Pixel 7']}:{viewport:{width:1440,height:1000}}); const page=await context.newPage();
    page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    await page.route('**/api/**',route=>{
      const p=new URL(route.request().url()).pathname;
      const json=p==='/api/marks'?{ok:true,registri:{scarto:{},preferito:{},visitato:{},accettato:{}}}:p==='/api/pipeline'?{ok:true,pipeline:{}}:{enabled:false};
      return route.fulfill({contentType:'application/json',body:JSON.stringify(json)});
    });
    try {
      await page.goto(base+'/#/global/tutti');await page.waitForSelector('#tbl tbody tr.row');
      assert.equal(await page.locator('#tbl tbody tr.row').count(),100);
      assert.match(await page.locator('#table-pagination').innerText(),/di 235/);
      const first=await page.locator('#tbl tbody tr.row').first().getAttribute('data-id');
      await page.locator('#sel-all').check();
      await page.locator('#table-pagination [data-page="1"]').click();
      assert.equal(await page.locator('#tbl tbody tr.row').count(),100);
      const second=await page.locator('#tbl tbody tr.row').first().getAttribute('data-id');assert.notEqual(first,second);
      assert.equal(await page.locator('#tbl tbody tr.row input[data-sel]:checked').count(),100);
      const download=page.waitForEvent('download');await page.locator('#btn-csv').click();
      const file=await (await download).path();const csv=fs.readFileSync(file,'utf8');
      assert.equal(csv.trim().split(/\r?\n/).length,236,'CSV exports the full selection across pages');
      await page.goto(base+'/#/global/tutti?open='+encodeURIComponent(second));
      await page.waitForSelector('#tbl tbody tr.detail');
      assert.equal(await page.locator('#tbl tbody tr.row[data-id="'+second+'"]').count(),1);
      assert.match(await page.locator('#table-pagination').innerText(),/Pagina 2/);
      await page.locator('#q').fill('prestazioni 234');
      await page.waitForTimeout(300);
      assert.equal(await page.locator('#tbl tbody tr.row').count(),1);
      assert.equal(await page.locator('#table-pagination').isVisible(),false);
      await page.locator('#q').fill('');await page.waitForTimeout(300);
      assert.equal(await page.locator('#tbl tbody tr.row').count(),100);
      assert.deepEqual(errors,[]);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
      assert.equal(overflow,false,'no horizontal page overflow');
    } finally {await context.close();}
  });
  await test('standalone file:// dashboard loads the compact catalog',async()=>{
    const page=await browser.newPage();try{
      await page.route('http://**/*',r=>r.abort());await page.route('https://**/*',r=>r.abort());
      await page.goto(new URL('./site/index.html',import.meta.url).href);
      await page.waitForSelector('#boot-loader',{state:'detached'});
      assert.equal(await page.evaluate(()=>window.RADAR_DATA.global.ads.length),data.global.ads.length);
    }finally{await page.close();}
  });
} finally {await browser.close();await new Promise(r=>server.close(r));}
