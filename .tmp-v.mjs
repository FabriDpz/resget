const BASE='http://127.0.0.1:8789';
const login=await fetch(`${BASE}/__login`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'password=iolasotuno',redirect:'manual'});
const cookies=(login.headers.getSetCookie?.()||[]).map(raw=>{const [pair]=raw.split(';');const eq=pair.indexOf('=');return `${pair.slice(0,eq).trim()}=${pair.slice(eq+1).trim()}`;}).join('; ');
const p=await (await fetch(`${BASE}/api/pipeline`,{headers:{Cookie:cookies}})).json();
const rows=Object.values(p.pipeline||{});
console.log('pipeline rows', rows.length);
for (const r of rows.slice(0,10)) console.log(JSON.stringify({k:r.key||r.chiave||r.id,fase:r.fase,chi:r.chi,titolo:(r.titolo||'').slice(0,40)}));
