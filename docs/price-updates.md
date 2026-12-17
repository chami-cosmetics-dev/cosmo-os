# Purchasing Price Updates (Cosmo only)

Price Updates lives at `/dashboard/purchasing/price-updates`, with permission-based Admin, Purchasing, Stores and Merchant views (Overview for read-only users). All company outlets start selected for a new draft. Vault does not expose the page, API, permissions, or email template.

## Workflow

Each request has a permanent sequential document ID (`PU-000001`). It is displayed in lists, details and emails and is searchable. Batches use `PU-ShopName-000001-1`, with a request-wide batch count. Internal relation keys remain unchanged. The readable-ID migration numbers existing requests by creation date; existing batch names remain unchanged.

The draft form has three shared selling-price fields: Standard Selling, OGF Selling and GCC Selling. Per-item ERP1/ERP2 selectors start with both selected; at least one must remain selected. Prices apply only to the chosen ERPs, and saved drafts retain their targets. Deselecting a list removes its operations in both ERPs. Existing drafts with conflicting ERP prices require a new common value when edited. Execution and retries remain tracked separately for each selected ERP. Outlet stock totals still include both ERP sources; an unselected ERP does not require a price-update operation.

Disabled ERP items and items with zero stock can have prices updated. Catalogue lookup includes inactive entries. The only ERP writes in this workflow create or update Item Price records; they never enable Items, change stock, or create Items. Valid item identity, units, currency and price validation still apply. Zero stock produces zero required stickers; unavailable stock is reported as an error rather than assumed to be zero.

1. A manager creates a draft with SKUs, reason, requested ERP/list prices and affected outlets. Each item uses the Location Allocation lookup behavior: barcode or exact SKU first, then SKU/name/barcode matches from the company's catalogue, including inactive items. Press Enter or Find item to fill the canonical SKU and read-only item name; choose a result when several match. Preview checks live Item Prices, shop stock and warehouse mappings. Saving a draft does not write to ERP or send email.
2. Submission repeats the live checks, saves stock snapshots and outlet tasks, reserves each SKU/ERP/price-list combination, and sends the configured `Purchasing — Price Updates` announcement. A mail failure leaves the request active with an email retry action.
3. Purchasing selects prices to update. Each operation runs separately through the existing Item Price upsert service. Current prices are checked before writes and read back after writes or uncertain responses. A request with any failed operation cannot issue stickers.
4. Merchants create sticker batches for their assigned outlets after purchasing verifies prices. The creation page starts without a selected supplier or filled item rows; merchants choose the supplier and enter the actual items and quantities. One SKU can be split across several supplier batches (for example, three units from Supplier A and two from Supplier B). Only rows matching the originating task's SKU, outlet and approved price count toward its remaining requirement. Saving is atomic, checks company and outlet access, and prevents over-allocation. Stores prints the saved batches, then marks Printed and Sent. Merchants may adjust required quantities with a reason. Saved linked batches remain protected from edits and active retention cleanup.
5. Assigned outlet users see stock at submission, refreshed stock, stickers sent and completion status. Completion fetches current stock again, requires sufficient sent stickers, and records the user and updated quantity. Explained no-stock completion is available when current stock is zero. Failed stock reads never count as zero.
6. The request completes when every requested price is verified and every outlet task is completed or confirmed as no stock.

Revisions start as drafts. Submitting a revision atomically supersedes the original, replaces its reservations and blocks its unused batches. Cancelling does not reverse saved ERP prices. Timeline entries retain the history. Request operation locks expire after 15 minutes to recover a terminated server invocation; normal calls release them immediately.

## Permissions

Admins and super admins can inspect all company outlet tasks in Merchant view without personal outlet assignments. Admins and super admins may perform every Price Update action for any outlet in their company; ordinary merchants still require an assigned outlet and completion permission. Actions remain in their respective team views: request management in Admin, ERP price writes in Purchasing, print/dispatch in Stores, and batch creation/completion in Merchant. Workflow validation and quantity limits apply to everyone.

- `price_updates.read`: read requests for assigned outlets.
- `price_updates.manage`: create, edit, submit, cancel, revise and retry announcements; see all outlets.
- `price_updates.purchasing`: verify/update ERP prices; see all outlets.
- `price_updates.stores`: print linked batches and mark dispatch; see all outlets.
- `price_updates.complete`: create supplier-specific sticker batches, adjust quantities and complete tasks for the user's assigned outlets only. This does not grant purchasing or printing actions.

## Before enabling in Cosmo

- Apply the additive `20261215120000_add_price_update_workflow` , `20261215160000_price_update_item_supplier_optional` and `20261215180000_price_update_readable_ids` migrations to the intended Cosmo database through the normal approved deployment process; regenerate Prisma as part of deployment.
- Assign the relevant permissions and outlet assignments. Set To and CC recipients in **Email Templates → Purchasing — Price Updates**. The test-send template uses the same renderer with synthetic sample data.
- Existing ERP1/ERP2 credentials must permit Item, Item Price, Warehouse and Bin reads and Item Price updates through the existing save service. No new ERP script or webhook is introduced.
- Warehouse matching reuses material-transfer outlet names/codes and exact company-location mappings. Preview blocks missing or ambiguous mappings negative stock and incompatible stock units instead of inventing stock quantities. OGF uses OGF Price List; Galle/GCC uses GCC PRICE LIST; other outlets use Standard Selling.
- Do not apply or enable this workflow in Vault. The migration adds separate Price Update tables and does not add columns to existing Vault tables. Vault never queries the new relations.

Local checks use mocks for ERP, database and email. A deployment, migration application, live email send and physical print are separate rollout checks; implementation does not perform them.



