import { describe, expect, it } from "vitest";
import { utilisationLevel, utilisationText } from "./checks";

describe("utilisation (#243)", () => {
  it("is a whole percentage", () => {
    expect(utilisationText(0.87)).toBe("87%");
    expect(utilisationText(0.004)).toBe("0%");
    expect(utilisationText(1)).toBe("100%");
    expect(utilisationText(1.354)).toBe("135%");
  });

  it("agrees with the ✓ or ✗ beside it at the limit", () => {
    // under the limit never reads 100%, over it never reads 100% or less
    expect(utilisationText(0.9996)).toBe("99%");
    expect(utilisationText(1.0004)).toBe("101%");
  });

  it("is coloured by how close it is", () => {
    expect(utilisationLevel(0.89)).toBe("ok");
    expect(utilisationLevel(0.9)).toBe("near");
    expect(utilisationLevel(1)).toBe("near");
    expect(utilisationLevel(1.01)).toBe("over");
  });
});
