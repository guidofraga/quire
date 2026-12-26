/** The bytes of a file as base64, for the engine, and back. */
export function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const bytesOf = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
