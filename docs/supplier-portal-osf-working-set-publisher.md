# Cosmo → Supplier Portal OSF working-set publisher

Portal contract: `cosmo-osf-working-set.v1`  
Endpoint: `POST {SUPPLIER_PORTAL_BASE_URL}/api/integrations/cosmo/v1/osf-working-set`  
Header: `Authorization: Bearer <durable OSF_WORKING_SET token>`  
Header: `X-Contract-Version: cosmo-osf-working-set.v1`

Portal durable credentials are **OSF-first**: they do not bind a single Cosmo company ID. Cosmo may send batches whose `cosmoCompanyId` is any Cosmetics.lk company; Portal upserts by SKU into one Portal tenant. Prefer the company-wide OSF working set as the item source of truth.

## Behaviour (ERP-style always-on)

1. Build batches of active OSF rows (SKU, name, brand/vendor, erp1/erp2 priority, ROP, reorder qty, stock).
2. POST up to 100 items per request with `observedAt` UTC.
3. Checkpoint last successful SKU / observedAt; resume on failure.
4. Periodic full reconciliation against Portal sync health.

Hosted schedule, durable credential placement, and production enablement require separate approval. Portal Integrations creates the durable inbound token.

## Payload sketch

```json
{
  "contractVersion": "cosmo-osf-working-set.v1",
  "cosmoCompanyId": "<cuid>",
  "observedAt": "2026-11-30T10:00:00.000Z",
  "items": [
    {
      "cosmoProductItemId": "<cuid>",
      "sku": "ANU03_1",
      "name": "Anua …",
      "brand": "Anua",
      "erp1Priority": "High",
      "rop": "200",
      "reorderQty": "107",
      "stockOnHand": "40"
    }
  ]
}
```
