// The board's build setting (S-8): approve each session before build, or let agents build drafted
// sessions on their own.
import type { BuildMode } from "../api";

export const BUILD_MODES: { id: BuildMode; title: string; text: string }[] = [
  { id: "approval", title: "Approve before build", text: "Complete sessions wait in review until someone clicks Build." },
  { id: "auto", title: "Auto build", text: "Complete sessions are ready, and agents claim them a few at a time." },
];

export function BuildModeChoice({ value, onChange, disabled }: { value: BuildMode; onChange?: (m: BuildMode) => void; disabled?: boolean }) {
  return (
    <div className="choice" role="radiogroup" aria-label="Build setting">
      {BUILD_MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={m.id === value} data-mode={m.id} className={m.id === value ? "on" : ""} disabled={disabled} onClick={() => onChange?.(m.id)}>
          <span className="dot" />
          <span className="txt"><b>{m.title}</b><span>{m.text}</span></span>
        </button>
      ))}
    </div>
  );
}
