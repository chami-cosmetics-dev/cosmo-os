import { expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { contactMaster: { findMany } } }));

import { findPhoneSharePeers } from './phone-contact-collapse';

it('finds peers for a large set in one read', async () => {
  const contacts = Array.from({ length: 3_000 }, (_, i) => ({ id: `c${i}`, phoneNumber: `077${1_000_000 + i}` }));
  findMany.mockResolvedValue([
    { id: 'c0', phoneNumber: '0771000000', phones: [] },
    { id: 'primary', phoneNumber: '0771000001', phones: [] },
    { id: 'alias', phoneNumber: null, phones: [{ phoneNumber: '0771000002' }] },
    { id: 'other', phoneNumber: '0719999999', phones: [] },
  ]);
  const peers = await findPhoneSharePeers('company', contacts);
  expect(peers.map((peer) => peer.id)).toEqual(['primary', 'alias']);
  expect(findMany).toHaveBeenCalledTimes(1);
});
