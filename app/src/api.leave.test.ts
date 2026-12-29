// The question the desktop app asks before unsaved changes are left behind.
import { beforeEach, expect, it, vi } from "vitest";

const said = vi.hoisted(() => ({ answer: "" }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: () => Promise.resolve(said.answer) }));

beforeEach(() => {
  vi.resetModules();
  Object.assign(window, { __TAURI_INTERNALS__: {} });
});

const leave = async (answer: string, saves = true) => {
  said.answer = answer;
  let dirty = true;
  const save = vi.fn(() => Promise.resolve(void (saves && (dirty = false))));
  const { leaveUnsaved } = await import("./api");
  return { goes: await leaveUnsaved(() => dirty, save), saved: save.mock.calls.length };
};

it("goes on once saved, or without saving when told to, and otherwise stays", async () => {
  expect(await leave("Save")).toEqual({ goes: true, saved: 1 });
  // the save dialog was cancelled
  expect(await leave("Save", false)).toEqual({ goes: false, saved: 1 });
  expect(await leave("Don't Save")).toEqual({ goes: true, saved: 0 });
  expect(await leave("Cancel")).toEqual({ goes: false, saved: 0 });
});
