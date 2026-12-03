// A new board from a brief (S-7 entry point; S-8 drafts the board's sessions from the brief).
import { Composer } from "@boardwork/ui";
import { useState } from "react";
import { type Me, createBoard, unfurlLink } from "../api";
import { navigate } from "../nav";
import { Topbar } from "./Topbar";

export function NewBoard({ me }: { me: Me }) {
  const [error, setError] = useState("");
  return (
    <div className="app">
      <Topbar me={me} />
      <main className="new-board">
        <h1>New board</h1>
        <p>Describe what this board should build: who it is for, what it must do, and anything you already decided.</p>
        <Composer
          surface="brief"
          unfurl={unfurlLink}
          autoFocus
          onSend={async (m) => {
            setError("");
            try {
              const b = await createBoard(m.markdown);
              navigate(`/board/${b.id}`);
            } catch (e) {
              setError((e as Error).message);
              throw e;
            }
          }}
        />
        {error && <p className="bw-field-err">{error}</p>}
      </main>
    </div>
  );
}
