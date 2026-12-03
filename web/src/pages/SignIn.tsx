// Sign in with GitHub (D-2).
// back: a page to return to after signing in, such as a share link.
export function SignIn({ back }: { back?: string } = {}) {
  return (
    <main className="signin">
      <div className="signin-card">
        <img src="/favicon.png" alt="" width={40} height={40} />
        <h1>Sign in to Boardwork</h1>
        <p>{back ? "Sign in to open the board this link shares." : "Plan and build with your team and your coding agents on one board."}</p>
        <a className="bw-btn primary" href={back ? `/auth/github?return=${encodeURIComponent(back)}` : "/auth/github"}>Continue with GitHub</a>
      </div>
    </main>
  );
}
