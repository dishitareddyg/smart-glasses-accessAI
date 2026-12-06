import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useI18n } from '../i18n';
import { parsePairingQr } from '../qr';
import type { PairingPayload } from '../types';
import { Button } from '../ui/Button';
import { colors, radius, spacing } from '../ui/theme';

export function ScanScreen({ onScanned }: { onScanned: (payload: PairingPayload) => void }) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [handled, setHandled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onBarcodeScanned = useCallback(
    (result: BarcodeScanningResult) => {
      if (handled) {
        return;
      }
      setHandled(true);
      try {
        const payload = parsePairingQr(result.data);
        setError(null);
        onScanned(payload);
      } catch {
        setError(t('ui.phone.scan_invalid'));
      }
    },
    [handled, onScanned, t],
  );

  const retry = () => {
    setError(null);
    setHandled(false);
  };

  if (!permission) {
    return (
      <View style={styles.centered}>
        <Text style={styles.loading} accessibilityLiveRegion="polite">
          {t('ui.common.loading')}
        </Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.centered}>
        <Text style={styles.title}>{t('ui.phone.scan_title')}</Text>
        <Text style={styles.body}>{t('ui.phone.camera_permission')}</Text>
        <Button
          label={t('ui.phone.grant_camera')}
          onPress={() => void requestPermission()}
          accessibilityLabel={t('ui.phone.grant_camera')}
          style={styles.fullButton}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.cameraFrame}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handled ? undefined : onBarcodeScanned}
        />
        <View style={styles.scanTarget} pointerEvents="none" />
      </View>
      <View style={styles.panel}>
        <Text style={styles.title}>{t('ui.phone.scan_title')}</Text>
        <Text style={styles.body}>{t('ui.phone.scan_hint')}</Text>
        {error ? (
          <View style={styles.errorBox} accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{error}</Text>
            <Button
              label={t('ui.phone.scan_retry')}
              onPress={retry}
              variant="secondary"
              accessibilityLabel={t('ui.phone.scan_retry')}
            />
          </View>
        ) : (
          <Text style={styles.scanning} accessibilityLiveRegion="polite">
            {t('ui.phone.scanning')}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: spacing.md,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  cameraFrame: {
    flex: 1,
    minHeight: 280,
    borderRadius: radius,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: '#000000',
  },
  scanTarget: {
    position: 'absolute',
    left: '18%',
    right: '18%',
    top: '22%',
    bottom: '22%',
    borderWidth: 4,
    borderColor: colors.accent,
    borderRadius: radius,
  },
  panel: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  title: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
  },
  body: {
    color: colors.muted,
    fontSize: 20,
    lineHeight: 29,
  },
  scanning: {
    color: colors.accent,
    fontSize: 19,
    fontWeight: '700',
  },
  loading: {
    color: colors.text,
    fontSize: 24,
    textAlign: 'center',
  },
  fullButton: {
    width: '100%',
  },
  errorBox: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.danger,
    backgroundColor: colors.card,
  },
  errorText: {
    color: colors.text,
    fontSize: 19,
    lineHeight: 27,
  },
});
