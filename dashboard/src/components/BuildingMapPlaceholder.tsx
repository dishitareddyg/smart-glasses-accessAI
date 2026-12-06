import { useAppData } from "../lib/appdata";

export function BuildingMapPlaceholder() {
  const { t } = useAppData();

  return (
    <div className="map-placeholder">
      <div className="map-grid" aria-hidden="true" />
      <svg
        className="map-plan"
        viewBox="0 0 520 300"
        role="img"
        aria-label={t("ui.dashboard.building_map")}
      >
        <g fill="none" stroke="currentColor" strokeWidth="3">
          <path d="M40 40 H480 V260 H40 Z" />
          <path d="M40 150 H200 M200 40 V260" />
          <path d="M330 40 V130 M330 190 V260 M330 160 H480" />
          <path d="M240 150 H300" strokeDasharray="8 8" />
        </g>
        <g fill="currentColor" opacity="0.12">
          <rect x="40" y="40" width="160" height="110" rx="6" />
          <rect x="200" y="40" width="130" height="220" rx="6" />
          <rect x="330" y="40" width="150" height="90" rx="6" />
          <rect x="330" y="190" width="150" height="70" rx="6" />
        </g>
        <g className="map-pulse">
          <circle cx="265" cy="150" r="10" fill="#4ade80" opacity="0.35" />
          <circle cx="265" cy="150" r="4" fill="#4ade80" />
        </g>
      </svg>

      <div className="map-placeholder-text">
        <span className="badge-soft">M6</span>
        <strong>{t("ui.dashboard.building_map")}</strong>
        <span>{t("ui.dashboard.building_map_placeholder")}</span>
      </div>
    </div>
  );
}
