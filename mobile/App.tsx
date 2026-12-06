import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { SosOverlay } from './src/components/SosOverlay';
import { fetchAppConfig, fetchI18nBundles } from './src/config';
import { I18nProvider } from './src/i18n';
import { DetailsScreen } from './src/screens/DetailsScreen';
import { MainScreen } from './src/screens/MainScreen';
import { ScanScreen } from './src/screens/ScanScreen';
import { SessionController } from './src/session';
import type {
  AppConfig,
  I18nBundles,
  Language,
  PairingPayload,
  Profile,
} from './src/types';
import { colors, spacing } from './src/ui/theme';

type BootState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; config: AppConfig; bundles: I18nBundles };

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <BootGate />
    </SafeAreaProvider>
  );
}

function BootGate() {
  const [boot, setBoot] = useState<BootState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setBoot({ status: 'loading' });
    (async () => {
      try {
        const config = await fetchAppConfig();
        const bundles = await fetchI18nBundles(
          config.mobile.request_timeout_s * 1000,
        );
        if (!cancelled) {
          setBoot({ status: 'ready', config, bundles });
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        const message =
          error instanceof Error && error.name === 'AbortError'
            ? 'The server did not respond. Check the connection and try again.'
            : 'Could not load AccessAI settings from the server.';
        setBoot({ status: 'error', message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (boot.status === 'loading') {
    return (
      <SafeAreaView style={styles.boot}>
        <Text style={styles.bootTitle}>AccessAI</Text>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.bootBody}>Loading settings…</Text>
      </SafeAreaView>
    );
  }

  if (boot.status === 'error') {
    return (
      <SafeAreaView style={styles.boot}>
        <Text style={styles.bootTitle}>AccessAI</Text>
        <Text style={styles.bootBody}>{boot.message}</Text>
        <Text
          accessibilityRole="button"
          accessibilityLabel="Retry"
          onPress={() => setAttempt((value) => value + 1)}
          style={styles.retry}
        >
          Retry
        </Text>
      </SafeAreaView>
    );
  }

  return <LoadedApp config={boot.config} bundles={boot.bundles} />;
}

function LoadedApp({ config, bundles }: { config: AppConfig; bundles: I18nBundles }) {
  const [controller] = useState(() => new SessionController(config, bundles));
  const [state, setState] = useState(controller.getState());
  const [pendingQr, setPendingQr] = useState<PairingPayload | null>(null);
  const [uiLanguage, setUiLanguage] = useState<Language>(state.language);

  useEffect(() => {
    const unsubscribe = controller.subscribe(() => {
      setState(controller.getState());
    });
    void controller.init();
    return unsubscribe;
  }, [controller]);

  useEffect(() => {
    setUiLanguage(state.language);
  }, [state.language]);

  useEffect(() => {
    if (state.session && pendingQr) {
      setPendingQr(null);
    }
  }, [pendingQr, state.session]);

  const pair = async (profile: Profile) => {
    if (!pendingQr) {
      return;
    }
    await controller.pair(profile, pendingQr);
    setPendingQr(null);
  };

  const changeLanguage = (lang: Language) => {
    setUiLanguage(lang);
    if (state.session) {
      void controller.updateLanguage(lang);
    }
  };

  let screen: React.ReactNode;
  if (state.session) {
    screen = (
      <MainScreen
        state={state}
        onStart={() => void controller.startAssistance()}
        onStop={() =>
          void controller.stopAssistance({ sendStop: true, reason: 'user' })
        }
        onLanguage={changeLanguage}
        onGps={(enabled) => void controller.updateGps(enabled)}
        onDescriptions={(enabled) => void controller.updateDescriptions(enabled)}
        onSubmitMap={() => void controller.submitMap()}
        onDismissNotice={() => controller.dismissNotice()}
        onDismissSosSent={() => controller.dismissSosSent()}
      />
    );
  } else if (pendingQr) {
    screen = (
      <DetailsScreen
        payload={pendingQr}
        defaults={config.mobile.defaults}
        initialLanguage={uiLanguage}
        onLanguageChange={setUiLanguage}
        onPair={pair}
        onBack={() => setPendingQr(null)}
      />
    );
  } else {
    screen = <ScanScreen onScanned={setPendingQr} />;
  }

  return (
    <I18nProvider bundles={bundles} lang={uiLanguage}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        {screen}
        {state.sos ? (
          <SosOverlay
            sos={state.sos}
            onCancel={(sosId) => void controller.cancelSos(sosId)}
          />
        ) : null}
      </SafeAreaView>
    </I18nProvider>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.background,
  },
  bootTitle: {
    color: colors.text,
    fontSize: 36,
    fontWeight: '900',
  },
  bootBody: {
    color: colors.muted,
    fontSize: 20,
    lineHeight: 28,
    textAlign: 'center',
  },
  retry: {
    color: colors.accent,
    fontSize: 22,
    fontWeight: '800',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: 16,
    overflow: 'hidden',
  },
});
