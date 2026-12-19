import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { copyToInternal, pasteFromMenu } from "./actions";
import { loadDoc, setState, state } from "./store";
import type { Doc, Region } from "./types";

const doc = (regions: Region[]): Doc => ({ format: "quire/1", meta: { title: "T" }, regions }) as Doc;

describe("pasting regions with images", () => {
  afterEach(() => vi.restoreAllMocks());

  it("drops the paste when another document opens while the images are staged", async () => {
    const img: Region = { id: "i", kind: "image", at: [0, 0], src: "pic.png" } as Region;
    loadDoc(doc([img]), null);
    setState("assets", "pic.png", "data:image/png;base64,AAAA");
    setState({ selection: ["i"] });
    copyToInternal();
    let release!: (s: string) => void;
    vi.spyOn(api, "stageImage").mockReturnValue(new Promise<string>((r) => (release = r)));
    loadDoc(doc([]), null);
    setState("assets", {});
    const pasting = pasteFromMenu();
    // the paste starts on the empty document; open another before the image is staged
    loadDoc(doc([{ id: "z", kind: "math", at: [0, 0], expr: "x := 1" } as Region]), null);
    release("staged.png");
    await pasting;
    expect(state.doc.regions.map((r) => r.id)).toEqual(["z"]);
  });
});
