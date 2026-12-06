interface BootErrorProps {
  message: string;
  title: string;
  retryLabel: string;
  onRetry: () => void;
}

export function BootScreen() {
  return (
    <div className="boot">
      <div className="boot-logo" aria-hidden="true">
        <span className="boot-lens" />
        <span className="boot-lens boot-lens-right" />
      </div>
      <div className="boot-brand">AccessAI</div>
      <div className="spinner" aria-label="Loading" />
    </div>
  );
}

export function BootError({
  message,
  title,
  retryLabel,
  onRetry,
}: BootErrorProps) {
  return (
    <div className="boot">
      <div className="boot-logo" aria-hidden="true">
        <span className="boot-lens" />
        <span className="boot-lens boot-lens-right" />
      </div>
      <div className="boot-brand">AccessAI</div>
      <div className="boot-error">
        <strong>{title}</strong>
        <span>{message}</span>
        <button type="button" className="btn primary" onClick={onRetry}>
          {retryLabel}
        </button>
      </div>
    </div>
  );
}
