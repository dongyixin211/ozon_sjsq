use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

pub const ROOT_DIR_NAME: &str = "browser-workspaces";

pub fn create(app: &AppHandle, label: &str) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Unable to locate local workspace directory: {error}"))?
        .join(ROOT_DIR_NAME)
        .join(Uuid::new_v4().to_string());
    fs::create_dir_all(&root)
        .map_err(|error| format!("Unable to create local workspace directory: {error}"))?;
    fs::write(root.join(".browser-workspace"), label)
        .map_err(|error| format!("Unable to initialize local workspace directory: {error}"))?;
    Ok(root)
}

pub fn write_file(root: &Path, relative_path: &str, bytes: &[u8]) -> Result<(), String> {
    let relative_path = sanitize_relative_path(relative_path)
        .ok_or_else(|| "Invalid browser upload path".to_string())?;
    let destination = root.join(relative_path);
    if !destination.starts_with(root) {
        return Err("Invalid browser upload path".to_string());
    }
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Unable to create local file directory: {error}"))?;
    }
    fs::write(destination, bytes)
        .map_err(|error| format!("Unable to save browser selected file: {error}"))
}

pub fn ensure_browser_workspace_path(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let root = workspace_root(app)?;
    let root = root
        .canonicalize()
        .map_err(|error| format!("Unable to resolve local workspace directory: {error}"))?;
    let candidate = Path::new(path)
        .canonicalize()
        .map_err(|error| format!("Unable to resolve download result: {error}"))?;
    if candidate.starts_with(&root) {
        Ok(candidate)
    } else {
        Err("Only browser workspace results can be downloaded".to_string())
    }
}

pub fn workspace_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join(ROOT_DIR_NAME))
        .map_err(|error| format!("Unable to locate local workspace directory: {error}"))
}

pub fn sanitize_relative_path(path: &str) -> Option<String> {
    let normalized = path.replace('\\', "/");
    let candidate = Path::new(&normalized);
    if candidate.is_absolute() || normalized.contains(':') {
        return None;
    }
    let mut clean = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Normal(segment) => clean.push(segment),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    (!clean.as_os_str().is_empty()).then(|| clean.to_string_lossy().replace('\\', "/"))
}

#[cfg(test)]
mod tests {
    use super::sanitize_relative_path;

    #[test]
    fn rejects_paths_outside_the_browser_workspace() {
        assert_eq!(sanitize_relative_path("../../secret.txt"), None);
        assert_eq!(sanitize_relative_path("C:\\secret.txt"), None);
        assert_eq!(
            sanitize_relative_path("folder/item.png"),
            Some("folder/item.png".to_string())
        );
    }
}
