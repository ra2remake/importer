# 本地导入器

本库是 Node.js 文件适配器。工作区中先执行 `npm ci` 与 `npm run build`。需要 `@ra2remake/engine`、`@ra2remake/view`、`@ra2remake/game` 及 `@ra2remake/mechanics`。无需 XCC、游戏程序、旧工程或单独的 ts-redalert2 工作区。

- `resources.mjs` 为跨平台资源导入器提供文件、校验和本地安装能力。`filenames.txt` 仅列出本机已识别的文件名，供 MIX 条目反查，不含资源正文。`modes.json` 是界面显示元数据。
- `reader.mjs` 接入第三方归档读取模块。`third_party/ts-redalert2` 保留本地提供的原始 TypeScript 及 GPLv3 许可证。该部分构建为 CommonJS，入口脚本为 ESM。迁移或发布需保留声明并核查 GPL 义务。
- `maps.mjs` 处理文件摘要、对局校验和存储。`batch.mjs` 与 `worker.mjs` 用于本地大批量转换。`http.mjs` 和 `upload-worker.mjs` 接收本机网页分装请求，上传的内容只按数据读取。
- 纯解析和文件选择在 `@ra2remake/view/apps/import`。非网页宿主可复用 `importResources`、`appearances`、`importMap`、`transfer`，注入文件读取、MIX 读取、摘要计算及持久化。

```sh
npm run import:resources -- ../game
npm run import:maps -- stock ../game
npm run import:maps -- community ../game
npm run audit:imports
```

以上命令从父工作区执行。stock 读取已提取的官方归档以及安装目录下的标准图，添加到用户个人目录。community 重建社区 MOD 的本地索引。`--refresh` 用于重建已有压缩地图。批量处理默认验证首帧，`--quick` 只做编译前准备。`RTS_ASSETS`、`RTS_MODS`、`RTS_USER_DATA` 指定媒体库、逻辑库和个人数据根。原始游戏目录可设 `RTS_GAME`。只使用自己有权读取的本机文件。
