# DSH 插件

本仓库收录四个供本机使用的 DeepSeek Harness 插件，位于 `D:\workspace\dsh-plugins`，均适配 DSH `0.4.0-alpha.1`。每个子目录是一个独立插件，互不依赖。

| 插件 | 用途 |
| --- | --- |
| [dsh-global-prompt](./dsh-global-prompt/) | 设置所有会话共用的系统提示词。 |
| [dsh-mcp-manager](./dsh-mcp-manager/) | 管理为会话提供工具的 MCP 服务器。 |
| [dsh-skill-manager](./dsh-skill-manager/) | 安装和删除用户级 skill。 |
| [dsh-web-access](./dsh-web-access/) | 为 DSH Web UI 开放局域网访问入口，可选访问密码。 |

各插件的用法和注意事项见对应目录的 README。

## 安装

在 DSH 的「插件」页面选择「添加插件」，选择本地目录并填写插件路径，例如：

```text
D:\workspace\dsh-plugins\dsh-global-prompt
```

如已安装 `dsh` 命令行工具，也可执行：

```powershell
dsh plugin add D:\workspace\dsh-plugins\dsh-global-prompt
```

DSH 会把插件链接到当前 profile。修改插件文件后，请在插件页面禁用再启用相应插件，或重启 DSH。卸载也在插件页面完成。

## 新增插件

1. 在仓库根目录新建插件目录，目录名与 `package.json` 的包名对应，例如 `dsh-my-plugin` / `@local/dsh-my-plugin`。
2. 每个插件至少包含 `package.json`、`cordis.patch.yml`、`index.js` 和 `README.md`。提供浏览器界面时，再加入 `client.js`、图标和语言文件。
3. 在 `package.json` 的 `engines.dsh` 中注明支持的 DSH 版本，`files` 列出运行和发布所需的文件。
4. 在插件目录内安装依赖：`pnpm install --prod`。`node_modules/` 不提交，`pnpm-lock.yaml` 需要提交。
5. 更新本文件的插件表；各插件的 README 只保留用户需要知道的内容。
