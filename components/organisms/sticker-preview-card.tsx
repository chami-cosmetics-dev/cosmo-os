import { cleanStickerItemName } from "@/lib/sticker-item-name";
import { COSMETICS_LK_STICKER_PHONE } from "@/lib/sticker-cosmo";
import { cn } from "@/lib/utils";

interface StickerPreviewCardProps {
  manufactureDate?: string | null;
  expireDate?: string | null;
  itemCode?: string | null;
  itemName?: string | null;
  locationReference?: string | null;
  supplierCode?: string | null;
  unitPrice?: string | number | null;
  companyName?: string | null;
  locationAddress?: string | null;
  companyAddress?: string | null;
  locationPhone?: string | null;
  showNmrApproved?: boolean;
  /** When false, hide company name (e.g. Cosmetics.lk) on the label. */
  showCompanyName?: boolean;
  /** When true, thicker border + dotted line under SKU for batch identification. */
  showSignatureMark?: boolean;
  className?: string;
}

function parseDDMMYYYY(value: string) {
  const parts = value.split("/");
  if (parts.length !== 3) return null;
  const day = Number(parts[0]);
  const month = Number(parts[1]);
  const year = Number(parts[2]);
  if (
    !Number.isInteger(day) ||
    !Number.isInteger(month) ||
    !Number.isInteger(year)
  ) {
    return null;
  }
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatDateValue(value?: string | null) {
  const raw = value?.trim() ?? "";
  if (!raw) return "";
  const ddmmyyyy = parseDDMMYYYY(raw);
  if (ddmmyyyy) return raw;
  // Ignore epoch / invalid defaults (e.g. Date from null)
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  if (date.getTime() === 0) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function formatPriceValue(value?: string | number | null) {
  if (value == null || value === "") return "-";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return "-";
  return num.toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getLocationRefNumber(locationReference?: string | null) {
  const raw = locationReference?.trim() ?? "";
  if (!raw) return "-";
  const digits = raw.replace(/\D/g, "");
  return digits || "-";
}

export function StickerPreviewCard({
  manufactureDate,
  expireDate,
  itemCode,
  itemName,
  locationReference,
  supplierCode,
  unitPrice,
  companyName,
  companyAddress,
  showNmrApproved = false,
  showCompanyName = true,
  showSignatureMark = false,
  className,
}: StickerPreviewCardProps) {
  const mfdDisplay = formatDateValue(manufactureDate);
  const expDisplay = formatDateValue(expireDate);

  return (
    <div
      style={{ fontFamily: '"Aptos", "Segoe UI", Arial, sans-serif' }}
      className={cn(
        "sticker-card relative h-[1in] w-[2in] overflow-hidden rounded-md border border-black/30 bg-yellow-300 p-2 text-black shadow-sm",
        showSignatureMark && "sticker-signature-mark border-2 border-black",
        className
      )}
    >
      <div className="relative z-[2]">
      <div className="mb-0.5 text-center text-[8px] font-semibold leading-[1.05] [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
        {cleanStickerItemName(itemName)}
      </div>
      <div className="flex items-start justify-between text-[7px] leading-[1.05]">
        <div className="font-semibold">
          {mfdDisplay ? (
            <div>
              <span>MFD:</span> {mfdDisplay}
            </div>
          ) : null}
          {expDisplay ? (
            <div>
              <span>EXP:</span> {expDisplay}
            </div>
          ) : null}
          <div >
            <span>Ref:</span> {getLocationRefNumber(locationReference)}
          </div>
          <div
            className={cn(
              "text-[10px] font-semibold leading-[1.05]",
              showSignatureMark && "sticker-signature-sku border-b border-dotted border-black pb-px"
            )}
          >
            <span>Code:</span> {itemCode?.trim() || "-"}
          </div>
        </div>
        <div className="max-w-[0.72in] text-right">
          <div className="truncate text-[7px] font-semibold">
            {supplierCode?.trim() || "-"}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold leading-none">
            MRP
          </div>
          <div className="text-[14px] font-semibold leading-none">
            {formatPriceValue(unitPrice)}
          </div>
        </div>
      </div>

      {showNmrApproved ? (
        <div className="text-center text-[7px] font-bold leading-none">
          NMRA approved
        </div>
      ) : null}

      {showCompanyName ? (
        <div className="mt-0 text-center text-[8px] font-semibold uppercase leading-none">
          {companyName?.trim() || "COMPANY"}
        </div>
      ) : null}

      <div className="mt-0 text-center text-[7px] font-semibold leading-none uppercase truncate">
        {companyAddress?.trim() || "-"}
      </div>
      <div className="mt-0.5 text-center text-[7px] font-semibold leading-none">
        TP: {COSMETICS_LK_STICKER_PHONE}
      </div>
      </div>
    </div>
  );
}
