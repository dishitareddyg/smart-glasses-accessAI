import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export const SOS_CHANNEL_ID = 'accessai_sos';
export const SOS_CATEGORY_ID = 'accessai_sos_pending';
export const SOS_CANCEL_ACTION_ID = 'cancel_sos';

let currentNotificationId: string | null = null;
let responseListener: { remove: () => void } | null = null;
let onCancelPressed: ((sosId: string) => void) | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    priority: Notifications.AndroidNotificationPriority.MAX,
  }),
});

function actionSosId(response: Notifications.NotificationResponse): string | null {
  const data = response.notification.request.content.data;
  const sosId = data?.sos_id;
  return typeof sosId === 'string' ? sosId : null;
}

function handleResponse(response: Notifications.NotificationResponse): void {
  if (
    response.actionIdentifier === SOS_CANCEL_ACTION_ID &&
    onCancelPressed
  ) {
    const sosId = actionSosId(response);
    if (sosId) {
      onCancelPressed(sosId);
    }
  }
}

export function setSosCancelHandler(handler: (sosId: string) => void): void {
  onCancelPressed = handler;
  if (responseListener) {
    responseListener.remove();
  }
  responseListener = Notifications.addNotificationResponseReceivedListener(handleResponse);
}

export async function configureNotifications(options: {
  channelName: string;
  channelDescription: string;
  cancelTitle: string;
  vibrationPattern: number[];
}): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }

  await Notifications.setNotificationChannelAsync(SOS_CHANNEL_ID, {
    name: options.channelName,
    description: options.channelDescription,
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: options.vibrationPattern,
    enableVibrate: true,
    enableLights: true,
    lightColor: '#ff3b30',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
    showBadge: true,
  });

  await Notifications.setNotificationCategoryAsync(SOS_CATEGORY_ID, [
    {
      identifier: SOS_CANCEL_ACTION_ID,
      buttonTitle: options.cancelTitle,
      options: {
        isDestructive: true,
        opensAppToForeground: true,
      },
    },
  ]);
}

export async function showSosNotification(options: {
  sosId: string;
  title: string;
  body: string;
  vibrationPattern: number[];
}): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  await dismissSosNotification();
  currentNotificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: options.title,
      body: options.body,
      categoryIdentifier: SOS_CATEGORY_ID,
      data: { kind: 'sos_pending', sos_id: options.sosId },
      sound: 'default',
      vibrate: options.vibrationPattern,
      priority: Notifications.AndroidNotificationPriority.MAX,
      autoDismiss: false,
      sticky: true,
    },
    trigger: { channelId: SOS_CHANNEL_ID },
  });
}

export async function dismissSosNotification(): Promise<void> {
  const id = currentNotificationId;
  currentNotificationId = null;
  if (id) {
    try {
      await Notifications.dismissNotificationAsync(id);
    } catch {
      // Already dismissed by the system.
    }
  }
}

/**
 * Reads a Cancel action that launched a killed app.  The caller clears it
 * after handing the SOS id to the session controller.
 */
export async function consumeInitialCancelAction(): Promise<string | null> {
  const response = await Notifications.getLastNotificationResponseAsync();
  if (!response) {
    return null;
  }
  await Notifications.clearLastNotificationResponseAsync();
  if (response.actionIdentifier !== SOS_CANCEL_ACTION_ID) {
    return null;
  }
  return actionSosId(response);
}

export async function requestNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) {
    return true;
  }
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}
