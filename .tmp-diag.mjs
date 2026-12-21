const BASE='http://127.0.0.1:8789';
const r = await fetch(BASE+'/__login',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'password=iolasotuno',redirect:'manual'});
const cookies=(r.headers.getSetCookie?.()||[]).map(raw=>{const [p]=raw.split(';');const i=p.indexOf('=');return p.slice(0,i).trim()+'='+p.slice(i+1).trim();}).join('; ');

const { chromium } = await import('playwright');
const b = await chromium.launch();
const ctx = await b.newContext();
const cks = cookies.split('; ').map(p=>{const i=p.indexOf('=');return {name:p.slice(0,i),value:p.slice(i+1),url:BASE};});
await ctx.addCookies(cks);
const page = await ctx.newPage();
const reqs=[];
page.on('response', (res)=>{ if(res.url().includes('/api/pipeline')) reqs.push(res.status()+' '+res.request().method()+' '+(res.request().postData()||'').slice(0,180)); });
await page.goto(BASE+'/', {waitUntil:'load', timeout:180000});
await page.waitForSelector('#portal-nav .nav-item',{timeout:90000});
await page.evaluate(()=>{location.hash='#/global/tutti';});
await page.waitForSelector('#tbl tbody tr.row',{timeout:90000});
await page.waitForTimeout(400);

// read total from pagination
const tot = await page.evaluate(()=>{
  const pag = document.querySelector('#table-pagination')?.textContent||'';
  const cnt = document.querySelector('#count')?.textContent||'';
  const rows = document.querySelectorAll('#tbl tbody tr.row').length;
  return {rows, pag, cnt: cnt.slice(0,120)};
});
console.log('PRIMA', JSON.stringify(tot));

const visId = await page.locator('#tbl tbody tr.row .visita-btn').first().getAttribute('data-visita');
await page.locator('#tbl tbody tr.row .visita-btn').first().click();
await page.waitForSelector('#conf-modal:not(.hidden) [data-conf-scelta]',{timeout:15000});
await page.locator('#conf-modal [data-conf-scelta="ok"]').click();
await page.waitForTimeout(600);
const dopo1 = await page.evaluate(()=>{
  const pag = document.querySelector('#table-pagination')?.textContent||'';
  const cnt = document.querySelector('#count')?.textContent||'';
  const rows = document.querySelectorAll('#tbl tbody tr.row').length;
  return {rows, pag, cnt: cnt.slice(0,120)};
});
console.log('DOPO HOME', JSON.stringify(dopo1), 'visId', visId);

await page.evaluate(()=>{location.hash='#/global/pipeline';});
await page.waitForSelector('#tbl tbody tr.row',{timeout:90000});
await page.waitForTimeout(500);
const pipeState = await page.evaluate(()=>({
  righe: Array.from(document.querySelectorAll('#tbl tbody tr.row')).map(tr=>({id:tr.dataset.id, cells:Array.from(tr.querySelectorAll('td')).slice(0,4).map(td=>td.textContent.trim().slice(0,30))})).slice(0,12),
  count: document.querySelector('#count')?.textContent?.slice(0,200),
  pag: document.querySelector('#table-pagination')?.textContent||'',
}));
console.log('PIPELINE', JSON.stringify(pipeState,null,1).slice(0,2500));
console.log('REQS', reqs.join('\n'));
await b.close();
