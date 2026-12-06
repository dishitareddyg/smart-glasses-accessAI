import { useEffect, useState } from "react";
import { floorImage } from "./api";

/** Fetch a private bucket image through the authenticated server route. */
export function useFloorImage(
  token: string | null,
  floorId: string | undefined,
  imagePath: string | null | undefined,
  cacheKey: string | number = 0,
): { url: string | null; loading: boolean; error: boolean } {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!token || !floorId || !imagePath) {
      setUrl(null);
      setLoading(false);
      setError(false);
      return;
    }

    let active = true;
    let objectUrl: string | null = null;
    setLoading(true);
    setError(false);
    setUrl(null);

    void (async () => {
      try {
        const blob = await floorImage(token, floorId);
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, floorId, imagePath, cacheKey]);

  return { url, loading, error };
}
