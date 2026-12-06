import React, { createContext, useContext, useMemo } from 'react';

import type { I18nBundle, I18nBundles, Language } from './types';

type Variables = Record<string, string | number>;

export function translate(
  bundles: I18nBundles,
  lang: Language,
  key: string,
  variables?: Variables,
): string {
  const read = (bundle: I18nBundle | undefined): unknown => {
    if (!bundle) {
      return undefined;
    }
    let value: unknown = bundle;
    for (const part of key.split('.')) {
      if (!value || typeof value !== 'object') {
        return undefined;
      }
      value = (value as Record<string, unknown>)[part];
    }
    return value;
  };

  const found = read(bundles[lang]) ?? read(bundles.en);
  if (typeof found !== 'string') {
    return key;
  }
  if (!variables) {
    return found;
  }
  return found.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? String(variables[name]) : match,
  );
}

type I18nValue = {
  bundles: I18nBundles;
  lang: Language;
  t: (key: string, variables?: Variables) => string;
  languageLabel: (lang: Language) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({
  bundles,
  lang,
  children,
}: {
  bundles: I18nBundles;
  lang: Language;
  children: React.ReactNode;
}) {
  const value = useMemo<I18nValue>(
    () => ({
      bundles,
      lang,
      t: (key, variables) => translate(bundles, lang, key, variables),
      languageLabel: (target) => bundles[target]?.meta?.name ?? target,
    }),
    [bundles, lang],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return value;
}
