import { useAppData } from "../lib/appdata";
import type { Language } from "../types";

export function LanguageSelect({ compact = false }: { compact?: boolean }) {
  const { lang, setLang, languages, t } = useAppData();

  return (
    <label className={`lang-select${compact ? " compact" : ""}`}>
      <select
        value={lang}
        aria-label={t("ui.dashboard.language")}
        title={t("ui.dashboard.language")}
        onChange={(event) => setLang(event.target.value as Language)}
      >
        {languages.map((item) => (
          <option key={item.code} value={item.code}>
            {item.name}
          </option>
        ))}
      </select>
    </label>
  );
}
