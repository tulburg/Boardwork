// Sign in with GitHub (D-2).
export function SignIn() {
  return (
    <main className="signin">
      <div className="signin-card">
        <img src="/favicon.png" alt="" width={40} height={40} />
        <h1>Sign in to Boardwork</h1>
        <p>Plan and build with your team and your coding agents on one board.</p>
        <a className="bw-btn primary" href="/auth/github">Continue with GitHub</a>
      </div>
    </main>
  );
}
