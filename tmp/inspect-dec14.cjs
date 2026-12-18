const x=require('xlsx');const w=x.readFile('C:/Users/pc/Downloads/2026- December (1).xlsx');
for(const n of ['Graph-Shop','Graph-Online']){const s=w.Sheets[n];console.log(n);for(let r=5;r<=9;r++)console.log(r,Array.from({length:14},(_,c)=>{const a=x.utils.encode_cell({r:r-1,c});const v=s[a];return v?`${a}=${v.v}${v.f?' FORMULA '+v.f:''}`:''}).filter(Boolean).join(' | '));}
const s=w.Sheets['order-invoice-last-90 (73)'];console.log('helpers',Object.entries(s).filter(([k,v])=>['I2','J2','K2','AD2'].includes(k)));
const rows=x.utils.sheet_to_json(s,{raw:false});let dates={};for(const r of rows)dates[r.INVOICE_DATE]=(dates[r.INVOICE_DATE]||0)+1;console.log('DATES',JSON.stringify(dates));console.log('STATUS', [...new Set(rows.map(r=>r.STATUS))]);
console.log('SHEETS',w.SheetNames);
