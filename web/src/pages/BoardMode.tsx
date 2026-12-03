// The board's mode switch (S-10, D-4). Owners and members switch it; watchers see it read-only.
import { Segmented } from "@boardwork/ui";
import type { BoardMode } from "../api";

export const BOARD_MODES: { id: BoardMode; label: string; rule: string }[] = [
  { id: "design", label: "Design", rule: "Only design sessions run." },
  { id: "review", label: "Review", rule: "New builds pause while designs and specs are reviewed." },
  { id: "build", label: "Build", rule: "Agents build queued sessions." },
];

export function ModeSwitch({ mode, canSwitch, onSwitch, error }: { mode: BoardMode; canSwitch: boolean; onSwitch: (m: BoardMode) => void; error?: string }) {
  const rule = BOARD_MODES.find((m) => m.id === mode)?.rule;
  return (
    <div className="mode-switch" data-mode={mode} aria-label="Board mode">
      <Segmented<BoardMode> options={BOARD_MODES} value={mode} onChange={canSwitch ? (m) => m !== mode && onSwitch(m) : undefined} />
      <span className={error ? "note err" : "note"}>{error || (canSwitch ? rule : `${rule} Only members switch the mode.`)}</span>
    </div>
  );
}
