import { Link } from "react-router-dom";
import { BuildingMap3D } from "../components/BuildingMap3D";
import { QrPanel } from "../components/QrPanel";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { usePairing } from "../lib/usePairing";

export function Home() {
  const { session } = useAuth();
  const { t, config } = useAppData();
  const isAdmin = session?.kind === "admin";

  const { data, error, busy, paired, create } = usePairing({
    autoStart: false,
    onPaired: () => undefined,
  });

  const started = Boolean(data) || Boolean(error) || busy || paired;

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <span className="badge-soft">AccessAI</span>
          <h1>{t("ui.dashboard.title")}</h1>
          <p>{t("ui.dashboard.building_map")}</p>
          <div className="home-actions">
            <Link
              to={isAdmin ? "/admin" : "/user"}
              className="btn primary"
            >
              {isAdmin
                ? t("ui.dashboard.open_admin")
                : t("ui.dashboard.open_live")}
            </Link>
          </div>
        </div>
        <div className="hero-map">
          <BuildingMap3D />
        </div>
      </section>

      <section className="home-grid">
        <article className="card pair-card">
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

        <article className="card info-card">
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
