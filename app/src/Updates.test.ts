import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { checkForUpdates, UpdateBanner } from "./Updates";

const { check } = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("./api", () => ({ api: {}, isTauri: true }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("0.13.0") }));

describe("checking for updates", () => {
  let dispose = () => {};
  afterEach(() => {
    dispose();
    document.body.replaceChildren();
  });

  it("a quiet check answering late doesn't bring back a banner put off with Later", async () => {
    const el = document.body.appendChild(document.createElement("div"));
    dispose = render(() => UpdateBanner({ beforeRestart: () => Promise.resolve(true) }), el);
    let answer!: (u: unknown) => void;
    check.mockImplementation(() => new Promise((r) => (answer = r)));
    // the quiet check at launch is on its way when the user asks
    const quiet = checkForUpdates();
    const manual = checkForUpdates(true);
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    answer({ version: "0.14.0", downloadAndInstall: vi.fn() });
    await manual;
    await quiet;
    // one question, both answered
    expect(check).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(el.textContent).toContain("0.14.0"));
    [...el.querySelectorAll("button")].find((b) => b.textContent === "Later")!.click();
    expect(el.textContent).not.toContain("0.14.0");

    // a quiet check after Later leaves it put off; asking again shows it
    check.mockResolvedValue({ version: "0.14.0", downloadAndInstall: vi.fn() });
    await checkForUpdates();
    expect(el.textContent).not.toContain("0.14.0");
    await checkForUpdates(true);
    expect(el.textContent).toContain("0.14.0");
  });
});
