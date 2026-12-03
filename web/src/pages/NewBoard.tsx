// A new board from a brief (S-8): the brief in the composer with its files and links, and the
// board's build setting. The board is private to its creator until they share it.
import { Composer } from "@boardwork/ui";
import { useState } from "react";
import { type BuildMode, type Me, createBoard, toBriefAttachments, unfurlLink } from "../api";
import { navigate } from "../nav";
import { BuildModeChoice } from "./BuildMode";
import { Topbar } from "./Topbar";

export function NewBoard({ me }: { me: Me }) {
  const [mode, setMode] = useState<BuildMode>("approval");
  const [error, setError] = useState("");
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="new-board">
        <h1>New board</h1>
        <p>Describe what this board is for, like an MVP, the next release or a bug hunt. Attach files, links to other boards and anything else the project needs.</p>
        <Composer
          surface="brief"
          unfurl={unfurlLink}
          autoFocus
          onSend={async (m) => {
            setError("");
            try {
              const b = await createBoard(m.markdown, { build_mode: mode, attachments: await toBriefAttachments(m.attachments) });
              navigate(`/board/${b.id}`);
            } catch (e) {
              setError((e as Error).message);
              throw e;
            }
          }}
        />
        {error && <p className="bw-field-err">{error}</p>}
        <section className="new-board-settings">
          <h2>Build setting</h2>
          <BuildModeChoice value={mode} onChange={setMode} />
          <p className="note">The board is private: only you can see it until you share it.</p>
        </section>
      </main>
    </div>
  );
}
