import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ApiError } from '../api';
import { useI18n } from '../i18n';
import type {
  Language,
  MobileDefaults,
  PairingPayload,
  Profile,
  UserType,
} from '../types';
import { LANGUAGES } from '../types';
import { Button } from '../ui/Button';
import { ChoiceGrid, LabeledInput, ToggleRow } from '../ui/Controls';
import { colors, radius, spacing } from '../ui/theme';

const USER_TYPES: readonly UserType[] = ['casual', 'visually_impaired', 'handicapped'];

function pairingError(error: unknown, t: (key: string) => string): string {
  if (error instanceof ApiError) {
    const detail = error.detail.toLowerCase();
    if (error.status === 404) {
      return t('ui.pairing.invalid');
    }
    if (error.status === 409 && detail.includes('device')) {
      return t('ui.pairing.device_taken');
    }
    if (error.status === 409 && detail.includes('maximum')) {
      return t('ui.pairing.full');
    }
  }
  return t('ui.pairing.failed');
}

export function DetailsScreen({
  payload,
  defaults,
  initialLanguage,
  onLanguageChange,
  onPair,
  onBack,
}: {
  payload: PairingPayload;
  defaults: MobileDefaults;
  initialLanguage: Language;
  onLanguageChange: (lang: Language) => void;
  onPair: (profile: Profile) => Promise<void>;
  onBack: () => void;
}) {
  const { t, languageLabel } = useI18n();
  const [name, setName] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [userType, setUserType] = useState<UserType>('casual');
  const [height, setHeight] = useState(String(defaults.height_cm));
  const [deviceId, setDeviceId] = useState(defaults.device_id);
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [gpsEnabled, setGpsEnabled] = useState(defaults.gps_enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const heightValue = Number.parseFloat(height.replace(',', '.'));
  const valid =
    name.trim().length > 0 &&
    emergencyContact.trim().length > 0 &&
    deviceId.trim().length > 0 &&
    Number.isFinite(heightValue) &&
    heightValue > 0 &&
    heightValue <= 300;

  const chooseLanguage = (next: Language) => {
    setLanguage(next);
    onLanguageChange(next);
  };

  const submit = async () => {
    if (!valid || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onPair({
        name: name.trim(),
        emergencyContact: emergencyContact.trim(),
        userType,
        heightCm: heightValue,
        language,
        gpsEnabled,
        deviceId: deviceId.trim(),
      });
    } catch (caught) {
      setError(pairingError(caught, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.headerRow}>
        <Button
          label={t('ui.common.back')}
          onPress={onBack}
          variant="ghost"
          accessibilityLabel={t('ui.common.back')}
          style={styles.backButton}
        />
      </View>

      <View style={styles.heading}>
        <Text style={styles.title}>{t('ui.phone.details_title')}</Text>
        <Text style={styles.body}>{t('ui.phone.details_hint')}</Text>
        <Text style={styles.code}>
          {t('ui.phone.pairing_code', { code: payload.code })}
        </Text>
      </View>

      <LabeledInput
        label={t('ui.phone.name')}
        value={name}
        onChangeText={setName}
        placeholder={t('ui.phone.name_placeholder')}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
      />

      <LabeledInput
        label={t('ui.phone.emergency_contact')}
        value={emergencyContact}
        onChangeText={setEmergencyContact}
        placeholder={t('ui.phone.emergency_placeholder')}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
      />

      <LabeledInput
        label={t('ui.phone.height')}
        value={height}
        onChangeText={setHeight}
        placeholder={t('ui.phone.height_placeholder')}
        keyboardType="number-pad"
      />

      <LabeledInput
        label={t('ui.phone.device_id')}
        value={deviceId}
        onChangeText={setDeviceId}
        placeholder={t('ui.phone.device_placeholder')}
        autoCapitalize="none"
        autoCorrect={false}
      />

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t('ui.phone.user_type')}</Text>
        <ChoiceGrid
          options={USER_TYPES}
          value={userType}
          onChange={setUserType}
          labelFor={(option) => t(`ui.phone.user_type_${option}`)}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t('ui.phone.language')}</Text>
        <ChoiceGrid
          options={LANGUAGES}
          value={language}
          onChange={chooseLanguage}
          labelFor={(option) => languageLabel(option)}
        />
      </View>

      <ToggleRow
        label={t('ui.phone.gps')}
        value={gpsEnabled}
        onValueChange={setGpsEnabled}
        onText={t('ui.phone.on')}
        offText={t('ui.phone.off')}
      />

      {error ? (
        <View style={styles.errorBox} accessibilityLiveRegion="assertive">
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <Button
        label={busy ? t('ui.common.loading') : t('ui.phone.pair')}
        onPress={() => void submit()}
        disabled={!valid || busy}
        accessibilityLabel={busy ? t('ui.common.loading') : t('ui.phone.pair')}
        accessibilityHint={t('ui.phone.details_hint')}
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
  headerRow: {
    flexDirection: 'row',
  },
  backButton: {
    minHeight: 56,
    paddingHorizontal: spacing.md,
  },
  heading: {
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
  },
  body: {
    color: colors.muted,
    fontSize: 19,
    lineHeight: 28,
  },
  code: {
    color: colors.accent,
    fontSize: 20,
    fontWeight: '800',
  },
  section: {
    gap: spacing.sm,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 17,
    fontWeight: '700',
  },
  errorBox: {
    padding: spacing.md,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.danger,
    backgroundColor: colors.card,
  },
  errorText: {
    color: colors.text,
    fontSize: 18,
    lineHeight: 26,
  },
  fullButton: {
    width: '100%',
  },
});
