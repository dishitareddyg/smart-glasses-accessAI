import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import type {
  FrameHeader,
  Marker,
  PoseMessage,
  ServerMessage,
  SosMessage,
  StatusMessage,
  GpsMessage,
} from "../types";
import { useAuth } from "./auth";
import { useAppData } from "./appdata";
import { useReconnectingSocket } from "./useReconnectingSocket";

export interface UserLive {
  status: StatusMessage | null;
  gps: GpsMessage | null;
  pose: PoseMessage | null;
  frame: { header: FrameHeader; blob: Blob } | null;
  markers: Marker[];
  /** Preallocated xyz buffer, already in three.js axes. */
  points: Float32Array;
  /** Preallocated rgb buffer in 0..1. */
  colors: Float32Array;
  count: number;
  version: number;
  lastUpdate: number;
}

interface DashboardState {
  live: Record<string, UserLive>;
  sos: SosMessage[];
}

type Action =
  | { type: "server"; message: ServerMessage }
  | { type: "frame"; header: FrameHeader; blob: Blob }
  | { type: "reset"; userId: string }
  | { type: "ack"; sosId: string };

interface DashboardValue {
  socket: "connecting" | "open" | "closed";
  live: Record<string, UserLive>;
  sos: SosMessage[];
  send: (message: Record<string, unknown>) => boolean;
  acknowledge: (sosId: string) => void;
  resetMap: (userId: string) => void;
}

const DashboardContext = createContext<DashboardValue | null>(null);

const SERVER_TYPES = new Set([
  "status",
  "gps",
  "pose",
  "map_update",
  "sos",
]);

function decodeFrame(
  buffer: ArrayBuffer,
): { header: FrameHeader; blob: Blob } | null {
  if (buffer.byteLength < 4) return null;
  const headerLength = new DataView(buffer).getUint32(0, false);
  if (
    headerLength <= 0 ||
    headerLength > 64 * 1024 ||
    buffer.byteLength < 4 + headerLength
  ) {
    return null;
  }

  let header: FrameHeader;
  try {
    const text = new TextDecoder().decode(
      new Uint8Array(buffer, 4, headerLength),
    );
    header = JSON.parse(text) as FrameHeader;
  } catch {
    return null;
  }
  if (header.type !== "frame") return null;

  const blob = new Blob([new Uint8Array(buffer, 4 + headerLength)], {
    type: "image/jpeg",
  });
  return { header, blob };
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const { session, getAdminToken } = useAuth();
  const { config } = useAppData();
  const maxPoints = config.map.max_points;

  const emptyLive = useCallback((): UserLive => {
    return {
      status: null,
      gps: null,
      pose: null,
      frame: null,
      markers: [],
      points: new Float32Array(maxPoints * 3),
      colors: new Float32Array(maxPoints * 3),
      count: 0,
      version: 0,
      lastUpdate: 0,
    };
  }, [maxPoints]);

  const reducer = useCallback(
    (state: DashboardState, action: Action): DashboardState => {
      switch (action.type) {
        case "ack":
          return {
            ...state,
            sos: state.sos.filter((item) => item.sos_id !== action.sosId),
          };

        case "frame": {
          const current =
            state.live[action.header.user_id] ?? emptyLive();
          return {
            ...state,
            live: {
              ...state.live,
              [action.header.user_id]: {
                ...current,
                frame: { header: action.header, blob: action.blob },
                lastUpdate: action.header.ts || Date.now(),
              },
            },
          };
        }

        case "reset": {
          const current = state.live[action.userId];
          if (!current) return state;
          return {
            ...state,
            live: {
              ...state.live,
              [action.userId]: {
                ...current,
                markers: [],
                count: 0,
                version: current.version + 1,
                lastUpdate: Date.now(),
              },
            },
          };
        }

        case "server": {
          const message = action.message;

          if (message.type === "sos") {
            if (state.sos.some((item) => item.sos_id === message.sos_id)) {
              return state;
            }
            return { ...state, sos: [...state.sos, message] };
          }

          const current = state.live[message.user_id] ?? emptyLive();

          if (message.type === "status") {
            return {
              ...state,
              live: {
                ...state.live,
                [message.user_id]: { ...current, status: message },
              },
            };
          }

          if (message.type === "gps") {
            return {
              ...state,
              live: {
                ...state.live,
                [message.user_id]: { ...current, gps: message },
              },
            };
          }

          if (message.type === "pose") {
            return {
              ...state,
              live: {
                ...state.live,
                [message.user_id]: { ...current, pose: message },
              },
            };
          }

          // map_update: points arrive incrementally; markers are the full list.
          let count = current.count;
          for (const point of message.points) {
            if (count >= maxPoints) break;
            const offset = count * 3;
            // world (x east, y north, z up) -> three (x, z, -y)
            current.points[offset] = point[0];
            current.points[offset + 1] = point[2];
            current.points[offset + 2] = -point[1];
            current.colors[offset] = point[3] / 255;
            current.colors[offset + 1] = point[4] / 255;
            current.colors[offset + 2] = point[5] / 255;
            count += 1;
          }

          return {
            ...state,
            live: {
              ...state.live,
              [message.user_id]: {
                ...current,
                markers: message.markers ?? [],
                count,
                version:
                  current.version + (count > current.count ? 1 : 0),
                lastUpdate: message.ts || Date.now(),
              },
            },
          };
        }

        default:
          return state;
      }
    },
    [emptyLive, maxPoints],
  );

  const [state, dispatch] = useReducer(reducer, { live: {}, sos: [] });

  const getToken = useCallback(async () => {
    if (!session) return null;
    return session.kind === "user" ? session.token : getAdminToken();
  }, [session, getAdminToken]);

  const onText = useCallback((message: unknown) => {
    if (!message || typeof message !== "object") return;
    const candidate = message as { type?: unknown; user_id?: unknown };
    if (
      typeof candidate.type !== "string" ||
      !SERVER_TYPES.has(candidate.type) ||
      typeof candidate.user_id !== "string"
    ) {
      return;
    }
    dispatch({ type: "server", message: message as ServerMessage });
  }, []);

  const onBinary = useCallback((buffer: ArrayBuffer) => {
    const decoded = decodeFrame(buffer);
    if (decoded) {
      dispatch({
        type: "frame",
        header: decoded.header,
        blob: decoded.blob,
      });
    }
  }, []);

  const { state: socket, send } = useReconnectingSocket(
    getToken,
    Boolean(session),
    onText,
    onBinary,
  );

  const acknowledge = useCallback(
    (sosId: string) => {
      if (send({ type: "sos_ack", sos_id: sosId })) {
        dispatch({ type: "ack", sosId });
      }
    },
    [send],
  );

  const resetMap = useCallback((userId: string) => {
    dispatch({ type: "reset", userId });
  }, []);

  const value = useMemo<DashboardValue>(
    () => ({
      socket,
      live: state.live,
      sos: state.sos,
      send,
      acknowledge,
      resetMap,
    }),
    [socket, state.live, state.sos, send, acknowledge, resetMap],
  );

  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  );
}

export function useDashboard(): DashboardValue {
  const value = useContext(DashboardContext);
  if (!value) {
    throw new Error("useDashboard must be used inside DashboardProvider");
  }
  return value;
}
