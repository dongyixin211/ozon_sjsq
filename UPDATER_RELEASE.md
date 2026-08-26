# 客户端自动更新发布

## Client OSS Upload Requirement

- Windows client installers, `.sig` signature files, and the client OSS update manifest must be uploaded directly from this machine to OSS.
- Never upload installers or signatures to the production server for server-side relay to OSS; the server may only generate a short-lived PUT signing URL and receive the website manifest.
- Required flow: production server generates a short-lived PUT URL ? this machine uses `curl.exe --upload-file` to upload directly to OSS ? this machine verifies the OSS objects and manifest.
- If this machine has no OSS credentials, do not fall back to server relay; obtain a local upload authorization or a short-lived PUT signing URL first.
- After release, verify the installer, `.sig`, and `releases/windows/latest.json` were uploaded directly from this machine and return HTTP `200`.


## 发布授权门禁

- 默认只允许本地修改、测试和验证；不得自动部署网页或服务端、更新正式环境、上传 OSS、更新线上清单，也不得构建或上传客户端安装包。
- 每次发布前，必须等待用户在本次对话中明确发出“发布”“上线”“更新正式环境”等发布指令；未收到明确指令时，一律视为不允许发布。
- 收到发布指令后，才可执行版本号更新、构建、部署、OSS 上传及发布后核验。

1. 同时备份更新私钥和密码文件：`%APPDATA%\com.codex.ozon-sjsq\updater-signing.key`、`%APPDATA%\com.codex.ozon-sjsq\updater-signing.password`。任意一个丢失后，已安装客户端都无法验证新版本。
2. 同步修改 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 中的版本号。
3. 运行 `build-windows-exe.bat`。构建脚本会使用上述私钥生成 NSIS 更新包及 `.sig` 文件。
4. 将 `src-tauri/target/release/bundle/nsis` 中的更新压缩包上传到长期可访问的 HTTPS 地址。
5. 生成更新清单：

```powershell
npm run updater:manifest -- --version 1.2.3 --url https://下载地址/Ozon.SJSQ_1.2.3_x64-setup.nsis.zip --signature src-tauri/target/release/bundle/nsis/Ozon.SJSQ_1.2.3_x64-setup.nsis.zip.sig --notes "更新说明"
```

关键版本追加 `--required`，客户端检测到后会立即下载安装并重启；普通版本允许用户暂缓。

6. 部署服务端后，确认 `/updates/latest.json` 返回新清单。不要把私钥提交到项目或上传到服务器。

## 发布后必须做的双地址核验

客户端 Tauri updater 实际读取的是 `src-tauri/tauri.conf.json` 中 `plugins.updater.endpoints` 配置的 OSS 地址，不是网站 API 的 `/updates/latest.json`。两份清单必须同步更新：

- 网站清单：`https://api.dyxtoolai.cn/updates/latest.json`
- 客户端清单：`https://ghfjscfw.oss-cn-hangzhou.aliyuncs.com/releases/windows/latest.json`

发布完成后必须分别执行：

```powershell
$server = Invoke-RestMethod "https://api.dyxtoolai.cn/updates/latest.json?verify=$(Get-Date -Format yyyyMMddHHmmss)"
$oss = Invoke-RestMethod "https://ghfjscfw.oss-cn-hangzhou.aliyuncs.com/releases/windows/latest.json?verify=$(Get-Date -Format yyyyMMddHHmmss)"
$server.version
$oss.version
```

两个版本号必须完全一致，并且都等于本次发布版本。不能只验证网站清单，否则客户端可能继续读取旧版本并显示“当前已经是最新版本”。

客户端更新包也必须验证：

```powershell
$manifest = Invoke-RestMethod "https://ghfjscfw.oss-cn-hangzhou.aliyuncs.com/releases/windows/latest.json?verify=$(Get-Date -Format yyyyMMddHHmmss)"
Invoke-WebRequest $manifest.platforms.'windows-x86_64'.url -Method Head
```

确认清单版本正确、安装包返回 HTTP `200` 后，才算客户端更新发布完成。客户端更新为普通版本时不要添加 `--required`。

## 本次事故记录

2026-08-15 发布 `0.3.43` 时，只更新了网站服务器的 `/updates/latest.json`，没有同步更新客户端实际读取的 OSS `releases/windows/latest.json`。结果是已安装的 `0.3.42` 客户端检测不到 `0.3.43`。以后必须按上面的双地址核验执行，不能只检查网站地址。


## Client Rebuild Gate

A Windows client rebuild is mandatory before release whenever a change touches any of these paths or behaviors:

- src-tauri/**
- Local Tauri commands, local-assistant command routing, or local background jobs
- Local file selection, image compression, image upload, or local image processing
- Client-side API requests, authentication tokens, direct provider calls, retry logic, or timeouts
- Tauri updater configuration, Rust dependencies, or application version metadata

Required order:

1. Bump the same version in package.json, src-tauri/Cargo.toml, and src-tauri/tauri.conf.json.
2. Run frontend tests, server checks, Cargo tests, and the production web build.
3. Run build-windows-exe.bat to create the signed NSIS installer and updater artifacts.
4. Confirm the new installer file and its .sig file exist under src-tauri/target/release/bundle/nsis.
5. Upload the installer and .sig directly to OSS. Do not upload client installers to the application server.
6. Generate the OSS updater manifest, then update the website manifest only when both point to the same uploaded artifact and version.
7. Verify both manifests and the OSS installer HTTP status before announcing the release.

Do not treat a server deployment or a web-only build as a client release. A Rust/client behavior change is incomplete until the Windows installer has been rebuilt and the OSS updater manifest has been verified.
