import { Link } from "react-router-dom";
import {
  ArchitectureStudy,
  ExplodedSection,
  moveLight,
  useEditorialCopy,
} from "../components/Architecture";
import { BuildingMap3D } from "../components/BuildingMap3D";
import { QrPanel } from "../components/QrPanel";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { usePairing } from "../lib/usePairing";

export function Home() {
  const { session } = useAuth();
  const { t, config } = useAppData();
  const copy = useEditorialCopy();
  const isAdmin = session?.kind === "admin";

  const { data, error, busy, paired, create } = usePairing({
    autoStart: false,
    onPaired: () => undefined,
  });

  const started = Boolean(data) || Boolean(error) || busy || paired;

  return (
    <div className="home">
      <section className="hero" id="overview">
        <div className="hero-copy">
          <span className="eyebrow">{t("ui.dashboard.title")}</span>
          <h1>{copy.title}</h1>
          <p>{copy.intro}</p>
          <div className="home-actions">
            <Link
              to={isAdmin ? "/admin" : "/user"}
              className="btn primary"
              onPointerMove={moveLight}
            >
              {isAdmin
                ? t("ui.dashboard.open_admin")
                : t("ui.dashboard.open_live")}
              <span aria-hidden="true">↗</span>
            </Link>
            <a href="#building-map" className="btn ghost">
              {t("ui.dashboard.building_map")}
              <span aria-hidden="true">↓</span>
            </a>
          </div>
        </div>
        <ArchitectureStudy />
      </section>

      <nav className="floor-navigation" aria-label={t("ui.dashboard.overview")}>
        <a href="#overview"><span aria-hidden="true">01</span>{t("ui.dashboard.overview")}</a>
        <a href="#building-map"><span aria-hidden="true">02</span>{t("ui.dashboard.building_map")}</a>
        <a href="#pair-phone"><span aria-hidden="true">03</span>{t("ui.dashboard.pair_new")}</a>
        <a href="#session-status"><span aria-hidden="true">04</span>{t("ui.dashboard.status")}</a>
      </nav>

      <section className="map-gallery" id="building-map" aria-labelledby="map-gallery-title">
        <header className="gallery-heading">
          <h2 id="map-gallery-title">{t("ui.dashboard.building_map")}</h2>
        </header>
        <div className="gallery-grid">
          <BuildingMap3D />
          <figure className="section-study" aria-hidden="true">
            <ExplodedSection />
            <figcaption>{copy.section}</figcaption>
          </figure>
        </div>
      </section>

      <section className="home-grid">
        <article className="card pair-card" id="pair-phone">
          <header className="card-head">
            <h2>{t("ui.dashboard.pair_new")}</h2>
          </header>

          {!started ? (
            <div className="pair-start">
              <p>{t("ui.dashboard.user_login_hint")}</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => void create()}
              >
                {t("ui.dashboard.pair_to_phone")}
              </button>
            </div>
          ) : (
            <QrPanel
              data={data}
              error={error}
              busy={busy}
              paired={paired}
              minutes={Math.ceil(config.pairing_ttl_s / 60)}
              onRetry={create}
              compact
            />
          )}
        </article>

        <article className="card info-card" id="session-status" onPointerMove={moveLight}>
          <header className="card-head">
            <h2>{t("ui.dashboard.status")}</h2>
          </header>
          <dl className="info-list">
            <div>
              <dt>{t("ui.dashboard.user")}</dt>
              <dd>
                {session?.kind === "admin"
                  ? t("ui.dashboard.admin")
                  : session?.userId ?? "—"}
              </dd>
            </div>
            <div>
              <dt>{t("ui.dashboard.live_video")}</dt>
              <dd>
                {config.video.width}×{config.video.height} @{" "}
                {config.video.fps} fps
              </dd>
            </div>
          </dl>
        </article>
      </section>
    </div>
  );
}
