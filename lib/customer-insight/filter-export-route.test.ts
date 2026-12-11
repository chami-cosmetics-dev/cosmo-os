import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const filter = vi.hoisted(() => vi.fn());
vi.mock('@/lib/customer-insight/filters', () => ({ filterAllocatedContacts: filter }));
vi.mock('@/lib/customer-insight/allocation-summary', () => ({ loadAssignedMerchantAliasMap: async () => new Map() }));
vi.mock('@/lib/customer-insight/filter-query-params', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), readInsightFilterList: () => [] }));
vi.mock('@/lib/customer-insight/ownership', () => ({ canFilterAllInsightContacts: () => true, hasInsightAdminView: () => true }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: async () => ({ couponCodes: [] }) }, contactMaster: { findMany: async () => [] }, contactAllocationUpdate: { findMany: async () => [] } } }));
vi.mock('@/lib/report-download-log', () => ({ logReportDownload: async () => {} }));
vi.mock('@/lib/rbac', () => ({ requirePermission: async () => ({ ok: true, context: { user: { id: 'user', companyId: 'company', name: 'Admin' }, roleNames: ['Admin'], permissionKeys: [] } }) }));

import { GET } from '../../app/api/admin/customer-insight/filter/export/route';

it('streams every page of an unfiltered export with one CSV header', async () => {
  filter.mockImplementation(async ({ page, pageSize }: { page: number; pageSize: number }) => ({
    pagination: { total: 2_001 },
    items: Array.from({ length: page < 3 ? pageSize : 1 }, (_, index) => ({
      contactId: `contact-${(page - 1) * pageSize + index}`,
      name: 'Example', phoneNumber: '0771234567', assignedMerchant: null,
      lifetimeTotal: 100, loyalty: { label: 'Gold', code: 'G' }, loyaltyStage: null,
      lastPurchaseAt: null, firstPurchaseAt: null, lastContactedAt: null, callUpdateStatus: 'Pending',
    })),
  }));
  const response = await GET(new NextRequest('http://localhost/api/admin/customer-insight/filter/export'));
  expect(response.status).toBe(200);
  const csv = await response.text();
  const lines = csv.trim().split('\r\n');
  expect(lines).toHaveLength(2_002);
  expect(lines[0]).toContain('CONTACT_ID');
  expect(csv).toContain('contact-2000,');
  expect(filter.mock.calls.map(([input]) => input.page)).toEqual([1, 2, 3]);
  expect(filter.mock.calls[1]?.[0].skipTotalCount).toBe(true);
});
