import { Html } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { createContext, useContext, useMemo, useState, type ComponentProps } from "react";

type LabelProps = ComponentProps<typeof Html>;

const LabelPortal = createContext<LabelProps["portal"]>(undefined);

export function MapCanvas(props: ComponentProps<typeof Canvas>) {
  const [labelHost, setLabelHost] = useState<HTMLDivElement | null>(null);
  const portal = useMemo(() => labelHost ? { current: labelHost } : undefined, [labelHost]);
  return (
    <>
      <div className="map-label-layer" ref={setLabelHost} />
      {portal && (
        <LabelPortal.Provider value={portal}>
          <Canvas {...props} />
        </LabelPortal.Provider>
      )}
    </>
  );
}

export function MapLabel(props: LabelProps) {
  // Keep the label host stable while the canvas connects and disconnects its events.
  const portal = useContext(LabelPortal);
  return <Html {...props} portal={portal} />;
}
