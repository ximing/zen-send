export interface DroppedTransferFile {
  name: string;
  size: number;
  type: string;
  data: ArrayBuffer;
}

export interface DroppedSourceSnapshot {
  entries: FileSystemEntry[];
  files: File[];
}

interface DataTransferLike {
  types?: ArrayLike<string> | null;
  items?: ArrayLike<DataTransferItem> | null;
  files?: ArrayLike<File> | null;
}

const MAX_DIRECTORY_DEPTH = 10;

export function hasDraggedFiles(dataTransfer: DataTransferLike | null | undefined): boolean {
  if (!dataTransfer) return false;

  if (dataTransfer.types) {
    const types = Array.from(dataTransfer.types);
    if (types.includes('Files') || types.includes('application/x-moz-file')) {
      return true;
    }
  }

  if (dataTransfer.items) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind === 'file') return true;
    }
  }

  return (dataTransfer.files?.length ?? 0) > 0;
}

/**
 * Snapshot FileSystemEntry and File objects synchronously inside the `drop`
 * handler before any `await`, because browsers clear `DataTransferItemList`
 * once the synchronous event dispatch finishes.
 */
export function snapshotDroppedSources(
  dataTransfer: DataTransferLike | null | undefined
): DroppedSourceSnapshot {
  const entries: FileSystemEntry[] = [];
  const files: File[] = [];

  if (!dataTransfer) {
    return { entries, files };
  }

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
      continue;
    }
    const file = item.getAsFile?.();
    if (file) {
      files.push(file);
    }
  }

  if (entries.length === 0 && files.length === 0 && dataTransfer.files) {
    files.push(...Array.from(dataTransfer.files));
  }

  return { entries, files };
}

async function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  const allEntries: FileSystemEntry[] = [];

  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    allEntries.push(...batch);
  }

  return allEntries;
}

async function collectEntryFiles(
  entry: FileSystemEntry,
  depth: number,
  getMimeType: (filename: string) => string,
  result: DroppedTransferFile[]
): Promise<void> {
  if (depth > MAX_DIRECTORY_DEPTH) return;

  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    if (file.name.startsWith('.')) return;

    const data = await file.arrayBuffer();
    result.push({
      name: file.name,
      size: file.size,
      type: file.type || getMimeType(file.name),
      data,
    });
    return;
  }

  if (entry.isDirectory) {
    if (entry.name.startsWith('.')) return;
    const dirEntry = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    for (const child of children) {
      await collectEntryFiles(child, depth + 1, getMimeType, result);
    }
  }
}

export async function readDroppedFiles(
  snapshot: DroppedSourceSnapshot,
  getMimeType: (filename: string) => string
): Promise<DroppedTransferFile[]> {
  const result: DroppedTransferFile[] = [];

  for (const entry of snapshot.entries) {
    await collectEntryFiles(entry, 0, getMimeType, result);
  }

  for (const file of snapshot.files) {
    if (file.name.startsWith('.')) continue;
    const data = await file.arrayBuffer();
    result.push({
      name: file.name,
      size: file.size,
      type: file.type || getMimeType(file.name),
      data,
    });
  }

  return result;
}
