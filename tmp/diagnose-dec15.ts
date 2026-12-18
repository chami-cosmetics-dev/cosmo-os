import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
async function main(){
config({path:'.env',quiet:true});
// Every query in this diagnostic is read-only. Do not start the app or run sync jobs.
const { prisma }=await import('../lib/prisma');
try {
const locations=await prisma.companyLocation.findMany({where:{name:{equals:'Cosmetics.lk',mode:'insensitive'}},select:{companyId:true}});
const ids=[...new Set(locations.map(x=>x.companyId))];if(ids.length!==1)throw new Error('Expected exactly one Cosmo company');
const orderRows: unknown[] = [], contactRows: unknown[] = [];
const originalOrders=prisma.order.findMany.bind(prisma.order); const originalContacts=prisma.contactMaster.findMany.bind(prisma.contactMaster);
(prisma.order as any).findMany=async(args:any)=>{const rows=await originalOrders(args);orderRows.push(...rows);return rows;};
(prisma.contactMaster as any).findMany=async(args:any)=>{const rows=await originalContacts(args);contactRows.push(...rows);return rows;};
const {loadErrorNumbersReport}=await import('../lib/reports/error-numbers-data');
const report=await loadErrorNumbersReport(ids[0],'2026-12-01','2026-12-15',['123455555','123456780','123456789']);
fs.writeFileSync(path.join(process.env.TEMP!,'cosmo-dec15-report.json'),JSON.stringify(report));
fs.writeFileSync(path.join(process.env.TEMP!,'cosmo-dec15-trace.json'),JSON.stringify({orderRows,contactRows}));
console.log(JSON.stringify({errorTotal:report.total,outlet:report.outletCustomers,online:report.onlineCustomers}));
}finally{await prisma.$disconnect();}}
main().catch(e=>{console.error(e.message);process.exitCode=1});


