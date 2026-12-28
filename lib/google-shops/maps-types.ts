import type { Point } from "./types";

// The subset of the browser Maps SDK used by the rank map. This module has no runtime code.
export interface MapListener { remove(): void }
export interface LatLng { lat(): number; lng(): number }
export interface MapMouseEvent { latLng: LatLng | null }
export interface MapBounds {
  extend(point: Point): void;
  getNorthEast(): LatLng;
  getSouthWest(): LatLng;
}
export interface ShopMap {
  __boundsFit?: boolean;
  setCenter(point: Point): void;
  setZoom(zoom: number): void;
  fitBounds(bounds: MapBounds, padding?: number): void;
  addListener(event: string, handler: (event: MapMouseEvent) => void): MapListener;
}
export interface MapMarker {
  map?: ShopMap | null;
  setMap?: (map: ShopMap | null) => void;
  addListener(event: string, handler: () => void): MapListener;
}
interface Overlay {
  __listeners?: MapListener[];
  setMap(map: ShopMap | null): void;
  setEditable(value: boolean): void;
  setDraggable(value: boolean): void;
  addListener(event: string, handler: () => void): MapListener;
}
export interface MapPolygon extends Overlay {
  setPath(points: Point[]): void;
  getPath(): { getArray(): LatLng[]; addListener(event: string, handler: () => void): MapListener };
}
export interface MapCircle extends Overlay { getCenter(): LatLng | undefined; getRadius(): number }
export interface MapRectangle extends Overlay { getBounds(): MapBounds | undefined; setBounds(bounds: MapBounds): void }
export type MapOverlay = MapPolygon | MapCircle | MapRectangle;
type MapOptions = { center: Point; zoom: number; mapId: string; disableDefaultUI?: boolean; zoomControl?: boolean; mapTypeControl?: boolean; streetViewControl?: boolean };
type OverlayOptions = { map: ShopMap | null; strokeColor: string; strokeOpacity: number; strokeWeight: number; fillColor: string; fillOpacity: number; editable: boolean; draggable: boolean };
type MarkerOptions = { map: ShopMap | null; position: Point; title?: string; zIndex?: number; clickable?: boolean; label?: string | { text: string; color: string; fontSize?: string; fontWeight?: string }; icon?: { path?: string | number; scale?: number; fillColor?: string; fillOpacity?: number; strokeColor?: string; strokeWeight?: number; url?: string; scaledSize?: object; anchor?: object } };
export interface MapsSdk {
  places?: object;
  Map: new (element: HTMLElement, options: MapOptions) => ShopMap;
  Marker: new (options: MarkerOptions) => MapMarker;
  marker: { AdvancedMarkerElement: new (options: Omit<MarkerOptions, "icon" | "label"> & { content: HTMLElement }) => MapMarker };
  Polygon: new (options: OverlayOptions & { path: Point[] }) => MapPolygon;
  Circle: new (options: OverlayOptions & { center: Point; radius: number }) => MapCircle;
  Rectangle: new (options: OverlayOptions & { bounds: MapBounds }) => MapRectangle;
  LatLngBounds: new (southWest?: Point, northEast?: Point) => MapBounds;
  Size: new (width: number, height: number) => object;
  Point: new (x: number, y: number) => object;
  SymbolPath: { CIRCLE: string | number };
}
declare global {
  interface Window {
    google: { maps: MapsSdk };
    __gmapsLoading?: boolean;
  }
}
