import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { LanguageSelect } from "../components/LanguageSelect";
import { useAppData } from "../lib/appdata";
import { ApiError, pair } from "../lib/api";
import type { Language } from "../types";

type UserType = "casual" | "visually_impaired" | "handicapped";

const USER_TYPES: UserType[] = [
  "casual",
  "visually_impaired",
  "handicapped",
];

export function PairPage() {
  const [params] = useSearchParams();
  const code = (params.get("code") ?? "").trim();
  const { t, lang, languages } = useAppData();

  const [name, setName] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [userType, setUserType] = useState<UserType>("casual");
  const [height, setHeight] = useState("170");
  const [phoneLang, setPhoneLang] = useState<Language>(lang);
  const [gpsEnabled, setGpsEnabled] = useState(true);
  const [deviceId, setDeviceId] = useState("glasses-1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!code || busy) return;

    const heightCm = Number(height);
    if (!Number.isFinite(heightCm) || heightCm <= 0) {
      setError(t("ui.pairing.failed"));
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const result = await pair({
        code,
        name: name.trim(),
        emergency_contact: emergencyContact.trim(),
        user_type: userType,
        height_cm: heightCm,
        language: phoneLang,
        gps_enabled: gpsEnabled,
        device_id: deviceId.trim(),
      });
      setUserId(result.user_id);
      setDone(true);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const detail = cause.message.toLowerCase();
        if (cause.status === 404) setError(t("ui.pairing.invalid"));
        else if (cause.status === 409 && detail.includes("device"))
          setError(t("ui.pairing.device_taken"));
        else if (cause.status === 409 && detail.includes("maximum"))
          setError(t("ui.pairing.full"));
        else if (cause.status === 409 && detail.includes("already"))
          setError(t("ui.pairing.invalid"));
        else setError(t("ui.pairing.failed"));
      } else {
        setError(t("ui.pairing.failed"));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="pair-page" lang={lang}>
      <div className="pair-topbar">
        <span className="pair-brand">
          <span className="brand-mark" aria-hidden="true">
            <span className="brand-lens" />
            <span className="brand-lens right" />
          </span>
          <span className="brand-text">AccessAI</span>
        </span>
        <LanguageSelect compact />
      </div>

      <div className="pair-card">
        {done ? (
          <div className="pair-success">
            <div className="qr-success-icon" aria-hidden="true">
              ✓
            </div>
            <h1>{t("ui.pairing.paired")}</h1>
            <p>{t("ui.pairing.return_hint")}</p>
            {userId ? <code className="pair-uid">{userId}</code> : null}
          </div>
        ) : !code ? (
          <div className="pair-success">
            <h1>{t("ui.pairing.invalid")}</h1>
            <p>{t("ui.pairing.return_hint")}</p>
          </div>
        ) : (
          <form className="pair-form" onSubmit={submit}>
            <header className="pair-head">
              <h1>{t("ui.phone.pairing_title")}</h1>
              <p>{t("ui.phone.pairing_hint")}</p>
            </header>

            <label className="field">
              <span>{t("ui.phone.name")}</span>
              <input
                type="text"
                value={name}
                maxLength={200}
                onChange={(event) => setName(event.target.value)}
                required
              />
            </label>

            <label className="field">
              <span>{t("ui.phone.emergency_contact")}</span>
              <input
                type="text"
                value={emergencyContact}
                maxLength={200}
                onChange={(event) => setEmergencyContact(event.target.value)}
                required
              />
            </label>

            <div className="field-row">
              <label className="field">
                <span>{t("ui.phone.user_type")}</span>
                <select
                  value={userType}
                  onChange={(event) =>
                    setUserType(event.target.value as UserType)
                  }
                >
                  {USER_TYPES.map((item) => (
                    <option key={item} value={item}>
                      {t(`ui.phone.user_type_${item}`)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>{t("ui.phone.language")}</span>
                <select
                  value={phoneLang}
                  onChange={(event) =>
                    setPhoneLang(event.target.value as Language)
                  }
                >
                  {languages.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="field-row">
              <label className="field">
                <span>{t("ui.phone.height")}</span>
                <input
                  type="number"
                  min="1"
                  max="300"
                  step="0.1"
                  value={height}
                  onChange={(event) => setHeight(event.target.value)}
                  required
                />
              </label>

              <label className="field">
                <span>{t("ui.phone.device_id")}</span>
                <input
                  type="text"
                  value={deviceId}
                  maxLength={128}
                  onChange={(event) => setDeviceId(event.target.value)}
                  required
                />
              </label>
            </div>

            <label className="checkbox">
              <input
                type="checkbox"
                checked={gpsEnabled}
                onChange={(event) => setGpsEnabled(event.target.checked)}
              />
              <span>{t("ui.phone.gps")}</span>
            </label>

            {error ? <p className="form-error">{error}</p> : null}

            <button type="submit" className="btn primary wide" disabled={busy}>
              {busy ? t("ui.common.loading") : t("ui.phone.pair")}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
