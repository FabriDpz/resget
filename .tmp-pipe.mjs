const BASE='http://127.0.0.1:8789';
const r = await fetch(BASE+'/__login',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'password=iolasotuno',redirect:'manual'});
const cookies=(r.headers.getSetCookie?.()||[]).map(raw=>{const [p]=raw.split(';');const i=p.indexOf('=');return p.slice(0,i).trim()+'='+p.slice(i+1).trim();}).join('; ');
const p = await (await fetch(BASE+'/api/pipeline',{headers:{Cookie:cookies}})).json();
for (const [k,v] of Object.entries(p.pipeline||{})) {
  if (v.fase!=='selezionato') console.log(k, JSON.stringify(v));
}
