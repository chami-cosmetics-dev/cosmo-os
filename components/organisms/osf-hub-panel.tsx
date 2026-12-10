"use client";

import { useState, type ReactNode } from "react";

import { OsfColumnAccessPanel } from "@/components/organisms/osf-column-access-panel";
import { OsfColumnsSettings } from "@/components/organisms/osf-columns-settings";
import { OsfGeneratePanel } from "@/components/organisms/osf-generate-panel";
import { OsfProductEditor } from "@/components/organisms/osf-product-editor";
import { OsfRopImportPanel } from "@/components/organisms/osf-rop-import-panel";
import { OsfSupplierOrdersPanel } from "@/components/organisms/osf-supplier-orders-panel";
import { VaultOsfGeneratePanel } from "@/components/organisms/vault-osf-generate-panel";
import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";
import { cn } from "@/lib/utils";

type LocationOption = { id: string; name: string; shortName: string | null };

type Props = {
  canManage: boolean;
  canManageThreshold?: boolean;
  canReorderOnly?: boolean;
  canAssignColumns?: boolean;
  initialLocations: LocationOption[];
};

function HubSection({
  title,
  description,
  children,
  defaultOpen = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [mounted, setMounted] = useState(defaultOpen);

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) setMounted(true);
      return next;
    });
  };

  return (
    <section className="space-y-3">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        <span
          className={cn(
            "mt-1 shrink-0 text-xs font-medium uppercase tracking-wide text-muted-foreground",
          )}
        >
          {open ? "Hide" : "Show"}
        </span>
      </button>
      {open && mounted ? <div className="space-y-4">{children}</div> : null}
    </section>
  );
}

function HubCard({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border p-4">{children}</div>;
}

export function OsfHubPanel({
  canManage,
  canManageThreshold = false,
  canReorderOnly = false,
  canAssignColumns = false,
  initialLocations,
}: Props) {
  const vault = isVaultOsDeployment();

  return (
    <div className="space-y-10 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Order Support File</h1>
        <p className="text-sm text-muted-foreground">
          {vault
            ? "Set SV / ORI / AE reorder points, then download the workbook. April–May sales can be uploaded if ERP has no history yet."
            : "Set ROP, shop availability, OGF price, and threshold, then download the workbook and build supplier orders."}
        </p>
      </div>

      <HubSection
        title="1. Maintain products"
        description={
          vault
            ? "Edit SV / ORI / AE ROP and reorder threshold % on this page, or bulk-update from Excel."
            : "Edit SKUs on this page, or bulk-update warehouse ROPs from Excel."
        }
      >
        <HubCard>
          <OsfProductEditor
            canManage={canManage}
            canManageThreshold={canManageThreshold}
            hideCosmoFields={vault}
          />
        </HubCard>
        {canManage ? (
          <HubCard>
            <OsfRopImportPanel />
          </HubCard>
        ) : null}
      </HubSection>

      <HubSection
        title="2. Generate workbook"
        description={
          vault
            ? "Download the SV / ORI / AE order support file. Missing ERP figures stay blank."
            : "Generate OSF downloads a workbook. Send to Supplier Portal pushes the full filtered OSF set (no download). Missing ERP stock/cost stays blank."
        }
        defaultOpen
      >
        <HubCard>
          {vault ? (
            <VaultOsfGeneratePanel canManage={canManage} />
          ) : (
            <OsfGeneratePanel canReorderOnly={canReorderOnly} />
          )}
        </HubCard>
      </HubSection>

      {vault ? null : (
        <HubSection
          title="3. Supplier orders"
          description="Allocate reorder qty across suppliers and export order files."
        >
          <HubCard>
            <OsfSupplierOrdersPanel />
          </HubCard>
        </HubSection>
      )}

      <HubSection
        title={vault ? "3. Setup" : "4. Setup"}
        description={
          vault
            ? "SV / ORI / AE columns in the Excel file, and which columns each buyer receives."
            : "Warehouse/shop columns in the Excel file, and which columns each buyer receives."
        }
      >
        <HubCard>
          <OsfColumnsSettings canManage={canManage} initialLocations={initialLocations} />
        </HubCard>
        {canAssignColumns ? (
          <HubCard>
            <OsfColumnAccessPanel />
          </HubCard>
        ) : null}
      </HubSection>
    </div>
  );
}
