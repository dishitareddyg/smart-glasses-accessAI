import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useAppData } from "../lib/appdata";
import type { PairNewResponse } from "../types";

interface QrPanelProps {
  data: PairNewResponse | null;
  error: string | null;
  busy: boolean;
  paired: boolean;
  minutes: number;
  onRetry: () => void;
  compact?: boolean;
}

function useQrDataUrl(url: string | null | undefined): string {
  const [source, setSource] = useState("");

  useEffect(() => {
    let active = true;
    if (!url) {
      setSource("");
      return;
    }

    void QRCode.toDataURL(url, {
      margin: 1,
      width: 300,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1020", light: "#ffffff" },
    })
      .then((value) => {
        if (active) setSource(value);
      })
      .catch(() => {
        if (active) setSource("");
      });

    return () => {
      active = false;
    };
  }, [url]);

  return source;
}

export function QrPanel({
  data,
  error,
  busy,
  paired,
  minutes,
  onRetry,
  compact = false,
}: QrPanelProps) {
  const { t } = useAppData();
  const source = useQrDataUrl(data?.qr_payload.url);

  if (paired) {
    return (
      <div className="qr-panel qr-panel-success">
        <div className="qr-success-icon" aria-hidden="true">
          ✓
        </div>
        <strong>{t("ui.pairing.paired")}</strong>
      </div>
    );
  }

  if (error) {
    return (
      <div className="qr-panel">
        <p className="form-error">{error}</p>
        <button type="button" className="btn" onClick={onRetry}>
          {t("ui.common.retry")}
        </button>
      </div>
    );
  }

  return (
    <div className={`qr-panel${compact ? " qr-panel-compact" : ""}`}>
      <div className="qr-frame">
        {source ? (
          <img src={source} alt={t("ui.pairing.title")} width={240} height={240} />
        ) : (
          <div className="qr-placeholder">
            <span className="spinner" />
          </div>
        )}
      </div>

      {data ? (
        <>
          <div className="qr-code">{t("ui.pairing.code", { code: data.code })}</div>
          <div className="qr-hint">{t("ui.pairing.scan")}</div>
          <div className="qr-waiting">
            <span className="pulse-dot" />
            {busy ? t("ui.common.loading") : t("ui.pairing.waiting")}
          </div>
          <div className="qr-expiry">
            {t("ui.pairing.expires", { minutes })}
          </div>
        </>
      ) : (
        <div className="qr-waiting">
          <span className="spinner" />
          {t("ui.common.loading")}
        </div>
      )}
    </div>
  );
}
