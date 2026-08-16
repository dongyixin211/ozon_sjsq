const LOCAL_ASSISTANT_URL = "http://127.0.0.1:17641";

export interface BrowserWorkspaceUpload {
  path: string;
  label: string;
  fileCount: number;
  totalBytes: number;
}

export interface BrowserPathSelection {
  path: string;
  label: string;
}

const browserRelativePaths = new WeakMap<File, string>();

interface BrowserFilePayload {
  path: string;
  contentBase64: string;
}

interface FileSystemFileHandleLike {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  path?: string;
  fullPath?: string;
}

interface FileSystemDirectoryHandleLike {
  kind: "directory";
  name: string;
  values(): AsyncIterableIterator<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
  path?: string;
  fullPath?: string;
}

interface BrowserWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandleLike>;
  showOpenFilePicker?: (options?: { multiple?: boolean }) => Promise<FileSystemFileHandleLike[]>;
}

export async function pickBrowserPath(mode: "dir" | "file", _output: boolean, onSelected?: (label: string) => void): Promise<BrowserPathSelection | null> {
  const browserWindow = window as BrowserWindow;
  if (mode === "dir" && browserWindow.showDirectoryPicker) {
    const handle = await browserWindow.showDirectoryPicker({ mode: "read", id: "ozon-sjsq-directory-picker" });
    const path = handle.fullPath || handle.path || handle.name;
    onSelected?.(path);
    return { path, label: path };
  }

  if (mode === "file" && browserWindow.showOpenFilePicker) {
    const handles = await browserWindow.showOpenFilePicker({ multiple: false });
    const handle = handles[0];
    if (!handle) return null;
    const file = await handle.getFile();
    const path = handle.fullPath || handle.path || file.name;
    onSelected?.(path);
    return { path, label: path };
  }

  const files = await pickWithFileInput(mode);
  if (files.length === 0) return null;
  const fallbackPath = (files[0] as File & { path?: string; fullPath?: string }).fullPath || (files[0] as File & { path?: string }).path || (mode === "dir" ? directoryLabel(files) : files[0].name);
  onSelected?.(fallbackPath);
  return { path: fallbackPath, label: fallbackPath };
}
export async function uploadBrowserFiles(files: FileList | File[], label: string): Promise<BrowserWorkspaceUpload> {
  const selected = Array.from(files);
  if (selected.length === 0) throw new Error("?????????");
  const payload: BrowserFilePayload[] = [];
  for (const file of selected) {
    payload.push({
      path: browserRelativePaths.get(file) || file.webkitRelativePath || file.name,
      contentBase64: await readFileAsBase64(file),
    });
  }
  const response = await fetch(LOCAL_ASSISTANT_URL + "/browser-files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, files: payload }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.path !== "string") {
    throw new Error(typeof data.message === "string" ? data.message : "????????????");
  }
  return data as BrowserWorkspaceUpload;
}

export async function createBrowserOutputWorkspace(label: string): Promise<BrowserWorkspaceUpload> {
  const response = await fetch(LOCAL_ASSISTANT_URL + "/browser-output", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.path !== "string") {
    throw new Error(typeof data.message === "string" ? data.message : "??????????");
  }
  return data as BrowserWorkspaceUpload;
}

export function browserWorkspaceDownloadUrl(path: string) {
  return LOCAL_ASSISTANT_URL + "/browser-download?path=" + encodeURIComponent(path);
}

async function readDirectoryFiles(directory: FileSystemDirectoryHandleLike, prefix = ""): Promise<File[]> {
  const files: File[] = [];
  for await (const entry of directory.values()) {
    const relativePath = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.kind === "file") {
      const file = await entry.getFile();
      browserRelativePaths.set(file, relativePath);
      files.push(file);
    } else {
      files.push(...await readDirectoryFiles(entry, relativePath));
    }
  }
  return files;
}

function pickWithFileInput(mode: "dir" | "file"): Promise<File[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = mode === "dir";
    if (mode === "dir") input.setAttribute("webkitdirectory", "");
    input.accept = mode === "file" ? "*/*" : "image/*,.xlsx,.xls,.csv";
    input.onchange = () => resolve(Array.from(input.files || []));
    input.oncancel = () => resolve([]);
    input.onerror = () => reject(new Error("?????????"));
    input.click();
  });
}

function directoryLabel(files: File[]): string {
  const relativePath = files[0]?.webkitRelativePath || files[0]?.name || "?????";
  return relativePath.split("/")[0] || "?????";
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("???????" + file.name));
    reader.onload = () => {
      const result = String(reader.result || "");
      const commaIndex = result.indexOf(",");
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

