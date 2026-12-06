import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '../i18n';
import type { Language, SessionState } from '../types';
import { LANGUAGES } from '../types';
import { Button } from '../ui/Button';
import { ChoiceGrid, ToggleRow } from '../ui/Controls';
import { colors, radius, spacing } from '../ui/theme';

function StatusRow({
  label,
  status,
  color,
}: {
  label: string;
  status: string;
  color: string;
}) {
  return (
    <View
      style={styles.statusRow}
      accessible
      accessibilityLabel={`${label}: ${status}`}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.statusLabel}>{label}</Text>
      <Text style={[styles.statusValue, { color }]}>{status}</Text>
    </View>
  );
}

export function MainScreen({
  state,
  onStart,
  onStop,
  onLanguage,
  onGps,
  onDescriptions,
  onSubmitMap,
  onDismissNotice,
  onDismissSosSent,
}: {
  state: SessionState;
  onStart: () => void;
  onStop: () => void;
  onLanguage: (lang: Language) => void;
  onGps: (enabled: boolean) => void;
  onDescriptions: (enabled: boolean) => void;
  onSubmitMap: () => void;
  onDismissNotice: () => void;
  onDismissSosSent: () => void;
}) {
  const { t, languageLabel } = useI18n();
  const session = state.session;
  if (!session) {
    return null;
  }

  const serverStatus = state.connected
    ? t('ui.phone.connected')
    : state.connecting
      ? t('ui.phone.reconnecting')
      : t('ui.phone.disconnected');
  const serverColor = state.connected
    ? colors.connected
    : state.connecting
      ? colors.warning
      : colors.disconnected;

  const glassesStatus = state.piConnected
    ? t('ui.phone.connected')
    : t('ui.phone.disconnected');
  const voiceMissing = state.missingVoices.includes(state.language);

  const confirmStop = () => {
    Alert.alert(t('ui.phone.stop_confirm_title'), t('ui.phone.stop_confirm_body'), [
      { text: t('ui.common.cancel'), style: 'cancel' },
      {
        text: t('ui.phone.stop_pairing'),
        style: 'destructive',
        onPress: onStop,
      },
    ]);
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.header}>
        <Text style={styles.appName}>{t('ui.phone.app_name')}</Text>
        <Text style={styles.profile}>
          {t('ui.phone.profile', { name: session.profile.name })}
        </Text>
      </View>

      <View style={styles.card}>
        <StatusRow
          label={t('ui.phone.server')}
          status={serverStatus}
          color={serverColor}
        />
        <StatusRow
          label={t('ui.phone.glasses')}
          status={glassesStatus}
          color={state.piConnected ? colors.connected : colors.disconnected}
        />
        <View style={styles.divider} />
        <Text
          style={[styles.sessionStatus, state.running ? styles.runningText : styles.idleText]}
          accessibilityLiveRegion="polite"
        >
          {state.running ? t('ui.phone.status_running') : t('ui.phone.status_idle')}
        </Text>
        {state.running && state.piConnected ? (
          <Text style={styles.streaming}>{t('ui.phone.streaming')}</Text>
        ) : null}
      </View>

      {state.notice ? (
        <View style={styles.notice} accessibilityLiveRegion="assertive">
          <Text style={styles.noticeText}>{state.notice}</Text>
          <Button
            label={t('ui.phone.dismiss')}
            onPress={onDismissNotice}
            variant="secondary"
            accessibilityLabel={t('ui.phone.dismiss')}
            style={styles.compactButton}
          />
        </View>
      ) : null}

      {state.sosSent ? (
        <View style={styles.sosSent} accessibilityLiveRegion="assertive">
          <Text style={styles.sosSentTitle}>{t('ui.phone.sos_sent_title')}</Text>
          <Text style={styles.noticeText}>{t('ui.phone.sos_sent_body')}</Text>
          <Button
            label={t('ui.phone.dismiss')}
            onPress={onDismissSosSent}
            variant="secondary"
            accessibilityLabel={t('ui.phone.sos_sent_title')}
            style={styles.compactButton}
          />
        </View>
      ) : null}

      {voiceMissing ? (
        <View style={styles.warning} accessibilityLiveRegion="polite">
          <Text style={styles.warningText}>
            {t('ui.phone.voice_missing', {
              language: languageLabel(state.language),
            })}
          </Text>
          <Text style={styles.warningHint}>{t('ui.phone.voice_missing_hint')}</Text>
        </View>
      ) : null}

      {state.mapNotice ? (
        <View style={styles.mapNotice} accessibilityLiveRegion="polite">
          <Text style={styles.mapNoticeText}>{state.mapNotice}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t('ui.phone.language')}</Text>
        <ChoiceGrid
          options={LANGUAGES}
          value={state.language}
          onChange={onLanguage}
          labelFor={(option) => languageLabel(option)}
        />
      </View>

      <ToggleRow
        label={t('ui.phone.gps')}
        value={state.gpsEnabled}
        onValueChange={onGps}
        onText={t('ui.phone.on')}
        offText={t('ui.phone.off')}
      />

      <ToggleRow
        label={t('ui.phone.descriptions')}
        value={state.descriptionEnabled}
        onValueChange={onDescriptions}
        onText={t('ui.phone.on')}
        offText={t('ui.phone.off')}
      />

      {!state.running && !state.starting ? (
        <Text style={styles.hint}>{t('ui.phone.idle_hint')}</Text>
      ) : null}

      {state.running ? (
        <Button
          label={t('ui.phone.stop_pairing')}
          onPress={confirmStop}
          variant="danger"
          accessibilityLabel={t('ui.phone.stop_pairing')}
          accessibilityHint={t('ui.phone.stop_confirm_body')}
          style={styles.fullButton}
        />
      ) : (
        <Button
          label={state.starting ? t('ui.phone.connecting') : t('ui.phone.start')}
          onPress={onStart}
          disabled={state.starting}
          accessibilityLabel={t('ui.phone.start')}
          accessibilityHint={t('ui.phone.idle_hint')}
          style={styles.fullButton}
        />
      )}

      <Button
        label={t('ui.phone.submit_map')}
        onPress={onSubmitMap}
        variant="secondary"
        disabled={!state.running || !state.connected}
        accessibilityLabel={t('ui.phone.submit_map')}
        style={styles.fullButton}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  header: {
    gap: spacing.xs,
  },
  appName: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '900',
  },
  profile: {
    color: colors.muted,
    fontSize: 18,
  },
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  statusLabel: {
    color: colors.muted,
    fontSize: 19,
    flex: 1,
  },
  statusValue: {
    fontSize: 19,
    fontWeight: '800',
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.xs,
  },
  sessionStatus: {
    fontSize: 20,
    fontWeight: '800',
  },
  runningText: {
    color: colors.accent,
  },
  idleText: {
    color: colors.muted,
  },
  streaming: {
    color: colors.muted,
    fontSize: 16,
  },
  notice: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.warning,
    backgroundColor: colors.card,
  },
  noticeText: {
    color: colors.text,
    fontSize: 18,
    lineHeight: 26,
  },
  sosSent: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.danger,
    backgroundColor: colors.card,
  },
  sosSentTitle: {
    color: colors.danger,
    fontSize: 24,
    fontWeight: '900',
  },
  warning: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.warning,
    backgroundColor: colors.card,
  },
  warningText: {
    color: colors.warning,
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 26,
  },
  warningHint: {
    color: colors.muted,
    fontSize: 16,
    lineHeight: 24,
  },
  mapNotice: {
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: colors.card,
  },
  mapNoticeText: {
    color: colors.accent,
    fontSize: 18,
    fontWeight: '700',
  },
  compactButton: {
    minHeight: 54,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.lg,
  },
  section: {
    gap: spacing.sm,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 17,
    fontWeight: '700',
  },
  hint: {
    color: colors.muted,
    fontSize: 17,
    textAlign: 'center',
  },
  fullButton: {
    width: '100%',
  },
});
