import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextInputProps,
} from 'react-native';
import { TextInput } from 'react-native';

import { colors, radius, spacing } from './theme';

export function LabeledInput({
  label,
  accessibilityLabel,
  ...props
}: TextInputProps & { label: string; accessibilityLabel?: string }) {
  return (
    <View style={styles.inputBlock}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={accessibilityLabel ?? label}
        placeholderTextColor={colors.muted}
        {...props}
        style={[styles.input, props.style]}
      />
    </View>
  );
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  onText,
  offText,
  accessibilityLabel,
}: {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  onText: string;
  offText: string;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked: value }}
      accessibilityHint={description}
      onPress={() => onValueChange(!value)}
      style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
    >
      <View style={styles.toggleText}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {description ? <Text style={styles.toggleDescription}>{description}</Text> : null}
      </View>
      <View style={[styles.statePill, value ? styles.stateOn : styles.stateOff]}>
        <Text style={[styles.stateText, value ? styles.stateTextOn : null]}>
          {value ? onText : offText}
        </Text>
      </View>
    </Pressable>
  );
}

export function ChoiceGrid<T extends string>({
  options,
  value,
  onChange,
  labelFor,
}: {
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
  labelFor: (option: T) => string;
}) {
  return (
    <View style={styles.choiceWrap}>
      {options.map((option) => {
        const selected = option === value;
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityLabel={labelFor(option)}
            accessibilityState={{ selected }}
            onPress={() => onChange(option)}
            style={({ pressed }) => [
              styles.choice,
              selected ? styles.choiceSelected : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={[styles.choiceText, selected ? styles.choiceTextSelected : null]}>
              {labelFor(option)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  inputBlock: {
    gap: spacing.xs,
  },
  label: {
    color: colors.muted,
    fontSize: 17,
    fontWeight: '700',
  },
  input: {
    minHeight: 62,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.input,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 22,
  },
  toggle: {
    minHeight: 72,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.cardRaised,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  toggleText: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  toggleDescription: {
    color: colors.muted,
    fontSize: 15,
  },
  statePill: {
    minWidth: 72,
    borderRadius: 999,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  stateOn: {
    backgroundColor: colors.accent,
  },
  stateOff: {
    backgroundColor: colors.disabled,
  },
  stateText: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '800',
  },
  stateTextOn: {
    color: '#04150f',
  },
  choiceWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  choice: {
    minHeight: 56,
    minWidth: 96,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
    flexGrow: 1,
  },
  choiceSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDark,
  },
  choiceText: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  choiceTextSelected: {
    color: '#ffffff',
  },
  pressed: {
    opacity: 0.8,
  },
});
