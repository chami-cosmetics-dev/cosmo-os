"use client";

import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import sriLanka from "@svg-maps/sri-lanka";

import type {
  ChannelCount,
  CustomerMapCityCount,
  CustomerMapResult,
  CustomerMapShopCount,
} from "@/lib/customer-map/calc";
import type { District } from "@/lib/customer-map/district";
import {
  bubbleRadius,
  districtFromSvgName,
  heatColor,
  heatFraction,
  projectToMap,
  spreadCircles,
} from "@/lib/customer-map/heat";
import { districtCenter } from "@/lib/customer-map/svg";

export type MapDistrict = { district: District; online: ChannelCount; shop: ChannelCount };
export type MapView = "heatmap" | "shading";

type Props = {
  districts: MapDistrict[];
  shops: CustomerMapShopCount[];
  /** Online customers by town, and by district where the town is unknown (heatmap blobs). */
  cities: CustomerMapCityCount[];
  uncitied: CustomerMapResult["uncitied"];
  view: MapView;
  /** All tab: show shop customers in the tooltip and the teal shop markers. */
  showShops: boolean;
  selected: District | null;
  onSelect: (district: District | null) => void;
};

type Tip = { x: number; y: number; width: number; lines: Array<[string, string]>; title: string };

const SHOP_TEAL = "#14b8a6";

const DISTRICT_SHAPES = sriLanka.locations.flatMap((location) => {
  const district = districtFromSvgName(location.name);
  return district ? [{ district, path: location.path, center: districtCenter(location.path) }] : [];
});

const percent = (part: number, whole: number) =>
  whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "0%";

export function SriLankaMap({
  districts,
  shops,
  cities,
  uncitied,
  view, showShops,
  selected,
  onSelect,
}: Props) {
  const ids = useId().replace(/:/g, "");
  const clipId = `${ids}-island`;
  const blurId = `${ids}-blur`;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const byDistrict = useMemo(() => new Map(districts.map((d) => [d.district, d])), [districts]);
  const maxOnline = useMemo(
    () => districts.reduce((max, d) => Math.max(max, d.online.customers), 0),
    [districts]
  );
  const minOnline = useMemo(
    () =>
      districts.reduce(
        (min, d) => (d.online.customers > 0 ? Math.min(min, d.online.customers) : min),
        Number.POSITIVE_INFINITY
      ),
    [districts]
  );
  // One heat blob per town; customers whose town is unknown sit at the district centre.
  const blobs = useMemo(() => {
    const centers = new Map(DISTRICT_SHAPES.map((d) => [d.district, d.center]));
    return [
      ...cities.map((c) => ({
        id: c.city,
        label: c.city,
        district: c.district,
        customers: c.customers,
        loyaltyCustomers: c.loyaltyCustomers,
        ...projectToMap(c.lat, c.lng),
      })),
      ...uncitied.flatMap((u) => {
        const center = centers.get(u.district);
        return center
          ? [
              {
                id: `${u.district} (other)`,
                label: u.district,
                district: u.district,
                customers: u.customers,
                loyaltyCustomers: u.loyaltyCustomers,
                x: center.x,
                y: center.y,
              },
            ]
          : [];
      }),
    ];
  }, [cities, uncitied]);
  const maxBlob = useMemo(() => blobs.reduce((max, b) => Math.max(max, b.customers), 0), [blobs]);
  const minBlob = useMemo(
    () => blobs.reduce((min, b) => Math.min(min, b.customers), Number.POSITIVE_INFINITY),
    [blobs]
  );
  const blobHeat = (customers: number) => heatColor(heatFraction(customers, maxBlob, minBlob));
  const maxShop = useMemo(() => shops.reduce((max, s) => Math.max(max, s.customers), 0), [shops]);
  // Nearby showrooms (Pepiliyana, Cool Planet, Maharagama) would hide each other.
  const shopDots = useMemo(
    () =>
      spreadCircles(
        shops.map((shop) => {
          const at = projectToMap(shop.lat, shop.lng);
          return { x: at.x, y: at.y, r: bubbleRadius(shop.customers, maxShop, 5, 15), at, shop };
        })
      ),
    [shops, maxShop]
  );
  const moveTip = (event: PointerEvent, title: string, lines: Array<[string, string]>) => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (!box) return;
    setTip({
      x: event.clientX - box.left,
      y: event.clientY - box.top,
      width: box.width,
      title,
      lines,
    });
  };

  const districtTip = (event: PointerEvent, district: District) => {
    // Heatmap: hovering right on a town's blob shows that town.
    const box = svgRef.current?.getBoundingClientRect();
    if (view === "heatmap" && box && box.width > 0) {
      const scale = 450 / box.width;
      const px = (event.clientX - box.left) * scale;
      const py = (event.clientY - box.top) * scale;
      const near = blobs
        .filter((b) => b.district === district && b.id !== `${district} (other)`)
        .map((b) => ({ b, d: Math.hypot(b.x - px, b.y - py) }))
        .filter(({ d }) => d <= 12)
        .sort((a, b) => a.d - b.d)[0]?.b;
      if (near) {
        moveTip(event, `${near.label}, ${district}`, [
          ["Delivery customers", near.customers.toLocaleString()],
          ["Loyalty customers", near.loyaltyCustomers.toLocaleString()],
          ["Loyalty", percent(near.loyaltyCustomers, near.customers)],
        ]);
        return;
      }
    }
    const row = byDistrict.get(district);
    const online = row?.online ?? { customers: 0, loyaltyCustomers: 0 };
    const lines: Array<[string, string]> = [
      ["Delivery customers", online.customers.toLocaleString()],
      ["Loyalty customers", online.loyaltyCustomers.toLocaleString()],
      ["Loyalty", percent(online.loyaltyCustomers, online.customers)],
    ];
    moveTip(event, district, lines);
  };

  const shopTip = (event: PointerEvent, shop: CustomerMapShopCount) =>
    moveTip(event, `${shop.label} (shop)`, [
      ["Shop customers", shop.customers.toLocaleString()],
      ["Loyalty customers", shop.loyaltyCustomers.toLocaleString()],
    ]);

  const heatOf = (district: District) =>
    heatColor(
      heatFraction(byDistrict.get(district)?.online.customers ?? 0, maxOnline, minOnline)
    );

  return (
    <div ref={wrapRef} className="relative mx-auto w-full max-w-[420px]">
      <svg
        ref={svgRef}
        viewBox={sriLanka.viewBox}
        role="img"
        aria-label="Map of Sri Lanka showing customers by district"
        className="h-auto w-full"
      >
        <defs>
          <clipPath id={clipId}>
            {DISTRICT_SHAPES.map((s) => (
              <path key={s.district} d={s.path} />
            ))}
          </clipPath>
          <filter id={blurId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="8" />
          </filter>
        </defs>

        {/* Island base: white for the heatmap, heat colour per district for shading. */}
        {DISTRICT_SHAPES.map((s) => (
          <path
            key={s.district}
            d={s.path}
            fill={
              view === "shading" && (byDistrict.get(s.district)?.online.customers ?? 0) > 0
                ? heatOf(s.district)
                : "#ffffff"
            }
          />
        ))}

        {view === "heatmap" ? (
          <g clipPath={`url(#${clipId})`} filter={`url(#${blurId})`} opacity={0.9}>
            {blobs.map((blob) => (
              <circle
                key={blob.id}
                cx={blob.x}
                cy={blob.y}
                r={bubbleRadius(blob.customers, maxBlob, 10, 32)}
                fill={blobHeat(blob.customers)}
              />
            ))}
          </g>
        ) : null}

        {/* Thin grey borders, on top of the colour. */}
        {DISTRICT_SHAPES.map((s) => (
          <path
            key={s.district}
            d={s.path}
            fill="none"
            stroke="#9ca3af"
            strokeWidth={0.6}
            strokeLinejoin="round"
          />
        ))}

        {selected
          ? DISTRICT_SHAPES.filter((s) => s.district === selected).map((s) => (
              <path
                key={s.district}
                d={s.path}
                fill="rgba(15, 23, 42, 0.08)"
                stroke="#0f172a"
                strokeWidth={2.2}
                strokeLinejoin="round"
                pointerEvents="none"
              />
            ))
          : null}

        {/* Click / hover targets. */}
        {DISTRICT_SHAPES.map((s) => (
          <path
            key={s.district}
            d={s.path}
            fill="transparent"
            className="cursor-pointer outline-none focus-visible:stroke-foreground"
            role="button"
            tabIndex={0}
            aria-label={`${s.district}: ${(byDistrict.get(s.district)?.online.customers ?? 0).toLocaleString()} delivery customers`}
            aria-pressed={selected === s.district}
            onPointerMove={(event) => districtTip(event, s.district)}
            onPointerLeave={() => setTip(null)}
            onClick={() => onSelect(selected === s.district ? null : s.district)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(selected === s.district ? null : s.district);
              }
            }}
          />
        ))}

        {showShops
          ? shopDots.map(({ x, y, r, at, shop }) => {
              return (
                <g key={shop.key}>
                  {Math.hypot(x - at.x, y - at.y) > 2 ? (
                    <line
                      x1={at.x}
                      y1={at.y}
                      x2={x}
                      y2={y}
                      stroke={SHOP_TEAL}
                      strokeWidth={1.5}
                      pointerEvents="none"
                    />
                  ) : null}
                <circle
                  cx={x}
                  cy={y}
                  r={r}
                  fill={SHOP_TEAL}
                  fillOpacity={0.88}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  className="cursor-default"
                  onPointerMove={(event) => shopTip(event, shop)}
                  onPointerLeave={() => setTip(null)}
                />
                </g>
              );
            })
          : null}
        {view === "heatmap"
          ? null
          : DISTRICT_SHAPES.map((s) => (
          <text
            key={s.district}
            x={s.center.x}
            y={s.center.y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={10}
            fontWeight={600}
            fill="#111827"
            stroke="#ffffff"
            strokeWidth={2.5}
            paintOrder="stroke"
            pointerEvents="none"
          >
            {s.district}
          </text>
          ))}

      </svg>

      {tip ? (
        <div
          className="bg-popover text-popover-foreground pointer-events-none absolute z-10 min-w-44 rounded-md border px-3 py-2 text-xs shadow-md"
          style={{
            left: Math.max(0, Math.min(tip.x + 14, tip.width - 190)),
            top: tip.y + 14,
          }}
        >
          <p className="mb-1 text-sm font-semibold">{tip.title}</p>
          {tip.lines.map(([label, value]) => (
            <p key={label} className="flex justify-between gap-4">
              <span className="text-muted-foreground">{label}</span>
              <span className="font-medium tabular-nums">{value}</span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
