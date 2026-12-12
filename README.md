# PaperDesk · 空白书库

在本机阅读 Markdown、做笔记、建立研究方向并维护工作稿。初始书架、术语表、研究方向和个人记录均为空。阅读和手动研究无需模型账号或密钥。

## 第一次启动

安装 Git 和 Node.js 24（也支持 22.13 以上的 22.x 版本）。把下方的 `<仓库地址>` 换成仓库的克隆地址，使用新的目录。

```sh
git clone --single-branch --branch product --no-tags <仓库地址> PaperDesk-product
cd PaperDesk-product
npm ci
npm start
```

第一次安装会下载依赖并创建空的 `content/`。启动时会校验内容、编译页面并打开 [本机书架](http://127.0.0.1:4183/library)。终端保持打开，按 Ctrl+C 关闭前端和本机服务。若浏览器未自动打开，可手动访问上面的链接。请确保端口 4183 和 4186 可用。

## 先做什么

- **从问题开始**　进入「探索」，点「手动新建方向」，写下问题后点「只保存问题」。可以直接记一笔阶段收获，之后再关联文献。
- **从文章开始**　在项目目录新建 `incoming`，放入自己整理的 UTF-8 Markdown 文本。停止服务，把下面的文件名、唯一 ID、标题和原文链接替换成自己的信息，再运行导入命令。

```sh
npm run add:reading -- --file "incoming/paper.md" --id paper --title "我的文章" --source "https://example.org/paper" --apply
npm start
```

去掉 `--apply` 可以先校验，书架不会改变。导入后刷新书架，选中文章并开始阅读。详见[添加文本和标注来源](docs/content/ADDING-READINGS.md)。

## 保存、更新与迁移

每份新克隆的项目在首次运行时会获得独立的本地书库标识。请始终使用相同的浏览器配置和地址。关闭上一份书库的页面和服务后，再启动另一份。不要在含有旧内容的工作目录内切换分支。

| 数据 | 默认位置 | 备份方式 |
| --- | --- | --- |
| 正文、出处和书架 | `content/` | 停止服务后复制整个目录，保留自己在 `incoming/` 的原稿 |
| 笔记、阅读标记、研究方向 | 当前浏览器的本地数据库 | 在「备份」页导出个人记录，换浏览器或清理站点数据前先导出 |
| 研究方向及版本历史 | 本机服务可用时还会写入 `research-workspace/` | 确认页面显示保存成功后，保留完整目录 |
| 本地书库标识 | `private/workspace-id` | 留在原项目中，删除会使浏览器改用新的记录库 |
| 可选 AI 会话、原文材料、模型设置 | `private/`、`server/config.local.json` 等 | 与个人记录分开管理，妥善保管授权信息，勿共享 |

这些本地文件、生成的书架索引和构建目录均已由 Git 默认忽略。**Git 拉取和推送不会备份个人书库。** 请勿强制添加这些文件，也不要分享构建出的 `dist/`。迁移到新的空白副本时，先关闭服务，将旧的 `content/` 和 `research-workspace/` 复制到新目录，再启动并在「备份」页预览和恢复个人记录。已有内容时先独立备份，避免直接覆盖。

在已有的 `product` 目录更新程序时，先备份并停服，然后运行以下命令。重复安装会保留已有的书架。

```sh
git pull --ff-only
npm ci
npm start
```

## 可选功能与开发

- 可在 AI 设置里连接自己的服务。使用讨论和联网检索前，请确认要发给所选提供方的问题、文稿和研究材料。凭据由本机后端保存。
- `npm run validate:content` 校验书库并重建导航索引。`npm run dev` 启动开发模式，`npm run build` 执行校验、类型检查和生产构建。
- `npm test` 使用合成记录测试。空库端到端测试使用隔离端口 4184。在 PowerShell 中执行 `$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.cache/playwright"`、`npx playwright install chromium`，再运行 `npm run test:e2e`。
- `product` 有独立的提交历史。单分支克隆仅限制本次下载范围，其他分支的可见性由仓库权限决定。
