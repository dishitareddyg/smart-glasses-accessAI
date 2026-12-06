import React from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '../i18n';
import type { SosPending } from '../types';
import { Button } from '../ui/Button';
import { colors, radius, spacing } from '../ui/theme';

export function SosOverlay({
  sos,
  onCancel,
}: {
  sos: SosPending;
  onCancel: (sosId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => undefined}
    >
      <View style={styles.backdrop}>
        <View style={styles.panel} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {t('ui.phone.sos')}
          </Text>
          <Text style={styles.countdown} accessibilityLiveRegion="assertive">
            {t('ui.phone.sos_pending', { seconds: sos.secondsLeft })}
          </Text>
          <Button
            label={t('ui.phone.sos_cancel')}
            onPress={() => onCancel(sos.sosId)}
            variant="danger"
            accessibilityLabel={t('ui.phone.sos_cancel')}
            style={styles.cancel}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 13, 26, 0.94)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  panel: {
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius,
    borderWidth: 3,
    borderColor: colors.danger,
    backgroundColor: colors.card,
  },
  title: {
    color: colors.danger,
    fontSize: 40,
    fontWeight: '900',
    textAlign: 'center',
  },
  countdown: {
    color: colors.text,
    fontSize: 26,
    lineHeight: 36,
    fontWeight: '700',
    textAlign: 'center',
  },
  cancel: {
    minHeight: 92,
    width: '100%',
  },
});
