import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { SignIn } from "../src/pages/SignIn";

test("the sign-in page shows the Boardwork name, icon and GitHub sign-in", () => {
  const html = renderToString(<SignIn />);
  expect(html).toContain("Sign in to Boardwork");
  expect(html).toContain('src="/favicon.png"');
  expect(html).toContain('href="/auth/github"');
});
