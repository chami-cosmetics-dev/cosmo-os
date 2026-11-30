import { NextRequest, NextResponse } from 'next/server';
import { INVENTORY_AGEING_DAILY_KEY } from '@/lib/email-templates/catalog';
import { runInventoryAgeingDailyEmail } from '@/lib/inventory-ageing/email';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : process.env.NODE_ENV === 'production') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const requestedCompanyId = request.nextUrl.searchParams.get('companyId')?.trim();
  const companies = requestedCompanyId ? [{ companyId: requestedCompanyId }] : await prisma.emailTemplate.findMany({ where: { key: INVENTORY_AGEING_DAILY_KEY, recipients: { not: '' } }, select: { companyId: true }, distinct: ['companyId'] });
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  const reportDate = `${parts.year}-${parts.month}-${parts.day}`;
  const results = [];
  for (const company of companies) {
    try { results.push(await runInventoryAgeingDailyEmail({ companyId: company.companyId, reportDate, preview: request.nextUrl.searchParams.get('preview') === '1' })); }
    catch (error) { results.push({ companyId: company.companyId, status: 'failed' as const, error: error instanceof Error ? error.message : String(error) }); }
  }
  return NextResponse.json({ ok: results.every((row) => row.status !== 'failed'), reportDate, results });
}
