const fs=require('fs');
const t=fs.readFileSync('site/data.js','utf8');
const i=t.indexOf('"profiles"');
console.log('idx',i);
console.log(t.slice(i,i+300));
console.log('profileRuns', t.indexOf('profileRuns'));
