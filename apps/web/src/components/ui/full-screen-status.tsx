import { CloudMark } from "../brand/logo";

export function FullScreenStatus({
  label = "Carregando…",
}: {
  label?: string;
}) {
  return (
    <div className="full-screen-status" role="status">
      <CloudMark size={40} className="pulse" />
      <span>{label}</span>
    </div>
  );
}
