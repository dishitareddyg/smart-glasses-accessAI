import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getConfig, getI18n } from "./api";
import { readStored, writeStored } from "./storage";
import type { AppConfig, I18nBundle, Language } from "../types";
import { LANGUAGES } from "../types";
import { BootError, BootScreen } from "../components/Boot";

type Vars = Record<string, string | number>;
type BundleMap = Partial<Record<Language, I18nBundle>>;

interface AppDataValue {
  config: AppConfig;
  lang: Language;
  setLang: (lang: Language) => void;
  languages: { code: Language; name: string }[];
  bundleFor: (lang: Language) => I18nBundle;
  t: (path: string, vars?: Vars) => string;
  tf: (lang: Language, path: string, vars?: Vars) => string;
}

const AppDataContext = createContext<AppDataValue | null>(null);

function lookup(bundle: I18nBundle | undefined, path: string): string | undefined {
  if (!bundle) return undefined;
  let value: unknown = bundle;
  for (const part of path.split(".")) {
    if (
      value !== null &&
      typeof value === "object" &&
      part in (value as Record<string, unknown>)
    ) {
      value = (value as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof value === "string" ? value : undefined;
}

function format(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [bundles, setBundles] = useState<BundleMap>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [lang, setLangState] = useState<Language>(() => {
    const stored = readStored<Language>("accessai.lang");
    return stored === "hi" || stored === "kn" ? stored : "en";
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const [cfg, english] = await Promise.all([
          getConfig(),
          getI18n("en"),
        ]);
        const others = await Promise.allSettled([
          getI18n("hi"),
          getI18n("kn"),
        ]);
        if (!active) return;

        const next: BundleMap = { en: english };
        const [hindi, kannada] = others;
        if (hindi.status === "fulfilled") next.hi = hindi.value;
        if (kannada.status === "fulfilled") next.kn = kannada.value;

        setConfig(cfg);
        setBundles(next);
        setLoading(false);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    writeStored("accessai.lang", next);
  }, []);

  const bundleFor = useCallback(
    (target: Language): I18nBundle =>
      bundles[target] ?? (bundles.en as I18nBundle),
    [bundles],
  );

  const tf = useCallback(
    (target: Language, path: string, vars?: Vars): string => {
      const text =
        lookup(bundles[target], path) ??
        lookup(bundles.en, path) ??
        path;
      return format(text, vars);
    },
    [bundles],
  );

  const t = useCallback(
    (path: string, vars?: Vars): string => tf(lang, path, vars),
    [tf, lang],
  );

  const languages = useMemo(
    () =>
      LANGUAGES.map((code) => ({
        code,
        name: bundles[code]?.meta.name ?? code.toUpperCase(),
      })),
    [bundles],
  );

  const value = useMemo<AppDataValue | null>(() => {
    if (!config) return null;
    return {
      config,
      lang,
      setLang,
      languages,
      bundleFor,
      t,
      tf,
    };
  }, [config, lang, setLang, languages, bundleFor, t, tf]);

  if (loading) return <BootScreen />;

  if (error || !value || !config) {
    const english = bundles.en;
    return (
      <BootError
        title={lookup(english, "ui.common.error") ?? "AccessAI"}
        message={error ?? "Could not load the server configuration."}
        retryLabel={lookup(english, "ui.common.retry") ?? "Retry"}
        onRetry={retry}
      />
    );
  }

  return (
    <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
  );
}

export function useAppData(): AppDataValue {
  const value = useContext(AppDataContext);
  if (!value) throw new Error("useAppData must be used inside AppDataProvider");
  return value;
}
