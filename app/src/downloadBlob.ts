/**
 * Hand a file to the browser to save. The link is in the page while it is clicked, and the blob
 * stays readable for a minute: a browser on a slow machine can start the download well over a
 * second after the click, and a blob revoked by then is a download that silently never comes.
 */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}
