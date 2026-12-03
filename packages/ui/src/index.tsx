// @boardwork/ui components (S-5). Thin React wrappers over styles.css; each maps to a Spill
// component listed in inventory.json.
import type { ButtonHTMLAttributes, CSSProperties, InputHTMLAttributes, ReactNode } from "react";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export type SessionState = "pending" | "queued" | "active" | "blocked" | "completed";
export const SESSION_STATES: SessionState[] = ["pending", "queued", "active", "blocked", "completed"];
export type Agent = "claude" | "openai";

// Theme: "light", "dark" or "system" (no data-theme, the OS decides).
export type Theme = "light" | "dark" | "system";
export function setTheme(theme: Theme, root: { setAttribute(n: string, v: string): void; removeAttribute(n: string): void } = document.documentElement) {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({ variant = "secondary", size = "md", className, ...p }: BtnProps & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return <button type="button" {...p} className={cx("bw-btn", variant !== "secondary" && variant, size === "sm" && "sm", className)} />;
}

export function IconButton({ label, className, ...p }: BtnProps & { label: string }) {
  return <button type="button" aria-label={label} title={label} {...p} className={cx("bw-icon-btn", className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="bw-kbd">{children}</kbd>;
}

const STATE_LABEL: Record<string, string> = { pending: "Pending", queued: "Queued", active: "Running", blocked: "Blocked", completed: "Completed", rejected: "Rejected", recorded: "Recorded", design: "Design" };
export function Pill({ state, children }: { state: SessionState | "rejected" | "recorded" | "design"; children?: ReactNode }) {
  return <span className={cx("bw-pill", state)}>{children ?? STATE_LABEL[state]}</span>;
}

export function Dot({ color }: { color?: string }) {
  return <span className="bw-dot" style={color ? { background: color } : undefined} />;
}

export function LiveDot({ on = true, children }: { on?: boolean; children: ReactNode }) {
  return <span className={cx("bw-live", !on && "off")}><Dot />{children}</span>;
}

// Section colors cycle through --sec-1 to --sec-6 (D-13).
export function SectionTag({ name, color = 1 }: { name: string; color?: number }) {
  return <span className="bw-sectag" style={{ "--sec": `var(--sec-${((color - 1) % 6) + 1})` } as CSSProperties}><i />{name}</span>;
}

export function Chip({ id, children, blocked, ...p }: BtnProps & { id?: string; blocked?: boolean }) {
  return <button type="button" {...p} className={cx("bw-chip", blocked && "blocked", p.className)}>{id && <b>{id}</b>}{children}</button>;
}

export function VersionTag({ version, isNew }: { version: number; isNew?: boolean }) {
  return <span className={cx("bw-ver", isNew && "new")}>v{version}{isNew && " new"}</span>;
}

export function Card({ state = "queued", agent, selected, id, title, section, children, foot }: {
  state?: SessionState; agent?: Agent; selected?: boolean; id?: string; title: string; section?: ReactNode; children?: ReactNode; foot?: ReactNode;
}) {
  const style = agent ? ({ "--agent": `var(--agent-${agent})` } as CSSProperties) : undefined;
  return (
    <article className={cx("bw-card", state, selected && "selected")} style={style} data-state={state}>
      <div className="bw-card-head">
        {id && <span className="id">{id}</span>}
        {section}
        <span className="sp" />
        <Pill state={state} />
      </div>
      <h3 className="bw-card-title">{title}</h3>
      {children && <div className="bw-card-body">{children}</div>}
      {foot && <div className="bw-card-foot">{foot}</div>}
    </article>
  );
}

// A person's avatar: their picture, or their initial on a neutral disc.
export function Avatar({ name, src, size = 24, agent }: { name: string; src?: string | null; size?: number; agent?: boolean }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) } as CSSProperties;
  return (
    <span className={cx("bw-avatar", agent && "agent")} style={style} title={name} aria-label={name} role="img">
      {src ? <img src={src} alt="" width={size} height={size} /> : (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

// Overlapping avatars, with "+N" past the limit.
export function AvatarStack({ people, max = 5, size = 24 }: { people: { id: string; name: string; src?: string | null }[]; max?: number; size?: number }) {
  const shown = people.slice(0, max);
  return (
    <span className="bw-avatars" aria-label={`${people.length} members`}>
      {shown.map((p) => <Avatar key={p.id} name={p.name} src={p.src} size={size} />)}
      {people.length > max && <span className="bw-avatar more" style={{ width: size, height: size }}>+{people.length - max}</span>}
    </span>
  );
}

// A count that needs attention, like blocked sessions on a board.
export function Badge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return <span className="bw-badge" aria-label={`${count} ${label}`} title={`${count} ${label}`}>{count}</span>;
}

export function Seal({ children = "Completed" }: { children?: ReactNode }) {
  return <span className="bw-seal">{children}</span>;
}

export function Progress({ done, total, label, live, compact }: { done: number; total: number; label?: string; live?: boolean; compact?: boolean }) {
  const p = total ? Math.min(1, done / total) : 0;
  const bar = <div className={cx("bw-bar", live && "live")} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ "--p": p } as CSSProperties} /></div>;
  if (compact) return <div className="bw-prog compact">{bar}<span className="n">{done}/{total}</span></div>;
  return (
    <div className="bw-prog">
      <div className="bw-prog-row">{label && <span>{label}</span>}<span className="sp" /><span className="n">{done} of {total}</span></div>
      {bar}
    </div>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg className="bw-spin" width={size} height={size} viewBox="0 0 16 16" fill="none" aria-label="Loading">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange?: (id: T) => void }) {
  return (
    <div className="bw-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={cx("bw-tab", t.id === value && "on")} onClick={() => onChange?.(t.id)}>
          {t.label}{t.count != null && <span>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange?: (id: T) => void }) {
  return (
    <div className="bw-seg" role="radiogroup">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={cx(o.id === value && "on")} onClick={() => onChange?.(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Menu({ children }: { children: ReactNode }) {
  return <div className="bw-menu" role="menu">{children}</div>;
}
export function MenuItem({ children, hint, ...p }: BtnProps & { hint?: ReactNode }) {
  return <button type="button" role="menuitem" {...p} className="bw-menu-item">{children}<span className="sp" />{hint && <span className="r">{hint}</span>}</button>;
}
export function MenuSeparator() {
  return <div className="bw-menu-sep" role="separator" />;
}

export function SearchField({ children, ...p }: InputHTMLAttributes<HTMLInputElement> & { children?: ReactNode }) {
  return (
    <div className="bw-search">
      <label className="bw-search-field">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" strokeLinecap="round" /></svg>
        <input type="search" placeholder="Search" {...p} />
        <Kbd>Esc</Kbd>
      </label>
      {children && <div className="bw-search-results">{children}</div>}
    </div>
  );
}
export function SearchGroup({ name, color = 1 }: { name: string; color?: number }) {
  return <div className="bw-search-group" style={{ "--sec": `var(--sec-${((color - 1) % 6) + 1})` } as CSSProperties}><i />{name}</div>;
}
export function SearchRow({ id, title, state, selected }: { id: string; title: string; state: SessionState; selected?: boolean }) {
  return <div className={cx("bw-search-row", selected && "sel")}><span className="id">{id}</span><span className="t">{title}</span><Pill state={state} /></div>;
}

export function Input({ danger, error, ...p }: InputHTMLAttributes<HTMLInputElement> & { danger?: boolean; error?: string }) {
  const input = <input {...p} className={cx("bw-input", danger && "danger", p.className)} aria-invalid={error ? true : undefined} />;
  if (!error) return input;
  return <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>{input}<span className="bw-field-err">{error}</span></span>;
}

export function Checkbox({ checked }: { checked?: boolean }) {
  return <span className={cx("bw-check", checked && "on")} role="checkbox" aria-checked={!!checked} />;
}

export function Option({ letter, children, selected, chosen, multi, ...p }: BtnProps & { letter: string; selected?: boolean; chosen?: boolean; multi?: boolean }) {
  return (
    <button type="button" {...p} className={cx("bw-opt", selected && "on", chosen && "chosen")}>
      {multi ? <Checkbox checked={selected} /> : <span className="l">{letter}</span>}
      <span>{children}</span>
    </button>
  );
}

export function Checks({ title = "Acceptance checks", rows }: { title?: string; rows: { text: string; pass?: boolean }[] }) {
  const passed = rows.filter((r) => r.pass).length;
  return (
    <div className="bw-checks">
      <div className="bw-checks-head"><b>{title}</b><span className="sp" /><span className="bw-mono">{passed}/{rows.length}</span></div>
      {rows.map((r, i) => <div key={i} className={cx("bw-checks-row", r.pass === true && "pass", r.pass === false && "fail")}><Dot />{r.text}</div>)}
    </div>
  );
}

export function Sheet({ id, meta, title, children, foot }: { id?: string; meta?: ReactNode; title: string; children?: ReactNode; foot?: ReactNode }) {
  return (
    <section className="bw-sheet" role="dialog" aria-label={title}>
      <header className="bw-sheet-head">
        <div className="bw-sheet-meta">{id && <span className="id">{id}</span>}{meta}<span className="sp" /></div>
        <h2 className="bw-sheet-title">{title}</h2>
      </header>
      <div className="bw-sheet-body">{children}</div>
      {foot && <footer className="bw-sheet-foot">{foot}</footer>}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="bw-empty"><b>{title}</b>{children && <span>{children}</span>}</div>;
}

export function ThemePicker({ value, onChange }: { value: Theme; onChange?: (t: Theme) => void }) {
  const opts: { id: Theme; label: string }[] = [{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }, { id: "system", label: "System" }];
  return (
    <div className="bw-themes" role="radiogroup" aria-label="Theme">
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={cx("bw-theme", o.id === value && "on")} onClick={() => onChange?.(o.id)}>
          <span className="pv">{o.id !== "dark" && <span className="l" />}{o.id !== "light" && <span className="d" />}</span>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export { Composer, Attachments, COMPOSER_SURFACES } from "./composer/Composer";
export { EMOJI } from "./composer/emoji";
export { Markdown } from "./composer/MarkdownView";
export type { Surface, Person } from "./composer/Composer";
export type { Attachment, LinkPreview, Message } from "./composer/attachments";
