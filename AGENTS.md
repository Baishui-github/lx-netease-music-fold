# AGENTS.md

## 目标设备与运行环境
- **主力设备**：OPPO Find N5 折叠屏（ColorOS 17，未 Root，CPU 架构 `arm64-v8a`）。
- **核心使用场景**：频繁在展开态（内屏近方形大屏）与折叠态（外屏竖屏）之间切换；长期依赖网易云音乐 Cookie 登录与自动续期。
- **构建与发布方式**：通过 GitHub Actions（`.github/workflows/release.yml`）云编译产出 APK 后直接下载安装到手机。

## 最小 Diff 维护原则（严格遵守）
- 本仓库 fork 自 `souvenp/lx-netease-music-mobile`，需持续向 `main` 合并上游更新。
- **严禁重构、重排或批量格式化与当前任务无关的上游文件**。
- 优先采用局部、低侵入、自包含的最小修改；新增配置尽量通过参数/属性控制而非大规模改写上游结构。
- 任何需要长期保留的 fork 专属改动都应注释清晰、边界明确，便于后续解决 merge 冲突。

## 安全与构建约束
- **固定签名**：`.github/workflows/release.yml` 优先从 GitHub Repository Secrets（`KEYSTORE_BASE64`、`KEYSTORE_PASSWORD`、`KEY_ALIAS`、`KEY_PASSWORD`）读取固定签名，以保证覆盖安装不丢歌单与 Cookie；未配置时仅回退临时签名。
- **严禁提交密钥**：绝对不要将 `.jks`、`.keystore`、`keystore.properties` 或任何明文密钥/密码提交到 Git 仓库。
- **保护用户凭据**：严禁在日志、Toast 或设置页 UI 中输出明文网易云 Cookie（如 `MUSIC_U`）；状态展示仅保留脱敏摘要、时间戳与简短错误原因。
- **包名与构建参数**：`android/app/build.gradle` 支持通过 `-PAPP_ID` 切换包名（默认 `com.tencent.qqmusic`，可选 `com.lxnetease.music.mobile` 对照测试 ColorOS 折叠屏规则），默认单架构构建 `arm64-v8a` 提速云编译。
