import BackgroundService from 'react-native-background-actions';

import type { MobileConfig } from './types';

export type BackgroundText = {
  title: string;
  description: string;
};

function serviceOptions(text: BackgroundText, gpsEnabled: boolean, config: MobileConfig) {
  const foregroundServiceType: Array<'location' | 'dataSync'> = gpsEnabled
    ? ['location', 'dataSync']
    : ['dataSync'];
  return {
    taskName: 'AccessAIAssistance',
    taskTitle: text.title,
    taskDesc: text.description,
    taskIcon: { name: 'notification_icon', type: 'drawable' },
    color: '#ff3b30',
    foregroundServiceType,
    parameters: { heartbeatMs: config.heartbeat_s * 1000 },
  };
}

/**
 * The foreground service is the keepalive for the single JS context that owns
 * the websocket, GPS polling and speech.  Its headless task must never resolve;
 * stopping is done through BackgroundService.stop().
 */
export async function startBackgroundService(
  text: BackgroundText,
  gpsEnabled: boolean,
  config: MobileConfig,
): Promise<void> {
  if (BackgroundService.isRunning()) {
    await stopBackgroundService();
  }
  await BackgroundService.start(
    async () => {
      await new Promise<void>(() => {
        // Intentionally never resolves.  The native service keeps the JS
        // runtime alive until stopBackgroundService() is called.
      });
    },
    serviceOptions(text, gpsEnabled, config),
  );
}

export async function stopBackgroundService(): Promise<void> {
  if (!BackgroundService.isRunning()) {
    return;
  }
  try {
    await BackgroundService.stop();
  } catch {
    // Already stopped by the OS.
  }
}

export async function updateBackgroundNotification(
  text: Partial<BackgroundText>,
): Promise<void> {
  if (!BackgroundService.isRunning()) {
    return;
  }
  try {
    await BackgroundService.updateNotification({
      taskTitle: text.title,
      taskDesc: text.description,
    });
  } catch {
    // The service may have expired between the check and the update.
  }
}

export function isBackgroundServiceRunning(): boolean {
  return BackgroundService.isRunning();
}

export function addBackgroundStoppedListener(
  handler: (reason: 'expiration' | 'stopped') => void,
): () => void {
  const onExpiration = () => handler('expiration');
  const onStopped = () => handler('stopped');
  BackgroundService.on('expiration', onExpiration);
  BackgroundService.on('stopped', onStopped);
  return () => {
    BackgroundService.off('expiration', onExpiration);
    BackgroundService.off('stopped', onStopped);
  };
}
