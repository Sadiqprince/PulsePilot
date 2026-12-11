export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="empty">
      <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 6 }}>{title}</div>
      {detail ? <div>{detail}</div> : null}
    </div>
  );
}
