"""Build docs/ops/cost-summary.xlsx — Cosmo OS full-ops cost inventory."""

from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

OUT = Path(__file__).resolve().parents[1] / "docs" / "ops" / "cost-summary.xlsx"

FONT = Font(name="Arial", size=10)
FONT_HEADER = Font(name="Arial", size=10, bold=True, color="FFFFFF")
FONT_TITLE = Font(name="Arial", size=14, bold=True)
FONT_INPUT = Font(name="Arial", size=10, color="0000FF")
FONT_FORMULA = Font(name="Arial", size=10, color="000000")
FONT_LINK = Font(name="Arial", size=10, color="008000")

FILL_HEADER = PatternFill("solid", fgColor="1F4E79")
FILL_INPUT = PatternFill("solid", fgColor="FFFF00")
FILL_SECTION = PatternFill("solid", fgColor="D6E3F0")
FILL_TOTAL = PatternFill("solid", fgColor="E2EFDA")

THIN = Border(
    left=Side(style="thin", color="B0B0B0"),
    right=Side(style="thin", color="B0B0B0"),
    top=Side(style="thin", color="B0B0B0"),
    bottom=Side(style="thin", color="B0B0B0"),
)

CURRENCY = '$#,##0.00;($#,##0.00);-'

# Columns A–Q on LineItems
LI_HEADERS = [
    "Category",  # A
    "Service",  # B
    "ProductOrResource",  # C
    "Owner",  # D
    "PlanName",  # E
    "BillingCycle",  # F
    "Region",  # G
    "ComputeCoresOrCU",  # H
    "RamGB",  # I
    "StorageOrVolume",  # J
    "Qty",  # K
    "Currency",  # L
    "AmountPerCycle",  # M — yellow input (invoice charge for the cycle)
    "MonthlyCost",  # N — formula
    "AnnualCost",  # O — formula
    "Status",  # P
    "SourceLastVerified",  # Q
]

# category, service, product, owner, plan, cycle, region, compute, ram, storage, qty, currency, amount, status, source
LINE_ITEMS = [
    (
        "Neon",
        "Neon",
        "Postgres project: vault",
        "Vault",
        "",
        "monthly",
        "aws-ap-southeast-1",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "README Neon mapping; company Neon console — fill CU/storage/plan",
    ),
    (
        "Neon",
        "Neon",
        "Postgres project: cosmo-dev",
        "Cosmo",
        "",
        "monthly",
        "aws-ap-southeast-1",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "README Neon mapping; company Neon console — fill CU/storage/plan",
    ),
    (
        "Neon",
        "Neon",
        "Postgres project: cosmo-prod",
        "Cosmo",
        "",
        "monthly",
        "aws-ap-southeast-1",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "README Neon mapping; company Neon console — fill CU/storage/plan",
    ),
    (
        "Hosting",
        "Vercel",
        "Cosmo OS Next.js app",
        "Cosmo",
        "",
        "monthly",
        "",
        "n/a (serverless)",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Vercel dashboard / invoice",
    ),
    (
        "Hosting",
        "Vercel",
        "Vault OS Next.js app",
        "Vault",
        "",
        "monthly",
        "",
        "n/a (serverless)",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Vercel dashboard / invoice; vault-os-sandy.vercel.app",
    ),
    (
        "Hosting",
        "Vercel Blob",
        "Legacy blob store (read-only)",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "docs/ops/backup-disaster-recovery.md — legacy until Cloudinary migration complete",
    ),
    (
        "Media",
        "Cloudinary",
        "Primary media + private storage",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Cloudinary plan invoice; cosmo-os/storage/",
    ),
    (
        "Auth",
        "Auth0",
        "Cosmo OS tenant(s)",
        "Cosmo",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Auth0 dashboard / invoice",
    ),
    (
        "Auth",
        "Auth0",
        "Vault OS tenant(s)",
        "Vault",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Auth0 dashboard / invoice — separate if billed apart from Cosmo",
    ),
    (
        "Other",
        "Cloudflare R2",
        "Encrypted backup dumps bucket",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "docs/ops/backup-disaster-recovery.md; Cloudflare invoice",
    ),
    (
        "Comms",
        "Maileroo",
        "Transactional + backup alert email",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Maileroo invoice; backup workflow alerts",
    ),
    (
        "ERP",
        "Frappe Cloud",
        "Cosmo ERP01 site",
        "ERP1",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "cosmetics-lk-01.m.frappe.cloud — plan, cores, RAM, disk from Frappe Cloud",
    ),
    (
        "ERP",
        "Frappe Cloud",
        "Cosmo ERP02 site",
        "ERP2",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "cosmetics-lk-02.m.frappe.cloud — plan, cores, RAM, disk from Frappe Cloud",
    ),
    (
        "Other",
        "Shopify",
        "Cosmetics.lk store + webhooks",
        "Cosmo",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Shopify plan invoice (store + apps if separate)",
    ),
    (
        "Comms",
        "Hutch SMS",
        "POS / invoice SMS (ERP scripts)",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Hutch invoice / prepaid balance; docs/hutch-erp-sms-cooldown.md",
    ),
    (
        "Other",
        "CityPak",
        "Courier API",
        "Cosmo",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "CityPak contract / usage invoice",
    ),
    (
        "Other",
        "GitHub Actions",
        "Nightly backup dump workflow",
        "Shared",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "GitHub Actions minutes / storage; usually included — confirm invoice",
    ),
    (
        "Other",
        "Expo / EAS",
        "Cosmo Rider mobile builds",
        "Cosmo",
        "",
        "monthly",
        "",
        "n/a",
        "n/a",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Expo / EAS plan only if paid; free tier leave AmountPerCycle blank and Status needs_invoice or N/A note",
    ),
    (
        "Other",
        "Supplier Portal",
        "Separate host/DB (if any)",
        "Shared",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        1,
        "USD",
        None,
        "needs_invoice",
        "Out of Cosmo OS repo; include only if on shared Cosmo/Vault invoice — else track separately",
    ),
]

NEON_HEADERS = [
    "Project",
    "Owner",
    "PlanTier",
    "BillingCycle",
    "HistoryRetentionDays",
    "CuMin",
    "CuMax",
    "RamGB",
    "StorageGB",
    "BranchCount",
    "SuspendTimeoutSec",
    "Region",
    "Notes",
]

NEON_ROWS = [
    (
        "vault",
        "Vault",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "aws-ap-southeast-1",
        "Root branch production/main — history window per Neon plan (Launch ~7d, Scale ~30d per DR doc)",
    ),
    (
        "cosmo-dev",
        "Cosmo",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "aws-ap-southeast-1",
        "Team dev DB",
    ),
    (
        "cosmo-prod",
        "Cosmo",
        "",
        "monthly",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "aws-ap-southeast-1",
        "Production — set history retention to plan max per docs/ops/backup-disaster-recovery.md",
    ),
]

CATEGORIES = ["Neon", "Hosting", "Media", "Auth", "ERP", "Comms", "Other"]


def style_range(ws, row, start_col, end_col, font=None, fill=None, border=True):
    for col in range(start_col, end_col + 1):
        cell = ws.cell(row=row, column=col)
        cell.font = font or FONT
        if fill:
            cell.fill = fill
        if border:
            cell.border = THIN
        cell.alignment = Alignment(vertical="center", wrap_text=True)


def set_col_widths(ws, widths):
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w


def build():
    wb = Workbook()

    # --- LineItems ---
    ws = wb.active
    ws.title = "LineItems"
    ws["A1"] = "Cosmo OS full-ops cost line items"
    ws["A1"].font = FONT_TITLE
    ws.merge_cells("A1:Q1")
    ws["A2"] = (
        "Yellow + blue text = inputs. MonthlyCost / AnnualCost are formulas from AmountPerCycle + BillingCycle. "
        "Do not put secrets, connection strings, or invoice PDFs in this file. Status: confirmed | estimate | needs_invoice."
    )
    ws["A2"].font = FONT
    ws.merge_cells("A2:Q2")
    ws.row_dimensions[2].height = 36

    header_row = 4
    for col, h in enumerate(LI_HEADERS, start=1):
        cell = ws.cell(row=header_row, column=col, value=h)
        cell.font = FONT_HEADER
        cell.fill = FILL_HEADER
        cell.border = THIN
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[header_row].height = 30

    first_data = 5
    for i, row in enumerate(LINE_ITEMS):
        r = first_data + i
        (
            category,
            service,
            product,
            owner,
            plan,
            cycle,
            region,
            compute,
            ram,
            storage,
            qty,
            currency,
            amount,
            status,
            source,
        ) = row

        values = [
            category,
            service,
            product,
            owner,
            plan,
            cycle,
            region,
            compute,
            ram,
            storage,
            qty,
            currency,
            amount if amount is not None else 0,
            None,  # MonthlyCost formula
            None,  # AnnualCost formula
            status,
            source,
        ]
        for col, val in enumerate(values, start=1):
            cell = ws.cell(row=r, column=col, value=val)
            cell.font = FONT
            cell.border = THIN
            cell.alignment = Alignment(vertical="center", wrap_text=True)

        # Input columns (yellow + blue): PlanName E, BillingCycle F, Region G,
        # Compute H, Ram I, Storage J, Qty K, Currency L, AmountPerCycle M, Status P, Source Q
        input_cols = [5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17]
        for col in input_cols:
            cell = ws.cell(row=r, column=col)
            cell.fill = FILL_INPUT
            cell.font = FONT_INPUT

        # AmountPerCycle number format
        ws.cell(row=r, column=13).number_format = CURRENCY

        # MonthlyCost: if annual then Amount/12 else Amount
        # AnnualCost: if annual then Amount else Amount*12
        monthly = ws.cell(row=r, column=14)
        monthly.value = f'=IF(F{r}="annual",M{r}/12,M{r})'
        monthly.font = FONT_FORMULA
        monthly.number_format = CURRENCY
        monthly.border = THIN

        annual = ws.cell(row=r, column=15)
        annual.value = f'=IF(F{r}="annual",M{r},M{r}*12)'
        annual.font = FONT_FORMULA
        annual.number_format = CURRENCY
        annual.border = THIN

    last_data = first_data + len(LINE_ITEMS) - 1

    # Totals row
    total_row = last_data + 1
    ws.cell(row=total_row, column=1, value="TOTAL").font = Font(name="Arial", size=10, bold=True)
    for col in range(1, 18):
        cell = ws.cell(row=total_row, column=col)
        cell.fill = FILL_TOTAL
        cell.border = THIN
        cell.font = Font(name="Arial", size=10, bold=True)
    ws.cell(row=total_row, column=14, value=f"=SUM(N{first_data}:N{last_data})")
    ws.cell(row=total_row, column=14).number_format = CURRENCY
    ws.cell(row=total_row, column=14).font = Font(name="Arial", size=10, bold=True)
    ws.cell(row=total_row, column=15, value=f"=SUM(O{first_data}:O{last_data})")
    ws.cell(row=total_row, column=15).number_format = CURRENCY
    ws.cell(row=total_row, column=15).font = Font(name="Arial", size=10, bold=True)

    ws.cell(row=total_row + 2, column=1, value="Assumption: AmountPerCycle 0 with Status needs_invoice means not yet filled — not a confirmed free plan.")
    ws.cell(row=total_row + 2, column=1).font = FONT
    ws.merge_cells(start_row=total_row + 2, start_column=1, end_row=total_row + 2, end_column=17)

    # Data validations
    dv_cycle = DataValidation(type="list", formula1='"monthly,annual"', allow_blank=True)
    dv_cycle.add(f"F{first_data}:F{last_data}")
    ws.add_data_validation(dv_cycle)

    dv_status = DataValidation(
        type="list", formula1='"confirmed,estimate,needs_invoice"', allow_blank=True
    )
    dv_status.add(f"P{first_data}:P{last_data}")
    ws.add_data_validation(dv_status)

    dv_owner = DataValidation(
        type="list", formula1='"Cosmo,Vault,Shared,ERP1,ERP2"', allow_blank=True
    )
    dv_owner.add(f"D{first_data}:D{last_data}")
    ws.add_data_validation(dv_owner)

    set_col_widths(ws, [10, 14, 32, 10, 14, 12, 18, 16, 10, 14, 6, 9, 14, 12, 12, 14, 40])
    ws.freeze_panes = "A5"
    ws.auto_filter.ref = f"A{header_row}:Q{last_data}"

    # --- Summary ---
    sm = wb.create_sheet("Summary")
    sm["A1"] = "Cosmo OS cost summary by category"
    sm["A1"].font = FONT_TITLE
    sm.merge_cells("A1:D1")
    sm["A2"] = "Totals pull from LineItems via SUMIF. Edit amounts only on LineItems (yellow cells)."
    sm["A2"].font = FONT
    sm.merge_cells("A2:D2")

    for col, h in enumerate(["Category", "MonthlyCost", "AnnualCost", "Notes"], start=1):
        cell = sm.cell(row=4, column=col, value=h)
        cell.font = FONT_HEADER
        cell.fill = FILL_HEADER
        cell.border = THIN

    for i, cat in enumerate(CATEGORIES):
        r = 5 + i
        sm.cell(row=r, column=1, value=cat).font = FONT
        sm.cell(row=r, column=1).border = THIN
        m = sm.cell(row=r, column=2, value=f'=SUMIF(LineItems!$A$5:$A${last_data},A{r},LineItems!$N$5:$N${last_data})')
        m.font = FONT_LINK
        m.number_format = CURRENCY
        m.border = THIN
        a = sm.cell(row=r, column=3, value=f'=SUMIF(LineItems!$A$5:$A${last_data},A{r},LineItems!$O$5:$O${last_data})')
        a.font = FONT_LINK
        a.number_format = CURRENCY
        a.border = THIN
        sm.cell(row=r, column=4, value="").font = FONT_INPUT
        sm.cell(row=r, column=4).fill = FILL_INPUT
        sm.cell(row=r, column=4).border = THIN

    grand = 5 + len(CATEGORIES)
    sm.cell(row=grand, column=1, value="Grand total").font = Font(name="Arial", size=10, bold=True)
    sm.cell(row=grand, column=1).fill = FILL_TOTAL
    sm.cell(row=grand, column=1).border = THIN
    gm = sm.cell(row=grand, column=2, value=f"=SUM(B5:B{grand - 1})")
    gm.font = Font(name="Arial", size=10, bold=True)
    gm.fill = FILL_TOTAL
    gm.number_format = CURRENCY
    gm.border = THIN
    ga = sm.cell(row=grand, column=3, value=f"=SUM(C5:C{grand - 1})")
    ga.font = Font(name="Arial", size=10, bold=True)
    ga.fill = FILL_TOTAL
    ga.number_format = CURRENCY
    ga.border = THIN
    sm.cell(row=grand, column=4).fill = FILL_TOTAL
    sm.cell(row=grand, column=4).border = THIN

    sm["A14"] = "Currency default USD (override per LineItems row). Zero AmountPerCycle with needs_invoice ≠ confirmed $0."
    sm["A14"].font = FONT
    sm.merge_cells("A14:D14")

    set_col_widths(sm, [14, 14, 14, 50])

    # --- NeonDetail ---
    nd = wb.create_sheet("NeonDetail")
    nd["A1"] = "Neon compute detail (vault / cosmo-dev / cosmo-prod)"
    nd["A1"].font = FONT_TITLE
    nd.merge_cells("A1:M1")
    nd["A2"] = (
        "Fill from company Neon console (not the Sasida free MCP org). "
        "1 CU ≈ 1 vCPU + ~4 GB RAM on Neon. Yellow = inputs."
    )
    nd["A2"].font = FONT
    nd.merge_cells("A2:M2")

    for col, h in enumerate(NEON_HEADERS, start=1):
        cell = nd.cell(row=4, column=col, value=h)
        cell.font = FONT_HEADER
        cell.fill = FILL_HEADER
        cell.border = THIN
        cell.alignment = Alignment(wrap_text=True, vertical="center")

    for i, row in enumerate(NEON_ROWS):
        r = 5 + i
        for col, val in enumerate(row, start=1):
            cell = nd.cell(row=r, column=col, value=val if val != "" else None)
            cell.border = THIN
            cell.alignment = Alignment(wrap_text=True, vertical="center")
            # Project + Owner fixed black; rest inputs
            if col <= 2:
                cell.font = FONT
            else:
                cell.font = FONT_INPUT
                cell.fill = FILL_INPUT

    nd["A9"] = "Cross-check LineItems Neon rows after fill: PlanName, ComputeCoresOrCU (e.g. 0.25–2), RamGB, StorageOrVolume."
    nd["A9"].font = FONT
    nd.merge_cells("A9:M9")
    nd["A10"] = "Source: README.md (three Neon DBs); docs/ops/backup-disaster-recovery.md (history retention guidance)."
    nd["A10"].font = FONT
    nd.merge_cells("A10:M10")

    set_col_widths(nd, [12, 10, 12, 12, 16, 8, 8, 8, 10, 12, 16, 18, 45])
    nd.row_dimensions[5].height = 40
    nd.row_dimensions[6].height = 30
    nd.row_dimensions[7].height = 40

    # --- Legend ---
    lg = wb.create_sheet("Legend")
    lg["A1"] = "Legend and how to refresh"
    lg["A1"].font = FONT_TITLE
    lg.merge_cells("A1:F1")

    lg["A3"] = "Color / font"
    lg["A3"].font = Font(name="Arial", size=11, bold=True)
    lg["A3"].fill = FILL_SECTION

    legend_rows = [
        ("Yellow fill + blue text", "Editable inputs — fill these from vendor consoles / invoices"),
        ("Black text", "Formulas or fixed labels — do not overwrite"),
        ("Green text (Summary)", "Values linked from LineItems via SUMIF"),
        ("Green total row", "Workbook totals"),
    ]
    lg["A4"] = "Meaning"
    lg["B4"] = "How to use"
    lg["A4"].font = FONT_HEADER
    lg["A4"].fill = FILL_HEADER
    lg["B4"].font = FONT_HEADER
    lg["B4"].fill = FILL_HEADER
    for i, (meaning, how) in enumerate(legend_rows):
        r = 5 + i
        lg.cell(row=r, column=1, value=meaning).font = FONT
        lg.cell(row=r, column=1).border = THIN
        if "Yellow" in meaning:
            lg.cell(row=r, column=1).fill = FILL_INPUT
            lg.cell(row=r, column=1).font = FONT_INPUT
        lg.cell(row=r, column=2, value=how).font = FONT
        lg.cell(row=r, column=2).border = THIN

    lg["A10"] = "Example format row (do not copy into LineItems totals — illustration only)"
    lg["A10"].font = Font(name="Arial", size=11, bold=True)
    lg["A10"].fill = FILL_SECTION
    lg.merge_cells("A10:Q10")

    example_headers = LI_HEADERS
    for col, h in enumerate(example_headers, start=1):
        cell = lg.cell(row=11, column=col, value=h)
        cell.font = FONT_HEADER
        cell.fill = FILL_HEADER
        cell.border = THIN

    example = [
        "Neon",
        "Neon",
        "Postgres project: example-only",
        "Cosmo",
        "Launch",
        "monthly",
        "aws-ap-southeast-1",
        "0.25–2 CU",
        4,
        "10 GB logical",
        1,
        "USD",
        19,
        19,
        228,
        "estimate",
        "Example only — public list-price style; replace with invoice",
    ]
    for col, val in enumerate(example, start=1):
        cell = lg.cell(row=12, column=col, value=val)
        cell.font = FONT_INPUT if col not in (14, 15) else FONT_FORMULA
        cell.fill = FILL_INPUT if col not in (14, 15) else PatternFill()
        cell.border = THIN
        if col in (13, 14, 15):
            cell.number_format = CURRENCY

    lg["A12"].comment = Comment(
        "Example row only. Real Neon amounts stay on LineItems with Status needs_invoice until confirmed.",
        "cosmo-os",
    )

    lg["A14"] = "Refresh checklist"
    lg["A14"].font = Font(name="Arial", size=11, bold=True)
    lg["A14"].fill = FILL_SECTION
    checklist = [
        "1. Neon company org: plan tier, CU min/max, storage GB, history retention, monthly vs annual — update NeonDetail then LineItems Neon rows.",
        "2. Vercel: team plan + any Blob overage — Cosmo and Vault projects.",
        "3. Frappe Cloud: ERP01 + ERP02 plan, cores, RAM, disk, billing cycle.",
        "4. Cloudinary, Auth0, Cloudflare R2, Maileroo invoices.",
        "5. Shopify plan; Hutch SMS; CityPak contract; GitHub Actions if billed; Expo/EAS if paid.",
        "6. Set Status to confirmed when AmountPerCycle matches an invoice; use estimate only for labeled public list prices.",
        "7. Never commit secrets, API keys, or raw invoice PDFs into git.",
    ]
    for i, line in enumerate(checklist):
        lg.cell(row=15 + i, column=1, value=line).font = FONT
        lg.merge_cells(start_row=15 + i, start_column=1, end_row=15 + i, end_column=6)

    lg["A23"] = "BillingCycle formulas on LineItems"
    lg["A23"].font = Font(name="Arial", size=11, bold=True)
    lg["A24"] = 'MonthlyCost = IF(BillingCycle="annual", AmountPerCycle/12, AmountPerCycle)'
    lg["A24"].font = FONT
    lg["A25"] = 'AnnualCost = IF(BillingCycle="annual", AmountPerCycle, AmountPerCycle*12)'
    lg["A25"].font = FONT
    lg["A26"] = "Enter the invoice charge for one billing period in AmountPerCycle."
    lg["A26"].font = FONT

    set_col_widths(lg, [28, 70, 28, 12, 12, 14, 18, 14, 10, 14, 6, 9, 14, 12, 12, 14, 40])

    OUT.parent.mkdir(parents=True, exist_ok=True)
    wb.save(OUT)
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    build()
