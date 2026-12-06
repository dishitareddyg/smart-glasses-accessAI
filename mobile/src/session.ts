import * as Location from 'expo-location';
import { Vibration } from 'react-native';

import { pairRequest, profileToPairBody } from './api';
import {
  addBackgroundStoppedListener,
  isBackgroundServiceRunning,
  startBackgroundService,
  stopBackgroundService,
  updateBackgroundNotification,
} from './background';
import { wsUrl } from './config';
import { translate } from './i18n';
import {
  configureNotifications,
  consumeInitialCancelAction,
  dismissSosNotification,
  requestNotificationPermission,
  setSosCancelHandler,
  showSosNotification,
} from './notifications';
import { SpeechManager } from './speech';
import {
  clearPendingCancel,
  loadPendingCancel,
  loadSession,
  savePendingCancel,
  saveSession,
} from './storage';
import type {
  AppConfig,
  I18nBundles,
  Language,
  PairedSession,
  PairingPayload,
  Profile,
  SessionState,
} from './types';
import { LANGUAGES } from './types';

type ServerMessage = Record<string, unknown> & { type?: unknown };

type StopReason = 'user' | 'remote' | 'error';

const SUPPORTED = new Set<string>(LANGUAGES);

function normaliseLanguage(value: unknown, fallback: Language): Language {
  if (typeof value !== 'string') {
    return fallback;
  }
  const primary = value.trim().replace(/_/g, '-').split('-')[0].toLowerCase();
  return SUPPORTED.has(primary) ? (primary as Language) : fallback;
}

function valueString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export class SessionController {
  private config: AppConfig;
  private bundles: I18nBundles;
  private speech: SpeechManager;
  private listeners = new Set<() => void>();
  private state: SessionState;
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay: number;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private gpsTimer: ReturnType<typeof setInterval> | null = null;
  private sosTimer: ReturnType<typeof setInterval> | null = null;
  private mapNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  private mapNoticeClearTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private intentionalClose = false;
  private gpsPolling = false;
  private pendingCancelId: string | null = null;
  private removeBackgroundListener: (() => void) | null = null;
  private restartingBackground = false;
  private stopping: Promise<void> | null = null;
  private started = false;

  constructor(config: AppConfig, bundles: I18nBundles) {
    this.config = config;
    this.bundles = bundles;
    this.speech = new SpeechManager(config.mobile);
    this.reconnectDelay = config.mobile.reconnect_min_ms;
    const defaults = config.mobile.defaults;
    this.state = {
      session: null,
      running: false,
      starting: false,
      connecting: false,
      connected: false,
      piConnected: false,
      serverSessionActive: false,
      language: defaults.language,
      gpsEnabled: defaults.gps_enabled,
      descriptionEnabled: defaults.description_enabled,
      missingVoices: [],
      sos: null,
      sosSent: false,
      notice: null,
      mapNotice: null,
    };
  }

  getState(): SessionState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private t(key: string, variables?: Record<string, string | number>): string {
    return translate(this.bundles, this.state.language, key, variables);
  }

  private async configureSosNotification(): Promise<void> {
    try {
      await configureNotifications({
        channelName: this.t('ui.phone.sos'),
        channelDescription: this.t('ui.phone.sos_pending', { seconds: '5' }),
        cancelTitle: this.t('ui.phone.sos_cancel'),
        vibrationPattern: this.config.mobile.vibration_pattern_ms,
      });
    } catch {
      // Notification setup is best-effort; assistance still works without it.
    }
  }

  async init(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;

    this.speech.setMissingVoicesListener((missing) => {
      this.setState({ missingVoices: missing });
    });
    await this.speech.init();
    this.setState({ missingVoices: this.speech.getMissingVoices() });

    const stored = await loadSession();
    const storedCancel = await loadPendingCancel();
    const initialCancel = await consumeInitialCancelAction();
    this.pendingCancelId = initialCancel ?? storedCancel;
    if (initialCancel) {
      await savePendingCancel(initialCancel);
    }

    if (stored) {
      this.setState({
        session: stored,
        language: stored.profile.language,
        gpsEnabled: stored.profile.gpsEnabled,
        descriptionEnabled: stored.descriptionEnabled,
      });
    }

    setSosCancelHandler((sosId) => {
      void this.cancelSos(sosId);
    });
    await this.configureSosNotification();

    this.removeBackgroundListener = addBackgroundStoppedListener(() => {
      if (this.restartingBackground || !this.state.running || this.intentionalClose) {
        return;
      }
      // A restart (GPS toggle) stops the old service and starts a new one; the
      // delayed 'stopped' event from the old instance must not end the session.
      if (isBackgroundServiceRunning()) {
        return;
      }
      this.setState({ notice: this.t('ui.phone.background_stopped') });
      void this.stopAssistance({ sendStop: true, reason: 'error' });
    });

    if (stored?.active) {
      void this.startAssistance(false);
    }
  }

  async pair(profile: Profile, payload: PairingPayload): Promise<void> {
    const response = await pairRequest(
      profileToPairBody(payload.code, profile),
      this.config.mobile.request_timeout_s * 1000,
    );
    const session: PairedSession = {
      userId: response.user_id,
      token: response.token,
      url: payload.url,
      profile,
      descriptionEnabled: this.config.mobile.defaults.description_enabled,
      active: false,
    };
    await saveSession(session);
    this.setState({
      session,
      language: profile.language,
      gpsEnabled: profile.gpsEnabled,
      descriptionEnabled: session.descriptionEnabled,
      running: false,
      starting: false,
      connecting: false,
      connected: false,
      piConnected: false,
      serverSessionActive: false,
      sos: null,
      sosSent: false,
      notice: null,
      mapNotice: null,
    });
    await this.configureSosNotification();
    void this.speech.refreshVoices();
    this.speech.speakSession(this.t('speech.paired'), this.state.language);
  }

  async startAssistance(announce = true): Promise<void> {
    const session = this.state.session;
    if (!session || this.state.running || this.state.starting) {
      return;
    }
    this.setState({ starting: true, notice: null, sosSent: false });

    let gps = this.state.gpsEnabled;
    const warnings: string[] = [];

    if (gps) {
      const location = await this.ensureLocationPermission();
      if (location !== 'ok') {
        gps = false;
        warnings.push(
          this.t(
            location === 'disabled'
              ? 'ui.phone.gps_unavailable'
              : 'ui.phone.gps_permission_denied',
          ),
        );
      }
    }

    const notificationsOk = await requestNotificationPermission();
    if (!notificationsOk) {
      warnings.push(this.t('ui.phone.notification_permission_denied'));
    }
    await this.configureSosNotification();

    if (gps !== this.state.gpsEnabled) {
      this.state = { ...this.state, gpsEnabled: gps };
      session.profile.gpsEnabled = gps;
      await saveSession(session);
    }

    try {
      await startBackgroundService(
        this.backgroundText(),
        gps,
        this.config.mobile,
      );
    } catch {
      this.setState({
        starting: false,
        running: false,
        notice: this.t('ui.phone.start_failed'),
      });
      return;
    }

    this.intentionalClose = false;
    this.reconnectDelay = this.config.mobile.reconnect_min_ms;
    this.setState({
      starting: false,
      running: true,
      gpsEnabled: gps,
      notice: warnings.length ? warnings.join(' ') : null,
    });
    session.active = true;
    await saveSession(session);

    this.startHeartbeat();
    this.connect();
    if (gps) {
      this.startGpsPolling();
    }
    if (announce) {
      this.speech.speakSession(this.t('speech.session_started'), this.state.language);
    }
  }

  async stopAssistance(options: {
    sendStop: boolean;
    reason: StopReason;
  }): Promise<void> {
    if (this.stopping) {
      return this.stopping;
    }
    this.stopping = this.stopInternal(options).finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  private async stopInternal(options: {
    sendStop: boolean;
    reason: StopReason;
  }): Promise<void> {
    const session = this.state.session;
    const wasRunning = this.state.running;
    this.intentionalClose = true;

    if (options.sendStop && this.socket && this.socket.readyState === 1) {
      this.send({ type: 'stop_session' });
      await new Promise((resolve) =>
        setTimeout(resolve, this.config.mobile.stop_flush_ms),
      );
    }

    this.clearHeartbeat();
    this.stopGpsPolling();
    this.clearSosState();
    this.clearMapNotice();
    this.clearReconnect();

    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }

    await stopBackgroundService();
    this.speech.stopAll();

    this.setState({
      running: false,
      starting: false,
      connecting: false,
      connected: false,
      piConnected: false,
      serverSessionActive: false,
      sos: null,
      sosSent: false,
      mapNotice: null,
    });

    if (session) {
      session.active = false;
      await saveSession(session);
    }

    if (wasRunning && options.reason !== 'error') {
      const stoppedText = this.t('speech.session_stopped');
      const lang = this.state.language;
      setTimeout(() => this.speech.speakSession(stoppedText, lang), 250);
    }
    if (options.reason === 'remote') {
      this.setState({ notice: this.t('speech.session_stopped') });
    }
    this.intentionalClose = false;
  }

  async updateLanguage(lang: Language): Promise<void> {
    const session = this.state.session;
    if (session) {
      session.profile.language = lang;
      await saveSession(session);
    }
    this.setState({ language: lang });
    if (this.state.running) {
      this.sendSettings();
      await updateBackgroundNotification(this.backgroundText());
    }
    await this.configureSosNotification();
    void this.speech.refreshVoices();
  }

  async updateGps(enabled: boolean): Promise<void> {
    const session = this.state.session;
    if (!session) {
      return;
    }

    if (enabled && this.state.running) {
      const location = await this.ensureLocationPermission();
      if (location !== 'ok') {
        this.setState({
          gpsEnabled: false,
          notice: this.t(
            location === 'disabled'
              ? 'ui.phone.gps_unavailable'
              : 'ui.phone.gps_permission_denied',
          ),
        });
        session.profile.gpsEnabled = false;
        await saveSession(session);
        this.sendSettings();
        this.stopGpsPolling();
        return;
      }
    }

    session.profile.gpsEnabled = enabled;
    this.setState({ gpsEnabled: enabled });
    await saveSession(session);
    this.sendSettings();

    if (!this.state.running) {
      return;
    }

    if (enabled) {
      this.startGpsPolling();
    } else {
      this.stopGpsPolling();
    }

    this.restartingBackground = true;
    try {
      await startBackgroundService(this.backgroundText(), enabled, this.config.mobile);
    } catch {
      this.restartingBackground = false;
      this.setState({ notice: this.t('ui.phone.start_failed') });
      await this.stopAssistance({ sendStop: true, reason: 'error' });
      return;
    }
    this.restartingBackground = false;
  }

  async updateDescriptions(enabled: boolean): Promise<void> {
    const session = this.state.session;
    if (session) {
      session.descriptionEnabled = enabled;
      await saveSession(session);
    }
    this.setState({ descriptionEnabled: enabled });
    this.sendSettings();
  }

  async submitMap(): Promise<void> {
    if (!this.state.connected) {
      this.setState({ notice: this.t('ui.phone.disconnected') });
      return;
    }
    this.send({ type: 'submit_map' });
    this.clearMapNotice();
    this.setState({ mapNotice: this.t('ui.phone.submitting_map') });
    const noticeMs = this.config.mobile.map_submit_notice_s * 1000;
    this.mapNoticeTimer = setTimeout(() => {
      this.setState({ mapNotice: this.t('ui.phone.map_submitted') });
      this.mapNoticeClearTimer = setTimeout(() => {
        this.setState({ mapNotice: null });
        this.mapNoticeClearTimer = null;
      }, noticeMs);
      this.mapNoticeTimer = null;
    }, noticeMs);
  }

  dismissNotice(): void {
    this.setState({ notice: null });
  }

  dismissSosSent(): void {
    this.setState({ sosSent: false });
  }

  async cancelSos(sosId: string): Promise<void> {
    const hadCurrent = this.state.sos?.sosId === sosId || !this.state.sos;
    this.send({ type: 'sos_cancel', sos_id: sosId });
    if (this.state.connected) {
      await clearPendingCancel();
      this.pendingCancelId = null;
    } else {
      this.pendingCancelId = sosId;
      await savePendingCancel(sosId);
    }
    if (hadCurrent) {
      this.clearSosState();
      this.speech.speakSos(this.t('speech.sos_cancelled'), this.state.language);
    }
  }

  private backgroundText(): { title: string; description: string } {
    return {
      title: this.t('ui.phone.app_name'),
      description: this.t('ui.phone.status_running'),
    };
  }

  private async ensureLocationPermission(): Promise<'ok' | 'denied' | 'disabled'> {
    const services = await Location.hasServicesEnabledAsync();
    if (!services) {
      return 'disabled';
    }
    let permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) {
      permission = await Location.requestForegroundPermissionsAsync();
    }
    return permission.granted ? 'ok' : 'denied';
  }

  private connect(): void {
    const session = this.state.session;
    if (!session || !this.state.running || this.socket) {
      return;
    }
    this.setState({ connecting: true });

    let socket: WebSocket;
    try {
      socket = new WebSocket(
        wsUrl(`/ws/phone?token=${encodeURIComponent(session.token)}`),
      );
    } catch {
      this.setState({ connecting: false });
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) {
        return;
      }
      this.lastMessageAt = Date.now();
      this.reconnectDelay = this.config.mobile.reconnect_min_ms;
      this.setState({ connected: true, connecting: false });
      this.sendSettings();
      if (this.state.running && !this.state.serverSessionActive) {
        this.send({ type: 'start_session' });
      }
      if (this.pendingCancelId) {
        const sosId = this.pendingCancelId;
        this.pendingCancelId = null;
        this.send({ type: 'sos_cancel', sos_id: sosId });
        void clearPendingCancel();
      }
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) {
        return;
      }
      if (typeof event.data !== 'string') {
        return;
      }
      this.lastMessageAt = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      if (parsed && typeof parsed === 'object') {
        this.handleServerMessage(parsed as ServerMessage);
      }
    };

    socket.onerror = () => {
      if (this.socket === socket) {
        try {
          socket.close();
        } catch {
          // The close handler runs below.
        }
      }
    };

    socket.onclose = () => {
      if (this.socket !== socket) {
        return;
      }
      this.socket = null;
      this.setState({
        connected: false,
        piConnected: false,
        // The server keeps sessions in memory; after a reconnect we must
        // re-assert the session even if the socket dropped mid-session.
        serverSessionActive: false,
      });
      if (this.intentionalClose || !this.state.running) {
        return;
      }
      this.setState({ connecting: true });
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.intentionalClose || !this.state.running) {
      return;
    }
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(
      this.config.mobile.reconnect_max_ms,
      Math.max(this.config.mobile.reconnect_min_ms, Math.round(delay * 2)),
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.state.running && !this.state.connected) {
        this.connect();
      }
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.state.running) {
        return;
      }
      if (this.state.connected && this.socket) {
        if (
          Date.now() - this.lastMessageAt >
          this.config.mobile.socket_timeout_s * 1000
        ) {
          try {
            this.socket.close();
          } catch {
            // The close handler reconnects.
          }
          return;
        }
        this.sendSettings();
      } else if (!this.reconnectTimer) {
        this.connect();
      }
    }, this.config.mobile.heartbeat_s * 1000);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startGpsPolling(): void {
    if (this.gpsTimer || !this.state.gpsEnabled) {
      return;
    }
    void this.pollGps();
    this.gpsTimer = setInterval(
      () => void this.pollGps(),
      this.config.mobile.gps_poll_interval_s * 1000,
    );
  }

  private stopGpsPolling(): void {
    if (this.gpsTimer) {
      clearInterval(this.gpsTimer);
      this.gpsTimer = null;
    }
  }

  private async pollGps(): Promise<void> {
    if (this.gpsPolling || !this.state.running || !this.state.gpsEnabled) {
      return;
    }
    this.gpsPolling = true;
    try {
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      if (!this.state.connected || !this.state.running) {
        return;
      }
      this.send({
        type: 'gps',
        lat: position.coords.latitude,
        lon: position.coords.longitude,
        accuracy: position.coords.accuracy ?? null,
      });
    } catch {
      // Keep polling; the receiver can be temporarily unavailable.
    } finally {
      this.gpsPolling = false;
    }
  }

  private sendSettings(): void {
    if (!this.state.connected) {
      return;
    }
    this.send({
      type: 'settings',
      language: this.state.language,
      description_enabled: this.state.descriptionEnabled,
      gps_enabled: this.state.gpsEnabled,
    });
  }

  private send(message: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== 1) {
      return;
    }
    try {
      this.socket.send(JSON.stringify({ ...message, ts: Date.now() }));
    } catch {
      // The close handler reconnects.
    }
  }

  private handleServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'status': {
        this.setState({
          piConnected: message.pi_connected === true,
          serverSessionActive: message.session_active === true,
        });
        break;
      }
      case 'hazard': {
        const text = valueString(message.text);
        if (text) {
          this.speech.speakHazard(
            text,
            normaliseLanguage(message.lang, this.state.language),
          );
        }
        break;
      }
      case 'sign': {
        const prefix = valueString(message.prefix);
        const text = valueString(message.text);
        if (prefix || text) {
          this.speech.speakSign(
            prefix,
            text,
            normaliseLanguage(message.lang, this.state.language),
            normaliseLanguage(message.text_lang, this.state.language),
          );
        }
        break;
      }
      case 'description': {
        const text = valueString(message.text);
        if (text && this.state.descriptionEnabled) {
          this.speech.speakDescription(
            text,
            normaliseLanguage(message.lang, this.state.language),
          );
        }
        break;
      }
      case 'sos_pending': {
        const sosId = valueString(message.sos_id);
        const cancelS =
          typeof message.cancel_s === 'number'
            ? Math.max(1, Math.round(message.cancel_s))
            : this.config.fall.cancel_s;
        if (sosId) {
          void this.beginSos(sosId, cancelS);
        }
        break;
      }
      case 'sos_sent': {
        this.handleSosSent(valueString(message.sos_id));
        break;
      }
      case 'stop_session': {
        void this.stopAssistance({ sendStop: false, reason: 'remote' });
        break;
      }
      default:
        break;
    }
  }

  private async beginSos(sosId: string, seconds: number): Promise<void> {
    this.clearSosTimer();
    Vibration.cancel();
    Vibration.vibrate(this.config.mobile.vibration_pattern_ms, true);
    this.setState({
      sos: { sosId, secondsLeft: seconds, totalSeconds: seconds },
      sosSent: false,
    });

    this.speech.speakSos(
      this.t('speech.sos_pending', { seconds }),
      this.state.language,
    );

    try {
      await showSosNotification({
        sosId,
        title: this.t('ui.phone.sos'),
        body: this.t('ui.phone.sos_pending', { seconds }),
        vibrationPattern: this.config.mobile.vibration_pattern_ms,
      });
    } catch {
      // The in-app Cancel button still works.
    }

    this.sosTimer = setInterval(() => {
      const current = this.state.sos;
      if (!current || current.sosId !== sosId) {
        this.clearSosTimer();
        return;
      }
      const next = Math.max(0, current.secondsLeft - 1);
      this.setState({ sos: { ...current, secondsLeft: next } });
      if (next <= 0) {
        this.clearSosTimer();
      }
    }, 1000);
  }

  private handleSosSent(sosId: string): void {
    const current = this.state.sos;
    if (current && sosId && current.sosId !== sosId) {
      return;
    }
    this.clearSosState();
    this.setState({ sosSent: true });
    const contact = this.state.session?.profile.emergencyContact ?? '';
    this.speech.speakSos(
      this.t('speech.sos_sent', { contact }),
      this.state.language,
    );
  }

  private clearSosTimer(): void {
    if (this.sosTimer) {
      clearInterval(this.sosTimer);
      this.sosTimer = null;
    }
  }

  private clearSosState(): void {
    this.clearSosTimer();
    Vibration.cancel();
    void dismissSosNotification();
  }

  private clearMapNotice(): void {
    if (this.mapNoticeTimer) {
      clearTimeout(this.mapNoticeTimer);
      this.mapNoticeTimer = null;
    }
    if (this.mapNoticeClearTimer) {
      clearTimeout(this.mapNoticeClearTimer);
      this.mapNoticeClearTimer = null;
    }
  }
}
