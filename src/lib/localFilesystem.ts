const LOCAL_ASSISTANT_URL = "http://127.0.0.1:17641";

export interface LocalFilesystemEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

export interface LocalFilesystemListing {
  path: string;
  entries: LocalFilesystemEntry[];
}

export async function browseLocalDirectory(path: string): Promise<LocalFilesystemListing> {
  const response = await fetch(LOCAL_ASSISTANT_URL + "/browser-browse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.path !== "string" || !Array.isArray(data.entries)) {
    throw new Error(typeof data.message === "string" ? data.message : "无法读取本地目录");
  }
  return data as LocalFilesystemListing;
}
