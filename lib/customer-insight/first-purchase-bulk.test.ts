import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), adaptPurchaseHistory: { groupBy: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { purchaseAtsForLoadedContacts } from './first-purchase';

it('reads purchase dates once for a large set instead of once per key chunk', async () => {
  const at = new Date('2026-01-02T00:00:00Z');
  db.$queryRaw.mockResolvedValue([{ key: '0771000000', first_at: at, last_at: at }]);
  db.adaptPurchaseHistory.groupBy.mockResolvedValue([]);
  const contacts = Array.from({ length: 5_000 }, (_, i) => ({ id: `c${i}`, phoneNumber: `077${1_000_000 + i}` }));
  const result = await purchaseAtsForLoadedContacts('company', contacts);
  expect(db.$queryRaw).toHaveBeenCalledTimes(3); // phone, ERP customer id, email
  expect(result.last.get('c0')).toEqual(at);
});
