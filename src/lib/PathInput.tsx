import { ChevronLeft, FileSearch, FolderOpen, LoaderCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { browseLocalDirectory, type LocalFilesystemEntry } from "./localFilesystem";

const isTauri = "__TAURI_INTERNALS__" in window;

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  mode?: "dir" | "file" | "any";
  output?: boolean;
}

function parentDirectory(path: string) {
  const trimmed = path.replace(/[\\/]+$/, "");
  const separator = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (separator < 0) return "";
  if (separator === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3);
  return trimmed.slice(0, separator) || "";
}

function startDirectory(value: string, mode: Props["mode"]) {
  return mode === "file" ? parentDirectory(value) : value;
}

export function PathInput({ value, onChange, placeholder, mode = "dir" }: Props) {
  const [open, setOpen] = useState(false);
  const label = mode === "file" ? "选择文件" : "选择文件夹";

  return (
    <>
      <div className="path-input-group">
        <input
          value={value}
          readOnly={!isTauri}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder ?? label}
          title={value}
        />
        {value ? (
          <button className="icon-button" type="button" title="清空" aria-label="清空" onClick={() => onChange("")}>
            ×
          </button>
        ) : null}
        <button className="icon-button" type="button" title={label} aria-label={label} onClick={() => setOpen(true)}>
          {mode === "file" ? <FileSearch size={16} /> : <FolderOpen size={16} />}
        </button>
      </div>
      {open ? (
        <LocalPathPicker
          initialPath={startDirectory(value, mode)}
          mode={mode}
          onCancel={() => setOpen(false)}
          onSelect={(path) => {
            onChange(path);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

interface LocalPathPickerProps {
  initialPath: string;
  mode: Props["mode"];
  onCancel: () => void;
  onSelect: (path: string) => void;
}

function LocalPathPicker({ initialPath, mode, onCancel, onSelect }: LocalPathPickerProps) {
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [entries, setEntries] = useState<LocalFilesystemEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (path: string, fallbackToRoots = false) => {
    setLoading(true);
    setError("");
    try {
      const listing = await browseLocalDirectory(path);
      setCurrentPath(listing.path);
      setEntries(listing.entries);
    } catch (reason) {
      if (path && fallbackToRoots) {
        await load("", false);
        return;
      }
      setEntries([]);
      setError(reason instanceof Error ? reason.message : "无法读取本地目录");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(initialPath, true);
  }, [initialPath]);

  const openEntry = (entry: LocalFilesystemEntry) => {
    if (entry.isDirectory) {
      void load(entry.path);
      return;
    }
    if (mode !== "dir") onSelect(entry.path);
  };

  const visibleEntries = entries.filter((entry) => mode !== "dir" || entry.isDirectory);
  const parentPath = parentDirectory(currentPath);
  const canGoToRoots = Boolean(parentPath || /^[A-Za-z]:[\\/]?$/.test(currentPath));
  const pickerTitle = mode === "file" ? "选择本地文件" : "选择本地文件夹";

  return (
    <div className="local-path-picker-backdrop" role="dialog" aria-modal="true" aria-label={pickerTitle}>
      <section className="local-path-picker">
        <header className="local-path-picker-header">
          <div>
            <strong>{pickerTitle}</strong>
            <span>从本机目录中选择</span>
          </div>
          <button className="icon-button" type="button" aria-label="关闭" title="关闭" onClick={onCancel}><X size={16} /></button>
        </header>
        <div className="local-path-picker-toolbar">
          <button
            className="icon-button"
            type="button"
            aria-label="上一级"
            title="上一级"
            disabled={!canGoToRoots || loading}
            onClick={() => void load(parentPath)}
          >
            <ChevronLeft size={16} />
          </button>
          <div className="local-path-picker-current" title={currentPath || "本机位置"}>{currentPath || "本机位置"}</div>
          <button className="secondary-button" type="button" disabled={loading} onClick={() => void load(currentPath)}>刷新</button>
        </div>
        <div className="local-path-picker-body">
          {loading ? <div className="local-path-picker-empty"><LoaderCircle className="spin" size={18} /> 正在读取目录</div> : null}
          {!loading && error ? <div className="local-path-picker-error">{error}</div> : null}
          {!loading && !error && visibleEntries.length === 0 ? <div className="local-path-picker-empty">当前目录没有可选择的项目</div> : null}
          {!loading && !error ? visibleEntries.map((entry) => (
            <button
              key={entry.path}
              className="local-path-picker-entry"
              type="button"
              aria-label={entry.name}
              title={entry.path}
              onClick={() => openEntry(entry)}
              onDoubleClick={() => entry.isDirectory && void load(entry.path)}
            >
              {entry.isDirectory ? <FolderOpen size={18} /> : <FileSearch size={18} />}
              <span className="local-path-picker-entry-name">{entry.name}</span>
              <span className="local-path-picker-entry-size">{entry.isDirectory ? "文件夹" : `${Math.max(1, Math.ceil(entry.size / 1024))} KB`}</span>
            </button>
          )) : null}
        </div>
        <footer className="local-path-picker-footer">
          <span title={currentPath}>{currentPath || "请选择磁盘或常用目录"}</span>
          <div className="toolbar">
            <button className="secondary-button" type="button" onClick={onCancel}>取消</button>
            {mode === "dir" ? <button className="primary-button" type="button" disabled={!currentPath || loading} onClick={() => onSelect(currentPath)}>选择此文件夹</button> : null}
          </div>
        </footer>
      </section>
    </div>
  );
}