// Settings read from the environment, read when used so tests can change them.
export const config = {
  get githubClientId() { return process.env.GITHUB_CLIENT_ID ?? ""; },
  get githubClientSecret() { return process.env.GITHUB_CLIENT_SECRET ?? ""; },
  get githubOAuthUrl() { return process.env.GITHUB_OAUTH_URL ?? "https://github.com"; },
  get githubApiUrl() { return process.env.GITHUB_API_URL ?? "https://api.github.com"; },
  get webUrl() { return process.env.WEB_URL ?? "http://localhost:3000"; },
  // The system rule for new sessions' privacy (S-18): boards and sessions inherit it unless set.
  get sessionPrivacy(): "unrestricted" | "restricted" { return process.env.BOARDWORK_SESSION_PRIVACY === "restricted" ? "restricted" : "unrestricted"; },
  get publicUrl() { return process.env.PUBLIC_URL ?? "https://localhost:4000"; },
};
