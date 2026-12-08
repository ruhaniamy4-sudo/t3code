import type { EnvironmentId } from "@t3tools/contracts";
import { Directory, File, Paths } from "expo-file-system";

/**
 * Pages an agent rendered, saved when they load so a thread keeps them while its host is offline.
 * The served page carries its bootstrap and embedded images, so the file renders on its own.
 */
const DIRECTORY_NAME = "html-renders";
// The server refuses pages over 25 MiB, so a larger file is not a render.
const MAX_PAGE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

const saving = new Set<string>();

// Ids are not path-safe; hex keeps each one a single, reversible file name segment.
function hex(value: string): string {
  return Array.from(new TextEncoder().encode(value), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const rootDirectory = () => new Directory(Paths.document, DIRECTORY_NAME);

const environmentDirectory = (environmentId: EnvironmentId) =>
  new Directory(rootDirectory(), hex(environmentId));

const renderFile = (environmentId: EnvironmentId, attachmentId: string) =>
  new File(environmentDirectory(environmentId), `${hex(attachmentId)}.html`);

/** The saved copy's file URI, or null when this device has none. */
export function savedHtmlRenderUri(
  environmentId: EnvironmentId,
  attachmentId: string,
): string | null {
  try {
    const file = renderFile(environmentId, attachmentId);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** Saves the page at `url` once; a later call for a saved render does nothing. */
export async function saveHtmlRender(
  environmentId: EnvironmentId,
  attachmentId: string,
  url: string,
): Promise<void> {
  const target = renderFile(environmentId, attachmentId);
  if (saving.has(target.uri) || savedHtmlRenderUri(environmentId, attachmentId) !== null) return;
  saving.add(target.uri);
  // Android streams into the destination, so a failed download must not land at the final path.
  const temp = new File(environmentDirectory(environmentId), `${hex(attachmentId)}.tmp`);
  try {
    environmentDirectory(environmentId).create({ idempotent: true, intermediates: true });
    await File.downloadFileAsync(url, temp, { idempotent: true });
    if (temp.size <= 0 || temp.size > MAX_PAGE_BYTES) return;
    temp.moveSync(target, { overwrite: true });
    evictOldest();
  } catch (error) {
    console.warn("[html-render-cache] could not save a page", error);
  } finally {
    saving.delete(target.uri);
    try {
      if (temp.exists) temp.delete();
    } catch {}
  }
}

function evictOldest(): void {
  const root = rootDirectory();
  if (!root.exists) return;
  const files = root
    .list()
    .flatMap((entry) => (entry instanceof Directory ? entry.list() : [entry]))
    .filter((entry): entry is File => entry instanceof File && entry.uri.endsWith(".html"));
  let total = files.reduce((sum, file) => sum + file.size, 0);
  const oldestFirst = [...files].sort(
    (left, right) => (left.modificationTime ?? 0) - (right.modificationTime ?? 0),
  );
  for (const file of oldestFirst) {
    if (total <= MAX_TOTAL_BYTES) return;
    total -= file.size;
    file.delete();
  }
}

export function clearSavedHtmlRenders(environmentId: EnvironmentId): void {
  try {
    const directory = environmentDirectory(environmentId);
    if (directory.exists) directory.delete();
  } catch (error) {
    console.warn("[html-render-cache] could not remove saved pages", error);
  }
}

export function clearAllSavedHtmlRenders(): void {
  try {
    const directory = rootDirectory();
    if (directory.exists) directory.delete();
  } catch (error) {
    console.warn("[html-render-cache] could not remove saved pages", error);
  }
}
