import type { InputRow, onlineAllocationFor } from "@/lib/rop-preview/calculate";
import styles from "./rop.module.css";

type Warehouse = Pick<InputRow, "warehouseId" | "warehouse" | "type" | "instance"> & { instanceName?: string };

export function OnlineAllocationFields({ warehouses, allocation, onChange }: {
  warehouses: Warehouse[];
  allocation: ReturnType<typeof onlineAllocationFor>;
  onChange: (id: string, percent: number) => void;
}) {
  const online = warehouses.filter((w) => w.type === "Online");
  if (!online.length) return null;
  return (
    <fieldset className="mt-3 space-y-2">
      <legend className="font-semibold">Online ROP allocation</legend>
      <p className="text-sm text-muted-foreground">
        Assign 100% across the online warehouses. Each item uses the relative shares of the warehouses in its ERP scope.
        {allocation.cosmeticsId && " For a positive online ROP below 30, Cosmetics receives 3 units first. The percentages split the balance."}
      </p>
      <div className={styles.warehouseGrid}>
        {online.map((w) => (
          <label key={w.warehouseId} className={styles.warehouseSetting}>
            <span>{w.instance ?? w.instanceName} · {w.warehouse}</span>
            <span className="whitespace-nowrap">
              <input type="number" min="0" max="100" step="any"
                className="w-20 rounded border bg-background p-1 text-right"
                aria-label={`Allocation percentage for ${w.warehouse} (${w.instance ?? w.instanceName})`}
                value={allocation.percentages[w.warehouseId]}
                onChange={(e) => onChange(w.warehouseId, Number(e.target.value))} /> %
            </span>
          </label>
        ))}
      </div>
      <p role="status" className={allocation.valid ? "text-sm" : "text-sm text-destructive"}>
        Assigned {Number(allocation.total.toFixed(8))}% of 100%.
        {!allocation.valid && " Enter shares between 0 and 100 that total 100%."}
      </p>
    </fieldset>
  );
}
