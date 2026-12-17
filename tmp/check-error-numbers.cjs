const fs=require('fs'), ts=require('typescript'), XLSX=require('xlsx');
const m={exports:{}}; new Function('exports','module',ts.transpileModule(fs.readFileSync('lib/reports/error-numbers.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(m.exports,m);
const wb=XLSX.readFile('C:/Users/pc/Downloads/2026- December (1).xlsx');
const data=XLSX.utils.sheet_to_json(wb.Sheets['order-invoice-last-90 (73)'],{header:1,raw:false});
console.log(JSON.stringify(data.slice(0,2)));
fs.writeFileSync('tmp/error-numbers-source.json',JSON.stringify(data));
const assert=require('assert/strict');
const rows=data.slice(1).map((r,i)=> {const [month,day,year]=(r[17]||'').split('/');return {id:String(i),invoice:r[0]||'',erpInvoice:r[1]||'',date:`20${year}-${month?.padStart(2,'0')}-${day?.padStart(2,'0')}`,customerPhone:r[6]||'',shippingPhone:r[7]||'',warehouse:r[28]||'',merchant:r[19]||'',pos:r[42]==='1',status:r[21]||''}});
const report=m.exports.buildErrorNumbersReport(rows,'2026-12-01','2026-12-15');
assert.equal(report.total,138);
assert.deepEqual(report.rows.at(-1).counts,[11,3,12,7,13,10,18,2,6,13,7,10,15,10,1]);
assert.deepEqual(report.rows.filter(r=>r.level==='phone').map(r=>[r.label,r.total]),[['123455555',126],['123456789',12]]);
const pivot=XLSX.utils.sheet_to_json(wb.Sheets['Error Number'],{header:1,raw:true});
const expected=pivot.slice(8,23).filter(r=>r[0]!=null).map(r=>({label:String(r[0]).trim(),counts:Array.from({length:15},(_,i)=>Number(r[i+1]||0)),total:Number(r[16])}));
for(const e of expected){const actual=report.rows.find(r=>r.label===e.label && r.total===e.total && JSON.stringify(r.counts)===JSON.stringify(e.counts));assert.ok(actual,JSON.stringify(e));}
console.log('PASS: 138 invoices, 15 daily totals, both phone totals and '+expected.length+' pivot rows match the workbook.');
