export function Compass({ heading }: { heading: number | null | undefined }) {
  const value = typeof heading === "number" && Number.isFinite(heading) ? heading : 0;

  return (
    <div className="compass" aria-hidden="true">
      <div className="compass-ring">
        <span className="compass-n">N</span>
        <span className="compass-e">E</span>
        <span className="compass-s">S</span>
        <span className="compass-w">W</span>
        <div
          className="compass-needle"
          style={{ transform: `rotate(${value}deg)` }}
        />
        <span className="compass-hub" />
      </div>
    </div>
  );
}
