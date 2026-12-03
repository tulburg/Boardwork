// The design system reference page (S-5): every @boardwork/ui component, in light and dark.
import {
  Avatar, AvatarStack, Badge, Button, Card, Composer, Markdown, Checks, Chip, Dot, Empty, IconButton, Input, Kbd, LiveDot, Menu, MenuItem, MenuSeparator,
  Option, Pill, Progress, SESSION_STATES, SearchField, SearchGroup, SearchRow, Seal, Segmented, SectionTag,
  Sheet, Spinner, Tabs, ThemePicker, VersionTag,
} from "@boardwork/ui";
import type { ReactNode } from "react";
import { unfurlLink } from "./api";

const PEOPLE = [
  { handle: "tolu", name: "Tolu", kind: "user" as const },
  { handle: "ada", name: "Ada", kind: "user" as const },
  { handle: "claude", name: "Claude", kind: "agent" as const },
  { handle: "codex", name: "Codex", kind: "agent" as const },
];

// Every component the reference page shows; the test checks each renders in both themes.
export const REFERENCE_COMPONENTS = [
  "Button", "IconButton", "Kbd", "Pill", "Dot", "LiveDot", "SectionTag", "Chip", "VersionTag", "Card", "Seal",
  "Progress", "Spinner", "Tabs", "Segmented", "Menu", "SearchField", "Input", "Option", "Checks", "Sheet", "Empty", "ThemePicker", "Composer", "Avatar", "AvatarStack", "Badge", "Markdown",
] as const;

function Item({ name, children }: { name: (typeof REFERENCE_COMPONENTS)[number]; children: ReactNode }) {
  return (
    <section className="ref-item" data-component={name}>
      <h3>{name}</h3>
      <div className="ref-demo">{children}</div>
    </section>
  );
}

function Gallery() {
  return (
    <>
      <Item name="Button">
        <Button variant="primary">Queue session</Button>
        <Button>Open</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Reject</Button>
        <Button size="sm">Small</Button>
        <Button disabled>Disabled</Button>
      </Item>
      <Item name="IconButton">
        <IconButton label="Previous">&#8592;</IconButton>
        <IconButton label="Next">&#8594;</IconButton>
      </Item>
      <Item name="Kbd"><Kbd>&#8984;K</Kbd><Kbd>Esc</Kbd></Item>
      <Item name="Pill">
        {SESSION_STATES.map((s) => <Pill key={s} state={s} />)}
        <Pill state="rejected" /><Pill state="recorded" /><Pill state="design" />
      </Item>
      <Item name="Dot"><Dot /><Dot color="var(--green-strong)" /><Dot color="var(--amber)" /><Dot color="var(--red)" /></Item>
      <Item name="LiveDot"><LiveDot>Live</LiveDot><LiveDot on={false}>Offline</LiveDot></Item>
      <Item name="SectionTag">
        {["Foundation", "Design system", "Boards", "Sessions", "Agents", "Chat"].map((s, i) => <SectionTag key={s} name={s} color={i + 1} />)}
      </Item>
      <Item name="Chip"><Chip id="S-3">Auth and tokens</Chip><Chip id="Q-6" blocked>Org level</Chip></Item>
      <Item name="VersionTag"><VersionTag version={2} /><VersionTag version={3} isNew /></Item>
      <Item name="Card">
        <div className="ref-cards">
          <Card state="pending" id="S-22" title="Agents draft and split sessions" section={<SectionTag name="Agents" color={5} />}>Drafted, not picked up.</Card>
          <Card state="queued" id="S-6" title="Rich composer for every message surface" section={<SectionTag name="Design system" color={2} />}>Scheduled for build.</Card>
          <Card state="active" agent="claude" id="S-5" title="Design system ported from Spill" section={<SectionTag name="Design system" color={2} />} foot={<Progress done={34} total={44} live compact />}>Claude is building it.</Card>
          <Card state="active" agent="openai" id="S-7" title="Dashboard" section={<SectionTag name="Boards" color={3} />}>Codex is building it.</Card>
          <Card state="blocked" id="S-20" title="Agent invite links" section={<SectionTag name="Agents" color={5} />} foot={<Chip id="Q-3" blocked>How agents connect</Chip>}>Waiting on a decision.</Card>
          <Card state="completed" id="S-4" title="Desktop app shell" section={<SectionTag name="Foundation" color={1} />} foot={<Seal />}>Built and checked.</Card>
        </div>
      </Item>
      <Item name="Seal"><Seal /></Item>
      <Item name="Progress">
        <div className="ref-col"><Progress done={12} total={44} label="Building" live /><Progress done={44} total={44} label="Done" /><Progress done={3} total={16} compact /></div>
      </Item>
      <Item name="Spinner"><Spinner /><span>Loading</span></Item>
      <Item name="Tabs"><div className="ref-col"><Tabs value="spec" tabs={[{ id: "spec", label: "Spec" }, { id: "timeline", label: "Timeline", count: 12 }, { id: "chat", label: "Chat", count: 3 }]} /></div></Item>
      <Item name="Segmented"><Segmented value="yours" options={[{ id: "yours", label: "Yours" }, { id: "others", label: "Others" }]} /></Item>
      <Item name="Menu">
        <Menu>
          <MenuItem hint="⌘1">Boardwork</MenuItem>
          <MenuItem hint="⌘2">Spill</MenuItem>
          <MenuSeparator />
          <MenuItem>New board</MenuItem>
          <MenuItem disabled>Import (later)</MenuItem>
        </Menu>
      </Item>
      <Item name="SearchField">
        <SearchField defaultValue="token">
          <SearchGroup name="Foundation" color={1} />
          <SearchRow id="S-3" title="User auth and session-scoped agent tokens" state="completed" selected />
          <SearchRow id="S-2" title="Secure socket layer" state="completed" />
          <SearchGroup name="Design system" color={2} />
          <SearchRow id="S-5" title="Design system ported from Spill" state="active" />
        </SearchField>
      </Item>
      <Item name="Input">
        <Input placeholder="Board title" />
        <Input danger placeholder="Why reject it?" error="Say why before rejecting" />
      </Item>
      <Item name="Option">
        <div className="ref-col">
          <Option letter="A">Build the queued specs in order</Option>
          <Option letter="B" selected>Review the designs first</Option>
          <Option letter="C" chosen>Recorded answer</Option>
          <Option letter="D" multi selected>Multi-select option</Option>
        </div>
      </Item>
      <Item name="Checks">
        <div className="ref-col"><Checks rows={[{ text: "Every Spill token has a note", pass: true }, { text: "Reference page renders in both themes", pass: true }, { text: "Fonts match Spill", pass: false }, { text: "Not checked yet" }]} /></div>
      </Item>
      <Item name="Sheet">
        <Sheet id="S-5" meta={<Pill state="active" />} title="Design system ported from Spill" foot={<><Button variant="ghost">Close</Button><Button variant="primary">Mark done</Button></>}>
          <Tabs value="spec" tabs={[{ id: "spec", label: "Spec" }, { id: "timeline", label: "Timeline", count: 4 }]} />
          <p style={{ color: "var(--text-2)" }}>Boardwork looks and feels like Spill, but sharper.</p>
        </Sheet>
      </Item>
      <Item name="Empty"><Empty title="No sessions yet">Draft one from the board's brief.</Empty></Item>
      <Item name="Composer">
        <div className="ref-col ref-composers">
          {(["brief", "session", "chat"] as const).map((s) => (
            <div key={s} className="ref-surface" data-surface-demo={s}>
              <span>{s === "brief" ? "Board brief" : s === "session" ? "Session message" : "Chat"}</span>
              <Composer surface={s} people={PEOPLE} unfurl={unfurlLink} onSend={(m) => console.log("send", s, m)} />
            </div>
          ))}
        </div>
      </Item>
      <Item name="Avatar"><Avatar name="Tolu" size={32} /><Avatar name="Ada" /><Avatar name="Claude" agent /></Item>
      <Item name="AvatarStack"><AvatarStack people={["Tolu", "Ada", "Grace", "Linus", "Ken", "Barbara", "Dennis"].map((n) => ({ id: n, name: n }))} /></Item>
      <Item name="Badge"><Badge count={1} label="blocked sessions" /><Badge count={12} label="blocked sessions" /></Item>
      <Item name="Markdown">
        <div className="ref-col"><Markdown source={"## Brief\nAn MVP for **sharing recipes** with `friends`.\n- Sign in\n    - with GitHub\n1. Draft\n2. Build\n- [x] Decide the stack\n> Keep it small\n```ts\nconst board = await createBoard(brief);\n```"} /></div>
      </Item>
      <Item name="ThemePicker"><div className="ref-col"><ThemePicker value="system" /></div></Item>
    </>
  );
}

const css = `
.ref { display: grid; grid-template-columns: 1fr 1fr; min-height: 100vh; }
.ref-pane { padding: var(--edge); background: var(--canvas); color: var(--text); display: flex; flex-direction: column; gap: var(--space-8); min-width: 0; }
.ref-pane > h2 { margin: 0; font-size: var(--text-xl); line-height: var(--leading-xl); font-weight: var(--weight-strong); }
.ref-item { display: flex; flex-direction: column; gap: var(--space-3); }
.ref-item > h3 { margin: 0; font-size: var(--text-sm); font-weight: var(--weight-medium); color: var(--muted); }
.ref-demo { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.ref-cards { display: flex; flex-direction: column; gap: var(--space-4); }
.ref-surface { display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--text-sm); color: var(--muted); }
.ref-composers { gap: var(--space-5); }
.ref-col { display: flex; flex-direction: column; gap: var(--space-2); width: 100%; max-width: 440px; }
`;

export function Reference() {
  return (
    <div className="ref">
      <style>{css}</style>
      <div className="ref-pane" data-theme="light"><h2>Light</h2><Gallery /></div>
      <div className="ref-pane" data-theme="dark"><h2>Dark</h2><Gallery /></div>
    </div>
  );
}
