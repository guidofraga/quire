import { describe, expect, it } from "vitest";
import { setModalsOpen } from "./a11y";
import { setWelcomeOpen, welcomeOpen } from "./Welcome";

describe("the Welcome screen at launch", () => {
  it("waits for a dialog opened before it, then shows", () => {
    setModalsOpen(1);
    setWelcomeOpen(true);
    expect(welcomeOpen()).toBe(false);
    setModalsOpen(0);
    expect(welcomeOpen()).toBe(true);
    // once showing, a dialog opened over it (Settings from the Welcome screen) leaves it there
    setModalsOpen(2);
    expect(welcomeOpen()).toBe(true);
    setWelcomeOpen(false);
    expect(welcomeOpen()).toBe(false);
    setModalsOpen(0);
  });
});
