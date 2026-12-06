import { useCallback, useEffect, useRef, useState } from "react";
import { dashboardSocketUrl } from "../config";

export type SocketState = "connecting" | "open" | "closed";

type TokenGetter = () => Promise<string | null>;

/**
 * One dashboard websocket with automatic reconnect and exponential backoff.
 * Callbacks and the token getter are read through refs so a render never tears
 * down a healthy connection.
 */
export function useReconnectingSocket(
  getToken: TokenGetter,
  enabled: boolean,
  onText: (message: unknown) => void,
  onBinary: (buffer: ArrayBuffer) => void,
): {
  state: SocketState;
  send: (message: Record<string, unknown>) => boolean;
} {
  const [state, setState] = useState<SocketState>("closed");
  const socketRef = useRef<WebSocket | null>(null);
  const getTokenRef = useRef(getToken);
  const onTextRef = useRef(onText);
  const onBinaryRef = useRef(onBinary);

  getTokenRef.current = getToken;
  onTextRef.current = onText;
  onBinaryRef.current = onBinary;

  const send = useCallback((message: Record<string, unknown>): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setState("closed");
      return;
    }

    let stopped = false;
    let attempt = 0;
    let timer: number | null = null;

    const schedule = () => {
      if (stopped) return;
      const delay = Math.min(10000, 1000 * 2 ** Math.min(attempt, 4));
      attempt += 1;
      timer = window.setTimeout(() => {
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (stopped) return;
      setState("connecting");

      let token: string | null = null;
      try {
        token = await getTokenRef.current();
      } catch {
        token = null;
      }
      if (stopped) return;
      if (!token) {
        setState("closed");
        schedule();
        return;
      }

      let socket: WebSocket;
      try {
        socket = new WebSocket(dashboardSocketUrl(token));
      } catch {
        setState("closed");
        schedule();
        return;
      }

      socket.binaryType = "arraybuffer";
      socketRef.current = socket;

      socket.onopen = () => {
        if (stopped) {
          socket.close();
          return;
        }
        attempt = 0;
        setState("open");
      };

      socket.onmessage = (event: MessageEvent) => {
        if (typeof event.data === "string") {
          try {
            onTextRef.current(JSON.parse(event.data) as unknown);
          } catch {
            // ignore malformed text frames
          }
        } else if (event.data instanceof ArrayBuffer) {
          onBinaryRef.current(event.data);
        }
      };

      socket.onerror = () => {
        try {
          socket.close();
        } catch {
          // ignore
        }
      };

      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        if (stopped) return;
        setState("closed");
        schedule();
      };
    };

    void connect();

    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore
        }
      }
    };
  }, [enabled]);

  return { state, send };
}
