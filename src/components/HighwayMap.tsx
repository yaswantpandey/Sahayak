import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoPoint } from '../shared/types.ts';

interface Props {
  driverLocation: GeoPoint;
  mechanicLocation?: GeoPoint | null;
  searchRadiusKm?: number | null;
  interactivePin?: boolean;
  onPinChange?: (point: GeoPoint) => void;
  heightClass?: string;
  driverLabel?: string;
  mechanicLabel?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeDotIcon(color: string, label: string) {
  const safeLabel = escapeHtml(label);
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#B91C1C';
  return L.divIcon({
    className: 'sahayak-map-pin',
    html: `<div style="display:inline-flex;align-items:center;gap:6px;width:max-content;transform:translate(-10px,-10px);white-space:nowrap;"><span style="width:20px;height:20px;min-width:20px;min-height:20px;flex-shrink:0;border-radius:9999px;background:${safeColor};border:3px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.45);display:block;"></span><span style="background:#0f172a;color:#fff;font-size:11px;font-weight:700;line-height:1.2;padding:3px 7px;border-radius:6px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.28);">${safeLabel}</span></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

export function HighwayMap({
  driverLocation,
  mechanicLocation,
  searchRadiusKm,
  interactivePin = false,
  onPinChange,
  heightClass = 'h-64',
  driverLabel = 'Truck',
  mechanicLabel = 'Mechanic',
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onPinChangeRef = useRef(onPinChange);
  onPinChangeRef.current = onPinChange;
  const [tileWarning, setTileWarning] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [driverLocation.lat, driverLocation.lng],
      zoom: 12,
      zoomControl: true,
    });

    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors',
    });
    tiles.on('tileerror', () => {
      setTileWarning(true);
    });
    tiles.addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    if (interactivePin) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        if (onPinChangeRef.current) {
          onPinChangeRef.current({
            lat: Number(e.latlng.lat.toFixed(5)),
            lng: Number(e.latlng.lng.toFixed(5)),
          });
        }
      });
    }

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, [interactivePin]);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const driverMarker = L.marker([driverLocation.lat, driverLocation.lng], {
      icon: makeDotIcon('#B91C1C', driverLabel),
      draggable: interactivePin,
    }).addTo(group);

    if (interactivePin) {
      driverMarker.on('dragend', () => {
        const pos = driverMarker.getLatLng();
        if (onPinChangeRef.current) {
          onPinChangeRef.current({
            lat: Number(pos.lat.toFixed(5)),
            lng: Number(pos.lng.toFixed(5)),
          });
        }
      });
    }

    if (searchRadiusKm && !mechanicLocation) {
      L.circle([driverLocation.lat, driverLocation.lng], {
        radius: searchRadiusKm * 1000,
        color: '#B91C1C',
        weight: 1.5,
        fillColor: '#B91C1C',
        fillOpacity: 0.08,
      }).addTo(group);
    }

    if (mechanicLocation) {
      L.marker([mechanicLocation.lat, mechanicLocation.lng], {
        icon: makeDotIcon('#047857', mechanicLabel),
      }).addTo(group);

      L.polyline(
        [
          [mechanicLocation.lat, mechanicLocation.lng],
          [driverLocation.lat, driverLocation.lng],
        ],
        {
          color: '#0F172A',
          weight: 3,
          dashArray: '8 6',
        }
      ).addTo(group);

      const bounds = L.latLngBounds([
        [driverLocation.lat, driverLocation.lng],
        [mechanicLocation.lat, mechanicLocation.lng],
      ]);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14 });
    } else {
      map.setView([driverLocation.lat, driverLocation.lng], searchRadiusKm ? 10 : 13);
    }
  }, [
    driverLocation.lat,
    driverLocation.lng,
    mechanicLocation?.lat,
    mechanicLocation?.lng,
    searchRadiusKm,
    interactivePin,
    driverLabel,
    mechanicLabel,
  ]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <div ref={containerRef} className={`w-full ${heightClass} z-0`} />
      {tileWarning && (
        <div className="pointer-events-none absolute top-2 left-2 right-2 z-[400] rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-white">
          Low-network mode: map tiles unavailable · Pin {driverLocation.lat.toFixed(4)},{' '}
          {driverLocation.lng.toFixed(4)}
        </div>
      )}
    </div>
  );
}
