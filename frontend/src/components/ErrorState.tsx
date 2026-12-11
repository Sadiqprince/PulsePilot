type Props = { message: string; onRetry?: () => void };

export function ErrorState({ message, onRetry }: Props) {
  return (
    <div className="error-box" role="alert">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span>{message}</span>
        {onRetry ? <button className="btn" onClick={onRetry}>Retry</button> : null}
      </div>
    </div>
  );
}
