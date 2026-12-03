import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { App } from "../src/App";

test("the app page renders the Boardwork name and icon", () => {
  const html = renderToString(<App />);
  expect(html).toContain("Boardwork");
  expect(html).toContain('src="/favicon.png"');
});
