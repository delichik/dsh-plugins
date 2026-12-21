/**
 * Browser half of the Skill manager bundle.
 *
 * Contributes one Settings page. The page is a React view over four
 * authenticated Host routes; the Host owns validation, copying, and guarded
 * removal, and DSH's own skill registry owns discovery and loading.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-skill-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useId, useRef, useState } = React

    const NS = 'skillManager'
    const SETTINGS_ID = 'skill-manager'
    const API_PREFIX = 'api/skill-manager/'

    const zh = {
      title: '技能管理',
      subtitle: '用于安装、查看和删除用户级 Agent Skills。调用方式由 skill 的 frontmatter 决定：可由模型按需加载，也可由用户通过 /名称 手动调用。',
      installTitle: '安装 skill',
      installLabel: 'Skill 来源（本机路径或 GitHub 链接）',
      installPlaceholder: '例如 D:\\skills\\my-skill 或 https://github.com/owner/repo',
      installHint: '请输入本机文件夹或 .md 文件的绝对路径，也可直接粘贴 GitHub 仓库链接。安装过程仅读取来源并复制到用户目录，不会修改原文件。',
      installSupport: '本机来源：包含 SKILL.md 的文件夹（将连同 references、scripts 等资源一并复制），或单个 .md 文件。GitHub 来源：公开仓库，插件将自动查找其中的 skill 并下载；若仓库包含多个 skill，请粘贴指向具体文件夹的 /tree/分支/目录 链接。',
      installButton: '安装',
      installing: '正在获取并安装…',
      installStoragePre: '安装到',
      installStorageUnknown: 'DSH 用户 skill 目录',
      installSuccess: '已安装「{name}」，并已加入可用列表，可在新对话中直接使用。',
      installSuccessDisabled: '已安装「{name}」，但其当前同时禁用了模型调用和 / 命令调用。请先编辑 SKILL.md 中的调用设置，再使用该 skill。',
      listTitle: '可用 skill',
      listCount: '{count} 个',
      refresh: '刷新',
      refreshing: '刷新中…',
      searchLabel: '搜索 skill',
      searchPlaceholder: '搜索名称或描述',
      loading: '正在读取技能目录…',
      loadFailed: '读取技能目录失败。',
      refreshFailed: '刷新技能目录失败，当前列表可能不是最新状态。',
      retry: '重试',
      incomplete: '部分技能来源未完成扫描，当前列表可能不完整。',
      emptyTitle: '暂无可用的 skill',
      emptyHint: '请在上方填写本机 skill 的路径，安装后将在此处显示。',
      noResults: '未找到与「{query}」匹配的 skill。',
      clearSearch: '清除搜索',
      badgeManaged: '用户 skill',
      badgeReadonly: '只读',
      badgeDisabled: '调用已关闭',
      sourceUserDsh: '用户 skill 目录',
      sourceUserAgents: '共享 Agent 目录',
      sourceBundled: 'DSH 内置',
      sourceProject: '项目',
      sourceCustom: '自定义目录',
      sourceRuntime: '运行时',
      sourceOther: '其他来源',
      view: '查看',
      hide: '收起',
      viewSkill: '查看「{name}」的详情',
      hideSkill: '收起「{name}」的详情',
      deleteSkill: '删除「{name}」',
      confirmDeleteSkill: '确认永久删除「{name}」',
      detailInstructions: '指令内容',
      detailWhen: '适用场景',
      detailInvocation: '调用方式',
      detailSource: '来源',
      detailPath: '文件位置',
      detailLoading: '正在读取指令…',
      detailEmpty: '此 skill 没有指令正文。',
      invBoth: '模型可调用，也可通过 / 命令调用',
      invModelOnly: '仅模型可调用',
      invUserOnly: '仅可通过 / 命令调用',
      invNone: '模型和用户均不可调用',
      delete: '删除',
      deleting: '删除中…',
      deleteConfirmDir: '确认删除「{name}」？此操作将永久删除该 skill 的整个文件夹及附带资源，且无法撤销。',
      deleteConfirmFlat: '确认删除「{name}」？此操作将永久删除该 Markdown 文件，且无法撤销。',
      deleteConfirmLabel: '确认删除 {name}',
      cancel: '取消',
      confirmDelete: '确认删除',
      deleteSuccess: '已删除「{name}」，并已从可用列表移除。',
      storageNote: '用户 skill 保存在 {root} 中；内置、项目和其他来源的 skill 在此页面为只读。',
      storageUnknown: '用户 skill 保存在 DSH 的用户目录中；内置、项目和其他来源的 skill 在此页面为只读。',
      err_INVALID_PATH: '请填写 skill 文件夹或 .md 文件的路径。',
      err_PATH_NOT_ABSOLUTE: '请填写完整的绝对路径，例如 D:\\skills\\my-skill。',
      err_SOURCE_NOT_FOUND: '未找到该路径，请检查文件夹或文件是否存在。',
      err_SOURCE_UNREADABLE: '无法读取来源文件或文件夹，请检查访问权限。',
      err_SOURCE_MISSING_SKILL: '该文件夹顶层缺少 SKILL.md，不是可安装的 skill。',
      err_SOURCE_UNSUPPORTED: '仅支持包含 SKILL.md 的文件夹，或单个 Markdown（.md）文件。',
      err_SKILL_FILE_NEEDS_FOLDER: '请填写包含 SKILL.md 的整个文件夹路径，而非 SKILL.md 文件本身。',
      err_UNSUPPORTED_SYMLINK: 'skill 文件夹中包含符号链接（symlink），暂不支持安装。',
      err_SKILL_TOO_LARGE: 'skill 超出大小限制：单个 skill 最多包含 1000 个文件，总计不超过 50 MiB，说明文件不超过 1 MiB。',
      err_MISSING_FRONTMATTER: 'skill 文件必须以 YAML frontmatter 开头，并以 --- 作为起始和结束标记。',
      err_INVALID_FRONTMATTER: 'YAML frontmatter 无效。',
      err_UNCLOSED_FRONTMATTER: 'YAML frontmatter 未以 --- 正确闭合。',
      err_INVALID_YAML: 'YAML frontmatter 语法有误，请检查引号、缩进和冒号。',
      err_FRONTMATTER_NOT_MAPPING: 'frontmatter 必须是由 name、description 等字段组成的映射，不得为列表或单个值。',
      err_MISSING_FIELDS: 'frontmatter 缺少必填的 name 或 description 字段。',
      err_INVALID_NAME: 'skill 名称无效：仅可使用小写字母、数字和单个连字符，例如 my-skill。',
      err_INVALID_INVOCATION: 'disable-model-invocation 和 user-invocable 仅接受布尔值（true/false、yes/no、on/off、1/0）。',
      err_LEGACY_INVOCATION_KEY: 'frontmatter 字段 {legacy} 已不受支持，请改用 {canonical}。',
      err_TARGET_EXISTS: '用户 skill 目录中已存在同名条目，安装未覆盖该条目。请修改来源 skill 的 name 后重新安装；若该条目已在下方列表中标为「用户 skill」，也可先将其删除。',
      err_ALREADY_EXISTS: '已存在同名 skill，安装未覆盖已有内容。请修改来源 skill 的 name，或先处理已有条目后重新安装。',
      err_ALREADY_EXISTS_MANAGED: '用户 skill 目录中已存在同名 skill「{name}」。请先在下方列表中将其删除，再重新安装。',
      err_ALREADY_EXISTS_READONLY: '已存在来自{source}的同名 skill，此处为只读且无法删除。请修改来源 SKILL.md 中的 name 后重新安装。',
      err_INSTALL_FAILED: '安装失败，未写入 skill。请检查磁盘空间和目录权限后重试。',
      err_CATALOG_UNAVAILABLE: '当前无法读取 DSH 的技能目录，请确认 DSH 技能服务已启用。',
      err_INVALID_REQUEST: '请求格式无效。',
      err_INTERNAL: '发生意外错误，请稍后重试。',
      err_IO_ERROR: '文件操作失败，请检查磁盘空间和目录权限后重试。',
      err_DELETE_FAILED: '删除失败。请检查文件是否被占用，以及是否具备相应权限。',
      err_DETAIL_FAILED: '读取 skill 内容失败，文件可能已被移动或修改。',
      err_SKILL_NOT_FOUND: '此 skill 已不存在，请刷新列表。',
      err_SKILL_NOT_MANAGED: '仅可删除保存在用户 skill 目录中的 skill。',
      err_NETWORK_ERROR: '无法连接 DSH，请确认应用仍在运行。',
      err_HTTP_ERROR: '请求失败，请稍后重试。',
      err_UNKNOWN: '操作失败，请稍后重试。',
      err_INVALID_GITHUB_URL: 'GitHub 链接格式不正确。请粘贴仓库链接（例如 https://github.com/owner/repo）或指向具体目录的 /tree/分支/目录 链接。',
      err_UNSUPPORTED_REMOTE_URL: '当前仅支持公开的 GitHub 仓库链接（github.com）。如需安装其他网站的内容，请先下载到本机，再填写本机路径。',
      err_REMOTE_NOT_FOUND: '未找到该 GitHub 仓库。请检查地址；暂不支持私有仓库。',
      err_REMOTE_REF_NOT_FOUND: '未找到链接指定的分支、标签或目录。请检查链接是否有效，并确认仓库为公开仓库。',
      err_REMOTE_RATE_LIMITED: 'GitHub 暂时限制了请求次数，请等待几分钟后重试。',
      err_REMOTE_UNAVAILABLE: '连接 GitHub 失败或超时，请检查网络或代理设置后重试。',
      err_REMOTE_INVALID_RESPONSE: 'GitHub 返回了无法识别的数据，请稍后重试。',
      err_REMOTE_NO_SKILL: '该仓库中未找到 SKILL.md。请确认链接指向包含 skill 的仓库或目录。',
      err_REMOTE_PATH_NOT_FOUND: '链接指向的目录中未直接包含 SKILL.md。请将链接细化到 skill 所在的文件夹。',
      err_REMOTE_AMBIGUOUS_SKILL: '该仓库包含多个 skill：{candidates}。请将链接细化到其中一个文件夹，例如在仓库地址后添加 /tree/分支/skills/名称。',
      err_REMOTE_FILE_FAILED: '无法从 GitHub 下载文件「{path}」，请稍后重试。',
      err_REMOTE_TOO_LARGE: '远程 skill 或仓库超出大小限制：最多 1000 个文件，总计不超过 50 MiB，SKILL.md 不超过 1 MiB。也可粘贴更具体的 /tree/分支/目录 链接。',
      err_REMOTE_UNSAFE_PATH: '远程仓库包含不安全的文件路径，安装已被拒绝。',
      err_REMOTE_UNSUPPORTED_ENTRY: '远程 skill 包含 Git 子模块，当前不支持安装此类内容。',
    }

    const en = {
      title: 'Skill manager',
      subtitle: 'Installs, inspects, and removes user-level Agent Skills. Invocation is determined by the skill frontmatter: the model loads a skill when needed, or the user calls it manually with /name.',
      installTitle: 'Install skill',
      installLabel: 'Skill source (local path or GitHub URL)',
      installPlaceholder: 'For example, D:\\skills\\my-skill or https://github.com/owner/repo',
      installHint: 'Enter the absolute path of a local folder or .md file, or paste a GitHub repository URL. The source is only read and copied to the user folder; the original files are not modified.',
      installSupport: 'Local: a folder containing SKILL.md (resources such as references and scripts are copied with it), or a single .md file. GitHub: for a public repository, the plugin locates the skill automatically and downloads it; for a repository containing multiple skills, paste a /tree/<branch>/<folder> URL that points to the specific folder.',
      installButton: 'Install',
      installing: 'Retrieving and installing…',
      installStoragePre: 'Installs to',
      installStorageUnknown: 'DSH user skill folder',
      installSuccess: 'Installed "{name}". The skill has been added to Available skills and can be used directly in new conversations.',
      installSuccessDisabled: 'Installed "{name}", but both model invocation and / command invocation are currently disabled. Edit the invocation settings in its SKILL.md before using the skill.',
      listTitle: 'Available skills',
      listCount: '{count}',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      searchLabel: 'Search skills',
      searchPlaceholder: 'Search by name or description',
      loading: 'Loading skill catalog…',
      loadFailed: 'Failed to read the skill catalog.',
      refreshFailed: 'Failed to refresh the skill catalog. The list may not be up to date.',
      retry: 'Retry',
      incomplete: 'Some skill sources were not scanned completely. The current list may be incomplete.',
      emptyTitle: 'No skills available',
      emptyHint: 'Enter a local skill path above. Installed skills will appear here.',
      noResults: 'No skills match "{query}".',
      clearSearch: 'Clear search',
      badgeManaged: 'User skill',
      badgeReadonly: 'Read-only',
      badgeDisabled: 'Invocation disabled',
      sourceUserDsh: 'User skill folder',
      sourceUserAgents: 'Shared agent folder',
      sourceBundled: 'Built in to DSH',
      sourceProject: 'Project',
      sourceCustom: 'Custom folder',
      sourceRuntime: 'Runtime',
      sourceOther: 'Other source',
      view: 'View',
      hide: 'Collapse',
      viewSkill: 'View details for {name}',
      hideSkill: 'Hide details for {name}',
      deleteSkill: 'Delete {name}',
      confirmDeleteSkill: 'Confirm permanent deletion of {name}',
      detailInstructions: 'Instructions',
      detailWhen: 'When to use',
      detailInvocation: 'Invocation',
      detailSource: 'Source',
      detailPath: 'File location',
      detailLoading: 'Loading instructions…',
      detailEmpty: 'This skill has no instruction text.',
      invBoth: 'Available to the model and the / command',
      invModelOnly: 'Available to the model only',
      invUserOnly: 'Available through the / command only',
      invNone: 'Unavailable to both the model and the user',
      delete: 'Delete',
      deleting: 'Deleting…',
      deleteConfirmDir: 'Delete "{name}"? This permanently removes the entire folder and its bundled resources from this computer and cannot be undone.',
      deleteConfirmFlat: 'Delete "{name}"? This permanently removes this Markdown file and cannot be undone.',
      deleteConfirmLabel: 'Confirm deletion of {name}',
      cancel: 'Cancel',
      confirmDelete: 'Confirm deletion',
      deleteSuccess: 'Deleted "{name}". The skill has been removed from Available skills.',
      storageNote: 'User skills are stored in {root}. Built-in, project, and other sources are read-only on this page.',
      storageUnknown: 'User skills are stored in the DSH user folder. Built-in, project, and other sources are read-only on this page.',
      err_INVALID_PATH: 'Enter the path of a skill folder or .md file.',
      err_PATH_NOT_ABSOLUTE: 'Enter a full absolute path, for example D:\\skills\\my-skill.',
      err_SOURCE_NOT_FOUND: 'No file or folder exists at this path. Check that it exists.',
      err_SOURCE_UNREADABLE: 'The source file or folder could not be read. Check the access permissions.',
      err_SOURCE_MISSING_SKILL: 'This folder has no SKILL.md at its top level and cannot be installed as a skill.',
      err_SOURCE_UNSUPPORTED: 'Only a folder containing SKILL.md or a single Markdown (.md) file is supported.',
      err_SKILL_FILE_NEEDS_FOLDER: 'Enter the path of the folder that contains SKILL.md, not the SKILL.md file itself.',
      err_UNSUPPORTED_SYMLINK: 'The skill folder contains a symbolic link (symlink). Installing skills that contain symbolic links is not supported.',
      err_SKILL_TOO_LARGE: 'The skill exceeds the size limits: a skill may contain at most 1000 files and total 50 MiB, with an instruction file of at most 1 MiB.',
      err_MISSING_FRONTMATTER: 'The skill file must begin with a YAML frontmatter block delimited by ---.',
      err_INVALID_FRONTMATTER: 'The YAML frontmatter is invalid.',
      err_UNCLOSED_FRONTMATTER: 'The YAML frontmatter is not properly closed with ---.',
      err_INVALID_YAML: 'The YAML frontmatter contains a syntax error. Check the quotation marks, indentation, and colons.',
      err_FRONTMATTER_NOT_MAPPING: 'The frontmatter must be a key-value mapping of fields such as name and description. It cannot be a list or a single value.',
      err_MISSING_FIELDS: 'The frontmatter is missing the required name or description field.',
      err_INVALID_NAME: 'The skill name is invalid. Use only lowercase letters, digits, and single hyphens, for example my-skill.',
      err_INVALID_INVOCATION: 'disable-model-invocation and user-invocable accept only Boolean values (true/false, yes/no, on/off, 1/0).',
      err_LEGACY_INVOCATION_KEY: 'The frontmatter field {legacy} is no longer supported. Use {canonical} instead.',
      err_TARGET_EXISTS: 'An entry with the same name already exists in the user skill folder, so it was not overwritten. Change the name in the source skill before installing again. If the entry appears in the list below as a User skill, you may delete it first.',
      err_ALREADY_EXISTS: 'A skill with the same name already exists, so it was not overwritten. Change the name in the source skill or resolve the existing entry before installing again.',
      err_ALREADY_EXISTS_MANAGED: 'A skill named "{name}" already exists in the user skill folder. Delete it from the list below before installing again.',
      err_ALREADY_EXISTS_READONLY: 'A skill with the same name already exists in {source}, which is read-only here. Change the name in the source SKILL.md before installing again.',
      err_INSTALL_FAILED: 'The installation failed and no skill was written. Check the available disk space and folder permissions, then try again.',
      err_CATALOG_UNAVAILABLE: 'The DSH skill catalog cannot be read at this time. Confirm that the DSH skills service is enabled.',
      err_INVALID_REQUEST: 'The request format is invalid.',
      err_INTERNAL: 'An unexpected error occurred. Please try again later.',
      err_IO_ERROR: 'A file operation failed. Check the available disk space and folder permissions, then try again.',
      err_DELETE_FAILED: 'Deletion failed. Check whether the files are in use and whether the required permissions are granted.',
      err_DETAIL_FAILED: 'Failed to read the skill content. The file may have been moved or modified.',
      err_SKILL_NOT_FOUND: 'This skill no longer exists. Refresh the list.',
      err_SKILL_NOT_MANAGED: 'Only skills stored in the user skill folder can be deleted.',
      err_NETWORK_ERROR: 'Unable to connect to DSH. Confirm that the application is still running.',
      err_HTTP_ERROR: 'The request failed. Please try again later.',
      err_UNKNOWN: 'The operation failed. Please try again later.',
      err_INVALID_GITHUB_URL: 'The GitHub URL is invalid. Paste a repository URL such as https://github.com/owner/repo, or a /tree/<branch>/<folder> URL.',
      err_UNSUPPORTED_REMOTE_URL: 'Only public GitHub repository URLs (github.com) are supported. To install content from other sites, download it to local storage first and enter the local path.',
      err_REMOTE_NOT_FOUND: 'The GitHub repository was not found. Check the URL. Private repositories are not supported.',
      err_REMOTE_REF_NOT_FOUND: 'The branch, tag, or folder specified in the URL was not found. Check that the URL is valid and that the repository is public.',
      err_REMOTE_RATE_LIMITED: 'GitHub has temporarily limited the number of requests. Wait a few minutes and try again.',
      err_REMOTE_UNAVAILABLE: 'Unable to connect to GitHub, or the request timed out. Check the network or proxy settings and try again.',
      err_REMOTE_INVALID_RESPONSE: 'GitHub returned data that could not be recognized. Please try again later.',
      err_REMOTE_NO_SKILL: 'No SKILL.md was found in this repository. Confirm that the URL points to a repository or folder that contains a skill.',
      err_REMOTE_PATH_NOT_FOUND: 'The folder specified in the URL does not directly contain a SKILL.md file. Use a URL that points to the folder containing the skill.',
      err_REMOTE_AMBIGUOUS_SKILL: 'This repository contains multiple skills: {candidates}. Use a URL that points to one of the folders, for example the repository URL followed by /tree/<branch>/skills/<name>.',
      err_REMOTE_FILE_FAILED: 'Failed to download "{path}" from GitHub. Please try again later.',
      err_REMOTE_TOO_LARGE: 'The remote skill or repository exceeds the size limits: at most 1000 files and 50 MiB in total, with SKILL.md at most 1 MiB. You may also paste a more specific /tree/<branch>/<folder> URL.',
      err_REMOTE_UNSAFE_PATH: 'The remote repository contains an unsafe file path. The installation was refused.',
      err_REMOTE_UNSUPPORTED_ENTRY: 'The remote skill contains a Git submodule, which is not supported for installation.',
    }

    const CSS = `
.dsh-sm-root {
  --dsh-sm-card-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  --dsh-sm-card-stroke: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1));
  --dsh-sm-divider: var(--dsw-alias-border-l2);
  --dsh-sm-border-strong: var(--dsw-alias-border-l2);
  --dsh-sm-focus: var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  --dsh-sm-accent: var(--dsw-alias-brand-primary);
  --dsh-sm-danger: var(--dsw-alias-state-error-primary);
  --dsh-sm-danger-text: color-mix(in srgb, var(--dsh-sm-danger) 72%, var(--dsw-alias-label-primary));
  --dsh-sm-danger-solid-bg: color-mix(in srgb, var(--dsh-sm-danger) 78%, var(--dsw-alias-label-primary));
  --dsh-sm-danger-solid-hover: color-mix(in srgb, var(--dsh-sm-danger) 68%, var(--dsw-alias-label-primary));
  --dsh-sm-warn: var(--dsw-alias-state-warn-primary);
  --dsh-sm-success: var(--dsw-alias-state-success-primary);
  --dsh-sm-mono: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, 'PingFang SC', 'Microsoft YaHei');
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 780px;
  min-width: 0;
  padding: 8px 0;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}
.dsh-sm-root *,
.dsh-sm-root *::before,
.dsh-sm-root *::after {
  box-sizing: border-box;
}
.dsh-sm-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-sm-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 18px;
  font-weight: 500;
  line-height: 28px;
}
.dsh-sm-subtitle {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-sm-flash {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 0.5px solid transparent;
  border-radius: 10px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.dsh-sm-flash::before,
.dsh-sm-feedback::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-label-secondary);
}
.dsh-sm-flash[data-tone='success'] {
  border-color: color-mix(in srgb, var(--dsh-sm-success) 24%, transparent);
  background: color-mix(in srgb, var(--dsh-sm-success) 9%, transparent);
}
.dsh-sm-flash[data-tone='success']::before {
  background: var(--dsh-sm-success);
}
.dsh-sm-flash[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--dsh-sm-warn) 28%, transparent);
  background: color-mix(in srgb, var(--dsh-sm-warn) 9%, transparent);
}
.dsh-sm-flash[data-tone='warn']::before {
  background: var(--dsh-sm-warn);
}
.dsh-sm-flash[data-tone='error'] {
  border-color: color-mix(in srgb, var(--dsh-sm-danger) 26%, transparent);
  background: color-mix(in srgb, var(--dsh-sm-danger) 8%, transparent);
}
.dsh-sm-flash[data-tone='error']::before {
  background: var(--dsh-sm-danger);
}
.dsh-sm-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0 16px;
  border: 0.5px solid var(--dsh-sm-card-stroke);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsh-sm-card-fill);
}
.dsh-sm-install {
  padding-top: 16px;
  padding-bottom: 16px;
  gap: 12px;
}
.dsh-sm-section-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-sm-hint {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-sm-install-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.dsh-sm-install-label {
  display: block;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-sm-install-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
  min-width: 0;
}
.dsh-sm-input {
  display: block;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 36px;
  margin: 0;
  padding: 6px 12px;
  border: 0.5px solid var(--dsw-alias-border-l4, var(--dsh-sm-border-strong));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  outline: none;
  transition: border-color 140ms ease;
}
.dsh-sm-input::placeholder {
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
}
.dsh-sm-input:hover:not(:disabled) {
  border-color: var(--dsh-sm-border-strong);
}
.dsh-sm-input:focus {
  border-color: var(--dsh-sm-focus);
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 1px;
}
.dsh-sm-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.dsh-sm-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: none;
  min-height: 34px;
  margin: 0;
  padding: 6px 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease;
}
.dsh-sm-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.dsh-sm-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 2px;
}
.dsh-sm-button svg {
  flex: none;
}
.dsh-sm-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-sm-secondary {
  background: transparent;
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsw-button-outline-color, var(--dsw-alias-border-l3, var(--dsh-sm-border-strong)));
}
.dsh-sm-danger-ghost {
  background: transparent;
  color: var(--dsh-sm-danger-text);
}
.dsh-sm-danger-solid {
  background: var(--dsh-sm-danger-solid-bg);
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-sm-compact {
  min-height: 30px;
  padding: 4px 10px;
}
.dsh-sm-install .dsh-sm-button {
  min-height: 36px;
  padding-right: 18px;
  padding-left: 18px;
}
@media (hover: hover) {
  .dsh-sm-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
  }
  .dsh-sm-secondary:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1));
  }
  .dsh-sm-danger-ghost:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-danger, color-mix(in srgb, var(--dsh-sm-danger) 8%, transparent));
  }
  .dsh-sm-danger-solid:hover:not(:disabled) {
    background: var(--dsh-sm-danger-solid-hover);
  }
}
.dsh-sm-storage,
.dsh-sm-feedback {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-sm-storage svg {
  flex: none;
  margin-top: 2px;
}
.dsh-sm-storage code {
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsh-sm-mono);
  font-size: 11.5px;
  overflow-wrap: anywhere;
  user-select: text;
}
.dsh-sm-feedback {
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
.dsh-sm-feedback[data-tone='success']::before {
  background: var(--dsh-sm-success);
}
.dsh-sm-feedback[data-tone='warn']::before {
  background: var(--dsh-sm-warn);
}
.dsh-sm-feedback[data-tone='error']::before {
  background: var(--dsh-sm-danger);
}
.dsh-sm-library {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.dsh-sm-library-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  min-width: 0;
}
.dsh-sm-library-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-sm-count {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.dsh-sm-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-sm-search {
  position: relative;
  flex: 0 1 220px;
  min-width: 0;
}
.dsh-sm-search-icon {
  position: absolute;
  top: 50%;
  left: 10px;
  display: inline-flex;
  color: var(--dsw-alias-label-secondary);
  pointer-events: none;
  transform: translateY(-50%);
}
.dsh-sm-search .dsh-sm-input {
  height: 32px;
  padding-right: 30px;
  padding-left: 31px;
  font-size: 12.5px;
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-sm-search .dsh-sm-input::-webkit-search-cancel-button {
  display: none;
}
.dsh-sm-clear {
  appearance: none;
  position: absolute;
  top: 50%;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transform: translateY(-50%);
}
.dsh-sm-clear:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2));
}
.dsh-sm-clear:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 1px;
}
.dsh-sm-list-card {
  padding: 0;
  overflow: hidden;
}
.dsh-sm-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-sm-list-notice {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin: 0;
  padding: 11px 16px 11px 14px;
  border-top: 0.5px solid var(--dsh-sm-divider);
  border-bottom: 0.5px solid var(--dsh-sm-divider);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  outline: none;
}
.dsh-sm-list-notice:first-child {
  border-top: 0;
}
.dsh-sm-list-notice:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: -2px;
}
.dsh-sm-list-notice[data-tone='success'] {
  background: color-mix(in srgb, var(--dsh-sm-success) 8%, transparent);
}
.dsh-sm-list-notice[data-tone='warn'] {
  background: color-mix(in srgb, var(--dsh-sm-warn) 9%, transparent);
}
.dsh-sm-list-notice-copy {
  display: flex;
  align-items: flex-start;
  flex: 1 1 260px;
  gap: 8px;
  min-width: 0;
  margin: 0;
}
.dsh-sm-list-notice-copy::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 8px;
  border-radius: 50%;
  background: var(--dsh-sm-success);
}
.dsh-sm-list-notice[data-tone='warn'] .dsh-sm-list-notice-copy::before {
  background: var(--dsh-sm-warn);
}
.dsh-sm-list-notice .dsh-sm-button {
  margin-left: auto;
}
.dsh-sm-row {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dsh-sm-row + .dsh-sm-row {
  border-top: 0.5px solid var(--dsh-sm-divider);
}
.dsh-sm-row-main {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
}
.dsh-sm-row-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  margin-top: 1px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}
.dsh-sm-row-icon[data-managed='true'] {
  background: color-mix(in srgb, var(--dsh-sm-accent) 11%, transparent);
  color: var(--dsw-alias-label-primary);
}
.dsh-sm-row-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-sm-row-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 8px;
  min-width: 0;
}
.dsh-sm-name {
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  overflow-wrap: anywhere;
}
.dsh-sm-badge {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}
.dsh-sm-badge[data-kind='managed'] {
  background: color-mix(in srgb, var(--dsh-sm-accent) 11%, transparent);
  color: var(--dsw-alias-label-primary);
}
.dsh-sm-badge[data-kind='disabled'] {
  background: color-mix(in srgb, var(--dsh-sm-warn) 12%, transparent);
  color: var(--dsw-alias-label-primary);
}
.dsh-sm-description {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.dsh-sm-row-actions {
  display: flex;
  align-items: center;
  flex: none;
  gap: 2px;
  margin-top: 1px;
}
.dsh-sm-row-message {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0 16px 12px 60px;
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.dsh-sm-row-message::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--dsh-sm-danger);
}
.dsh-sm-detail,
.dsh-sm-confirm {
  min-width: 0;
  margin: 0 16px 14px 60px;
  padding: 13px 14px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-sm-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border: 0.5px solid var(--dsh-sm-divider);
}
.dsh-sm-detail:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 1px;
}
.dsh-sm-library-title .dsh-sm-section-title:focus-visible {
  border-radius: 4px;
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 3px;
}
.dsh-sm-confirm {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  border: 0.5px solid color-mix(in srgb, var(--dsh-sm-danger) 28%, transparent);
  background: color-mix(in srgb, var(--dsh-sm-danger) 7%, var(--dsh-sm-card-fill));
}
.dsh-sm-confirm-copy {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1 1 280px;
  min-width: 0;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-sm-confirm-copy svg {
  flex: none;
  margin-top: 2px;
  color: var(--dsh-sm-danger);
}
.dsh-sm-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: none;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
}
.dsh-sm-detail-state {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-sm-detail-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-sm-detail-error span {
  flex: 1 1 220px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-sm-detail-block {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.dsh-sm-detail-label {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
}
.dsh-sm-detail-text {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.dsh-sm-facts {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px 20px;
  margin: 0;
  padding: 11px 0 0;
  border-top: 0.5px solid var(--dsh-sm-divider);
}
.dsh-sm-fact {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-sm-fact[data-wide='true'] {
  grid-column: 1 / -1;
}
.dsh-sm-fact dt {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-sm-fact dd {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.dsh-sm-fact dd code {
  font-family: var(--dsh-sm-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
  user-select: text;
}
.dsh-sm-instructions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding-top: 11px;
  border-top: 0.5px solid var(--dsh-sm-divider);
}
.dsh-sm-pre {
  max-height: 340px;
  margin: 0;
  padding: 11px 13px;
  overflow: auto;
  border: 0.5px solid var(--dsh-sm-divider);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsh-sm-mono);
  font-size: 12.5px;
  line-height: 1.65;
  tab-size: 2;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  outline: none;
}
.dsh-sm-pre:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 1px;
}
.dsh-sm-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 32px 20px 34px;
  text-align: center;
}
.dsh-sm-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin-bottom: 4px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}
.dsh-sm-empty-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
}
.dsh-sm-empty-hint {
  max-width: 360px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-sm-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 32px 20px 34px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
  text-align: center;
}
.dsh-sm-state p {
  margin: 0;
}
.dsh-sm-state:focus-visible {
  border-radius: 10px;
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-sm-focus);
  outline-offset: 2px;
}
.dsh-sm-state-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.dsh-sm-incomplete {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 14px;
  border: 0.5px solid color-mix(in srgb, var(--dsh-sm-warn) 28%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsh-sm-warn) 8%, transparent);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.6;
}
.dsh-sm-incomplete::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsh-sm-warn);
}
.dsh-sm-footnote {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-sm-footnote code {
  font-family: var(--dsh-sm-mono);
  font-size: 11.5px;
  user-select: text;
}
.dsh-sm-spinner {
  display: inline-block;
  flex: none;
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, var(--dsw-alias-label-secondary) 28%, transparent);
  border-top-color: var(--dsh-sm-accent);
  border-radius: 50%;
  animation: dsh-sm-spin 800ms linear infinite;
}
.dsh-sm-button .dsh-sm-spinner {
  width: 13px;
  height: 13px;
  border-color: color-mix(in srgb, currentColor 24%, transparent);
  border-top-color: currentColor;
}
.dsh-sm-rotating {
  animation: dsh-sm-spin 900ms linear infinite;
}
@keyframes dsh-sm-spin {
  to { transform: rotate(360deg); }
}
@media (max-width: 600px) {
  .dsh-sm-card {
    padding-right: 14px;
    padding-left: 14px;
  }
  .dsh-sm-list-card {
    padding: 0;
  }
  .dsh-sm-install-row {
    flex-direction: column;
  }
  .dsh-sm-install .dsh-sm-button {
    width: 100%;
  }
  .dsh-sm-library-head {
    align-items: stretch;
    flex-direction: column;
  }
  .dsh-sm-tools {
    justify-content: flex-start;
  }
  .dsh-sm-search {
    flex: 1 1 auto;
  }
  .dsh-sm-row-main {
    flex-wrap: wrap;
    padding-right: 14px;
    padding-left: 14px;
  }
  .dsh-sm-row-actions {
    width: 100%;
    justify-content: flex-end;
    padding-left: 44px;
  }
  .dsh-sm-row-message {
    margin-right: 14px;
    margin-left: 14px;
  }
  .dsh-sm-detail,
  .dsh-sm-confirm {
    margin-right: 14px;
    margin-left: 14px;
  }
  .dsh-sm-facts {
    grid-template-columns: minmax(0, 1fr);
  }
  .dsh-sm-confirm-actions {
    width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-sm-spinner,
  .dsh-sm-rotating {
    animation: none;
  }
  .dsh-sm-button,
  .dsh-sm-input {
    transition: none;
  }
}
`

    class ApiError extends Error {
      constructor(code, message, status, details) {
        super(message)
        this.name = 'ApiError'
        this.code = code
        this.status = status
        if (details !== undefined) this.details = details
      }
    }

    async function requestJson(route, options = {}) {
      const hasBody = options.body !== undefined
      let response
      try {
        response = await fetch(`${API_PREFIX}${route}`, {
          method: options.method ?? 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: hasBody ? { 'content-type': 'application/json' } : undefined,
          body: hasBody ? JSON.stringify(options.body) : undefined,
        })
      } catch (error) {
        throw new ApiError('NETWORK_ERROR', error instanceof Error ? error.message : String(error), 0)
      }
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || data === null || data.ok !== true) {
        const code = typeof data?.error?.code === 'string' ? data.error.code : 'HTTP_ERROR'
        const message = typeof data?.error?.message === 'string'
          ? data.error.message
          : `The request failed with status ${response.status}.`
        throw new ApiError(code, message, response.status, data?.error?.details)
      }
      return data
    }

    function errorText(t, error) {
      const code = typeof error?.code === 'string' && error.code.length > 0 ? error.code : 'UNKNOWN'
      const details = error?.details !== null && typeof error?.details === 'object' ? error.details : undefined
      if (code === 'ALREADY_EXISTS' && details !== undefined) {
        if (details.managed === true) return t('err_ALREADY_EXISTS_MANAGED', { name: details.name ?? '' })
        return t('err_ALREADY_EXISTS_READONLY', { source: sourceLabel(t, details.source) })
      }
      if (code === 'LEGACY_INVOCATION_KEY' && details !== undefined) {
        return t('err_LEGACY_INVOCATION_KEY', {
          legacy: details.legacy ?? 'legacy key',
          canonical: details.canonical ?? 'the current key',
        })
      }
      if (code === 'REMOTE_AMBIGUOUS_SKILL') {
        const candidates = Array.isArray(details?.candidates) ? details.candidates.join(', ') : ''
        return t('err_REMOTE_AMBIGUOUS_SKILL', { candidates })
      }
      if (code === 'REMOTE_FILE_FAILED') {
        return t('err_REMOTE_FILE_FAILED', { path: typeof details?.path === 'string' ? details.path : '' })
      }
      const key = `err_${code}`
      const translated = t(key)
      if (typeof translated === 'string' && translated.length > 0 && translated !== key) return translated
      if (typeof error?.message === 'string' && error.message.length > 0) return error.message
      return t('err_UNKNOWN')
    }

    function sourceLabel(t, source) {
      switch (source) {
        case 'user-dsh': return t('sourceUserDsh')
        case 'user-agents': return t('sourceUserAgents')
        case 'bundled': return t('sourceBundled')
        case 'project-dsh':
        case 'project-agents': return t('sourceProject')
        case 'custom': return t('sourceCustom')
        case 'runtime': return t('sourceRuntime')
        default: return t('sourceOther')
      }
    }

    function invocationLabel(t, invocation) {
      const model = invocation?.modelInvocable !== false
      const user = invocation?.userInvocable !== false
      if (model && user) return t('invBoth')
      if (model) return t('invModelOnly')
      if (user) return t('invUserOnly')
      return t('invNone')
    }

    function omitKey(object, key) {
      if (!(key in object)) return object
      const next = { ...object }
      delete next[key]
      return next
    }

    function SparkIcon({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M12 3.8c.7 4.2 2.2 5.8 6.5 6.7-4.3.9-5.8 2.5-6.5 6.7-.7-4.2-2.2-5.8-6.5-6.7 4.3-.9 5.8-2.5 6.5-6.7Z',
          stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M18.5 15.6c.3 1.7.9 2.3 2.6 2.7-1.7.4-2.3 1-2.6 2.7-.3-1.7-.9-2.3-2.6-2.7 1.7-.4 2.3-1 2.6-2.7Z',
          stroke: 'currentColor', strokeWidth: 1.45, strokeLinejoin: 'round',
        }))
    }

    function SearchIcon({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: 10.8, cy: 10.8, r: 6.3, stroke: 'currentColor', strokeWidth: 1.8 }),
        h('path', { d: 'm15.5 15.5 4.2 4.2', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }))
    }

    function RefreshIcon({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M19.2 8.2V4.6m0 0h-3.6m3.6 0-2.5 2.6a7.2 7.2 0 1 0 1.7 7.3',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    function FolderIcon({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M3.75 7.8A1.8 1.8 0 0 1 5.55 6h4l2 2.2h6.9a1.8 1.8 0 0 1 1.8 1.8v6.9a1.8 1.8 0 0 1-1.8 1.8H5.55a1.8 1.8 0 0 1-1.8-1.8V7.8Z',
          stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round',
        }))
    }

    function CloseIcon({ size = 12 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'm6.5 6.5 11 11m0-11-11 11', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }))
    }

    function WarningIcon({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M12 4.2 21 19.5H3L12 4.2Z', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round',
        }),
        h('path', { d: 'M12 9.4v4.4', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('circle', { cx: 12, cy: 16.5, r: 1, fill: 'currentColor' }))
    }

    function SkillGlyph({ size = 24 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M6.5 3.9h7.2l3.8 3.8v10.8c0 .9-.7 1.6-1.6 1.6h-9.4c-.9 0-1.6-.7-1.6-1.6V5.5c0-.9.7-1.6 1.6-1.6Z',
          stroke: 'currentColor', strokeWidth: 1.55, strokeLinejoin: 'round',
        }),
        h('path', { d: 'M13.5 3.9v4h4', stroke: 'currentColor', strokeWidth: 1.55, strokeLinejoin: 'round' }),
        h('path', {
          d: 'M11.4 9.4c.36 1.85 1.05 2.54 2.9 2.9-1.85.36-2.54 1.05-2.9 2.9-.36-1.85-1.05-2.54-2.9-2.9 1.85-.36 2.54-1.05 2.9-2.9Z',
          fill: 'currentColor',
        }))
    }

    /** Compact monochrome glyph for the Settings navigation rail. */
    function SkillManagerIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
      },
      h('rect', {
        x: 4.75, y: 3.75, width: 14.5, height: 16.5, rx: 3.25,
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M12 6.9c.5 2.6 1.46 3.56 4.06 4.06-2.6.5-3.56 1.46-4.06 4.06-.5-2.6-1.46-3.56-4.06-4.06C10.54 10.46 11.5 9.5 12 6.9Z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M8.4 17.2h7.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
      }))
    }

    function SkillManagerPage({ t }) {
      const baseId = useId()
      const inputId = `${baseId}-source`
      const hintId = `${baseId}-hint`
      const searchId = `${baseId}-search`
      const mounted = useRef(true)
      const catalogLoaded = useRef(false)
      const catalogSeq = useRef(0)
      const detailSeq = useRef(new Map())
      const deleteRefs = useRef(new Map())
      const detailRefs = useRef(new Map())
      const cancelButtonRef = useRef(null)
      const confirmActionRef = useRef(null)
      const searchInputRef = useRef(null)
      const noticeRef = useRef(null)
      const catalogStateRef = useRef(null)
      const libraryHeadingRef = useRef(null)
      const focusLibraryAfterLoad = useRef(false)
      const pendingDetailFocus = useRef(null)
      const expandedRef = useRef(null)
      // Confirmed filesystem changes are shown at once. If DSH's catalog has
      // not caught up by the time the response arrives, these pending entries
      // keep the list truthful while it is re-read automatically.
      const syncRef = useRef({ timer: null, generation: 0, attempts: 0, installs: new Map(), deletes: new Set() })

      const [catalog, setCatalog] = useState({ status: 'loading', skills: [], root: '', complete: true })
      const [refreshing, setRefreshing] = useState(false)
      const [flash, setFlash] = useState(null)
      const [listNotice, setListNotice] = useState(null)
      const [installPath, setInstallPath] = useState('')
      const [installing, setInstalling] = useState(false)
      const [installFeedback, setInstallFeedback] = useState(null)
      const [query, setQuery] = useState('')
      const [expanded, setExpandedState] = useState(null)
      const [details, setDetails] = useState({})
      const [confirming, setConfirming] = useState(null)
      const [deleting, setDeleting] = useState(null)
      const [rowErrors, setRowErrors] = useState({})

      function setExpanded(next) {
        const value = typeof next === 'function' ? next(expandedRef.current) : next
        expandedRef.current = value
        setExpandedState(value)
      }

      async function loadCatalog(mode) {
        const seq = ++catalogSeq.current
        if (mode === 'refresh') {
          setRefreshing(true)
          setFlash(null)
        }
        try {
          const data = await requestJson('catalog', { method: 'GET' })
          if (!mounted.current || seq !== catalogSeq.current) return null
          const skills = Array.isArray(data.skills) ? data.skills : []
          const sync = syncRef.current
          for (const [name] of sync.installs) {
            if (skills.some(skill => skill.name === name && skill.managed === true)) sync.installs.delete(name)
          }
          for (const name of [...sync.deletes]) {
            if (!skills.some(skill => skill.name === name)) sync.deletes.delete(name)
          }
          const shownSkills = skills.filter(skill => !sync.deletes.has(skill.name) && !sync.installs.has(skill.name))
          for (const installed of sync.installs.values()) shownSkills.push(installed)
          if (sync.installs.size === 0 && sync.deletes.size === 0 && sync.timer !== null) {
            clearTimeout(sync.timer)
            sync.timer = null
            sync.attempts = 0
          }
          catalogLoaded.current = true
          setCatalog({
            status: 'ready',
            skills: shownSkills,
            root: typeof data.root === 'string' ? data.root : '',
            complete: data.complete !== false,
          })
          const currentExpanded = expandedRef.current
          const keepExpanded = currentExpanded !== null && shownSkills.some(skill => skill.name === currentExpanded)
          setExpanded(keepExpanded ? currentExpanded : null)
          // Re-read the open skill as well: an external edit may have changed its
          // instructions or metadata while the catalog still kept the same name.
          if (keepExpanded) void loadDetail(currentExpanded)
          setConfirming(current => (
            current !== null && shownSkills.some(skill => skill.name === current && skill.managed) ? current : null
          ))
          if (focusLibraryAfterLoad.current) {
            focusLibraryAfterLoad.current = false
            setTimeout(() => {
              if (mounted.current && libraryHeadingRef.current !== null) libraryHeadingRef.current.focus()
            }, 0)
          }
          return data
        } catch (error) {
          if (!mounted.current || seq !== catalogSeq.current) return null
          if (focusLibraryAfterLoad.current) {
            focusLibraryAfterLoad.current = false
            setTimeout(() => {
              if (!mounted.current) return
              const target = catalogLoaded.current ? libraryHeadingRef.current : catalogStateRef.current
              if (target !== null) target.focus()
            }, 0)
          }
          if (catalogLoaded.current) {
            if (mode === 'refresh') setFlash({ tone: 'error', message: t('refreshFailed') })
            return null
          }
          setCatalog({
            status: 'error',
            skills: [],
            root: '',
            complete: true,
            error: { code: error?.code ?? 'UNKNOWN', message: error?.message ?? String(error) },
          })
          return null
        } finally {
          if (mounted.current && mode === 'refresh') setRefreshing(false)
        }
      }

      useEffect(() => {
        mounted.current = true
        void loadCatalog('initial')
        return () => {
          mounted.current = false
          catalogSeq.current += 1
          stopCatalogAutoSync()
          for (const [name, seq] of detailSeq.current) detailSeq.current.set(name, seq + 1)
        }
      }, [])

      useEffect(() => {
        // Opening the confirmation focuses Cancel, never the irreversible action.
        if (confirming !== null && cancelButtonRef.current !== null) {
          cancelButtonRef.current.focus()
        }
      }, [confirming])

      useEffect(() => {
        const name = pendingDetailFocus.current
        if (name === null) return
        const state = details[name]
        if (state === undefined || state.status === 'loading') return
        pendingDetailFocus.current = null
        const region = detailRefs.current.get(name)
        if (mounted.current && region) region.focus()
      }, [details])

      function refreshCatalog(options = {}) {
        if (options.focusList === true) focusLibraryAfterLoad.current = true
        setListNotice(null)
        void loadCatalog('refresh')
      }

      function stopCatalogAutoSync() {
        const sync = syncRef.current
        sync.generation += 1
        sync.attempts = 0
        if (sync.timer !== null) {
          clearTimeout(sync.timer)
          sync.timer = null
        }
      }

      function ensureCatalogAutoSync() {
        const sync = syncRef.current
        if (sync.timer !== null || !mounted.current) return
        const generation = sync.generation
        const tick = async () => {
          sync.timer = null
          if (!mounted.current || sync.generation !== generation) return
          const data = await loadCatalog('silent')
          if (!mounted.current || sync.generation !== generation) return
          if (data !== null && sync.installs.size === 0 && sync.deletes.size === 0) {
            sync.attempts = 0
            return
          }
          sync.attempts += 1
          const delay = Math.min(500 * 2 ** Math.min(sync.attempts - 1, 4), 5000)
          sync.timer = setTimeout(() => { void tick() }, delay)
        }
        sync.timer = setTimeout(() => { void tick() }, 300)
      }

      function clearSearch() {
        setQuery('')
        setTimeout(() => {
          if (mounted.current && searchInputRef.current !== null) searchInputRef.current.focus()
        }, 0)
      }

      async function installSkill(event) {
        event.preventDefault()
        if (installing) return
        setInstalling(true)
        setInstallFeedback(null)
        setListNotice(null)
        setFlash(null)
        let feedback = null
        try {
          const result = await requestJson('install', { method: 'POST', body: { path: installPath } })
          if (!mounted.current) return
          const name = result.skill.name
          setInstallPath('')
          const sync = syncRef.current
          sync.installs.set(name, result.skill)
          setCatalog(current => (
            current.status === 'ready'
              ? { ...current, skills: [...current.skills.filter(skill => skill.name !== name), result.skill] }
              : current
          ))
          const invocation = result.skill?.invocation
          const unavailable = invocation !== null
            && typeof invocation === 'object'
            && invocation.modelInvocable === false
            && invocation.userInvocable === false
          feedback = {
            tone: 'success',
            message: t(unavailable ? 'installSuccessDisabled' : 'installSuccess', { name }),
          }
          // The new row is already visible. Re-read the catalog now; if the
          // registry has not caught up yet, keep the row and reconcile quietly.
          const refreshed = await loadCatalog('silent')
          if (!mounted.current) return
          if (refreshed === null
            || !Array.isArray(refreshed.skills)
            || !refreshed.skills.some(skill => skill.name === name && skill.managed === true)) {
            ensureCatalogAutoSync()
          }
        } catch (error) {
          if (!mounted.current) return
          feedback = { tone: 'error', error }
        } finally {
          if (mounted.current) {
            setInstalling(false)
            if (feedback !== null) setInstallFeedback(feedback)
          }
        }
      }

      async function loadDetail(name) {
        const seq = (detailSeq.current.get(name) ?? 0) + 1
        detailSeq.current.set(name, seq)
        setDetails(current => ({ ...current, [name]: { status: 'loading' } }))
        try {
          const data = await requestJson('detail', { method: 'POST', body: { name } })
          if (!mounted.current || detailSeq.current.get(name) !== seq) return
          setDetails(current => ({ ...current, [name]: { status: 'ready', skill: data.skill } }))
        } catch (error) {
          if (!mounted.current || detailSeq.current.get(name) !== seq) return
          setDetails(current => ({ ...current, [name]: { status: 'error', error } }))
        }
      }

      function toggleDetail(name) {
        setRowErrors(current => omitKey(current, name))
        if (expandedRef.current === name) {
          setExpanded(null)
          return
        }
        setConfirming(null)
        setExpanded(name)
        void loadDetail(name)
      }

      function askDelete(name) {
        if (deleting !== null) return
        setRowErrors(current => omitKey(current, name))
        setExpanded(current => (current === name ? null : current))
        setConfirming(name)
      }

      function cancelDelete(name) {
        if (deleting === name) return
        setConfirming(null)
        setTimeout(() => {
          const button = deleteRefs.current.get(name)
          if (mounted.current && button) button.focus()
        }, 0)
      }

      async function removeSkill(name) {
        if (deleting !== null) return
        setDeleting(name)
        setRowErrors(current => omitKey(current, name))
        let failed = false
        try {
          const result = await requestJson('delete', { method: 'POST', body: { name } })
          if (!mounted.current) return
          const removedIndex = visibleSkills.findIndex(skill => skill.name === name)
          syncRef.current.deletes.add(name)
          setCatalog(current => (
            current.status === 'ready'
              ? { ...current, skills: current.skills.filter(skill => skill.name !== name) }
              : current
          ))
          setDetails(current => omitKey(current, name))
          setConfirming(null)
          setFlash(null)
          setListNotice({
            tone: 'success',
            message: t('deleteSuccess', { name }),
            index: Math.max(0, removedIndex),
          })
          // The notice replaces the removed row in place; move focus there so
          // keyboard users hear the outcome and stay at the same list position.
          setTimeout(() => {
            if (mounted.current && noticeRef.current !== null) noticeRef.current.focus()
          }, 0)
          const refreshed = await loadCatalog('silent')
          if (!mounted.current) return
          if (refreshed === null
            || !Array.isArray(refreshed.skills)
            || refreshed.skills.some(skill => skill.name === name)) {
            ensureCatalogAutoSync()
          }
        } catch (error) {
          if (!mounted.current) return
          failed = true
          setRowErrors(current => ({ ...current, [name]: error }))
          if (error?.code === 'SKILL_NOT_FOUND') {
            focusLibraryAfterLoad.current = true
            void loadCatalog('silent')
          }
        } finally {
          if (mounted.current) {
            setDeleting(null)
            if (failed) {
              setTimeout(() => {
                if (mounted.current && confirmActionRef.current !== null) confirmActionRef.current.focus()
              }, 0)
            }
          }
        }
      }

      const normalizedQuery = query.trim().toLowerCase()
      const sortedSkills = catalog.status === 'ready'
        ? [...catalog.skills].sort((left, right) => (
          Number(Boolean(right.managed)) - Number(Boolean(left.managed))
          || left.name.localeCompare(right.name)
        ))
        : []
      const visibleSkills = normalizedQuery.length === 0
        ? sortedSkills
        : sortedSkills.filter((skill) => {
          const haystack = `${skill.name}\n${skill.description}\n${skill.whenToUse ?? ''}`.toLowerCase()
          return haystack.includes(normalizedQuery)
        })
      const rootText = catalog.status === 'ready' && catalog.root.length > 0 ? catalog.root : ''

      const header = h('header', { className: 'dsh-sm-header' },
        h('h2', { className: 'dsh-sm-title' }, t('title')),
        h('p', { className: 'dsh-sm-subtitle' }, t('subtitle')),
      )

      const installErrorId = installFeedback?.tone === 'error' ? `${baseId}-install-error` : undefined
      const installCard = h('section', { className: 'dsh-sm-card dsh-sm-install', 'aria-labelledby': `${baseId}-install-title` },
        h('h3', { id: `${baseId}-install-title`, className: 'dsh-sm-section-title' }, t('installTitle')),
        h('p', { className: 'dsh-sm-hint' }, t('installHint')),
        h('form', { className: 'dsh-sm-install-form', noValidate: true, onSubmit: installSkill, 'aria-busy': installing },
          h('label', { htmlFor: inputId, className: 'dsh-sm-install-label' }, t('installLabel')),
          h('div', { className: 'dsh-sm-install-row' },
            h('input', {
              id: inputId,
              className: 'dsh-sm-input',
              type: 'text',
              value: installPath,
              placeholder: t('installPlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              'aria-invalid': installErrorId === undefined ? undefined : true,
              'aria-describedby': installErrorId === undefined ? hintId : `${hintId} ${installErrorId}`,
              disabled: installing,
              onChange: (event) => {
                setInstallPath(event.target.value)
                if (installFeedback !== null && installFeedback.tone === 'error') setInstallFeedback(null)
              },
            }),
            h('button', {
              type: 'submit',
              className: 'dsh-sm-button dsh-sm-primary',
              disabled: installing,
            }, installing ? h('span', { className: 'dsh-sm-spinner', 'aria-hidden': true }) : null,
            installing ? t('installing') : t('installButton')),
          ),
        ),
        h('p', { id: hintId, className: 'dsh-sm-hint' }, t('installSupport')),
        installFeedback === null ? null : h('p', {
          id: installErrorId,
          className: 'dsh-sm-feedback',
          'data-tone': installFeedback.tone,
          role: installFeedback.tone === 'error' ? 'alert' : 'status',
          'aria-live': installFeedback.tone === 'error' ? 'assertive' : 'polite',
        }, installFeedback.error !== undefined ? errorText(t, installFeedback.error) : installFeedback.message),
        h('p', { className: 'dsh-sm-storage' },
          h(FolderIcon),
          h('span', null, t('installStoragePre'), ' ',
            h('code', null, rootText.length > 0 ? rootText : t('installStorageUnknown'))),
        ),
      )

      const noticeElement = listNotice === null ? null : h('li', {
        key: 'list-notice',
        ref: (element) => { noticeRef.current = element },
        className: 'dsh-sm-list-notice',
        'data-tone': listNotice.tone,
        role: 'status',
        'aria-live': 'polite',
        'aria-atomic': true,
        tabIndex: -1,
      },
      h('p', { className: 'dsh-sm-list-notice-copy' }, listNotice.message))

      const noticeList = noticeElement === null
        ? null
        : h('ul', { key: 'notice-list', className: 'dsh-sm-list' }, noticeElement)

      let libraryBody
      if (catalog.status === 'loading') {
        libraryBody = h('div', {
          className: 'dsh-sm-state',
          role: 'status',
          ref: (element) => { catalogStateRef.current = element },
          tabIndex: -1,
        },
          h('span', { className: 'dsh-sm-spinner', 'aria-hidden': true }),
          h('p', null, t('loading')),
        )
      } else if (catalog.status === 'error') {
        libraryBody = h('div', {
          className: 'dsh-sm-state',
          role: 'alert',
          ref: (element) => { catalogStateRef.current = element },
          tabIndex: -1,
        },
          h('p', null, `${t('loadFailed')} ${errorText(t, catalog.error)}`),
          h('button', {
            type: 'button',
            className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
            onClick: () => {
              focusLibraryAfterLoad.current = true
              setCatalog({ status: 'loading', skills: [], root: '', complete: true })
              setTimeout(() => {
                if (mounted.current && catalogStateRef.current !== null) catalogStateRef.current.focus()
              }, 0)
              void loadCatalog('initial')
            },
          }, t('retry')),
        )
      } else if (sortedSkills.length === 0) {
        libraryBody = [
          noticeList,
          h('div', { key: 'empty', className: 'dsh-sm-empty' },
            h('span', { className: 'dsh-sm-empty-icon', 'aria-hidden': true }, h(SparkIcon, { size: 22 })),
            h('p', { className: 'dsh-sm-empty-title' }, t('emptyTitle')),
            h('p', { className: 'dsh-sm-empty-hint' }, t('emptyHint')),
          ),
        ]
      } else if (visibleSkills.length === 0) {
        libraryBody = [
          noticeList,
          h('div', { key: 'no-results', className: 'dsh-sm-empty', role: 'status' },
            h('span', { className: 'dsh-sm-empty-icon', 'aria-hidden': true }, h(SearchIcon, { size: 20 })),
            h('p', { className: 'dsh-sm-empty-title' }, t('noResults', { query: query.trim() })),
            h('button', {
              type: 'button',
              className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
              onClick: clearSearch,
            }, t('clearSearch')),
          ),
        ]
      } else {
        const rowElements = visibleSkills.map((skill) => {
          const isOpen = expanded === skill.name
          const isConfirming = confirming === skill.name
          const isDeleting = deleting === skill.name
          const detail = details[skill.name]
          const rowError = rowErrors[skill.name]
          const nameId = `${baseId}-name-${skill.name}`
          const detailId = `${baseId}-detail-${skill.name}`
          const source = sourceLabel(t, skill.source)
          const badgeText = skill.managed ? t('badgeManaged') : `${t('badgeReadonly')} · ${source}`
          const disabled = skill.invocation?.modelInvocable === false && skill.invocation?.userInvocable === false
          const confirmText = t(skill.format === 'flat' ? 'deleteConfirmFlat' : 'deleteConfirmDir', { name: skill.name })
          return h('li', { key: skill.name, className: 'dsh-sm-row' },
            h('div', { className: 'dsh-sm-row-main' },
              h('span', { className: 'dsh-sm-row-icon', 'data-managed': skill.managed === true, 'aria-hidden': true },
                h(SkillGlyph, { size: 21 })),
              h('div', { className: 'dsh-sm-row-copy' },
                h('div', { className: 'dsh-sm-row-heading' },
                  h('h4', { id: nameId, className: 'dsh-sm-name' }, skill.name),
                  h('span', { className: 'dsh-sm-badge', 'data-kind': skill.managed ? 'managed' : 'readonly' }, badgeText),
                  disabled ? h('span', { className: 'dsh-sm-badge', 'data-kind': 'disabled' }, t('badgeDisabled')) : null,
                ),
                h('p', { className: 'dsh-sm-description' }, skill.description),
              ),
              h('div', { className: 'dsh-sm-row-actions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
                  'aria-label': isOpen
                    ? t('hideSkill', { name: skill.name })
                    : t('viewSkill', { name: skill.name }),
                  'aria-expanded': isOpen,
                  'aria-controls': isOpen ? detailId : undefined,
                  onClick: () => toggleDetail(skill.name),
                }, isOpen ? t('hide') : t('view')),
                skill.managed ? h('button', {
                  type: 'button',
                  className: 'dsh-sm-button dsh-sm-danger-ghost dsh-sm-compact',
                  'aria-label': t('deleteSkill', { name: skill.name }),
                  ref: (element) => {
                    if (element) deleteRefs.current.set(skill.name, element)
                    else deleteRefs.current.delete(skill.name)
                  },
                  disabled: deleting !== null,
                  'aria-expanded': isConfirming,
                  'aria-controls': isConfirming ? `${baseId}-confirm-${skill.name}` : undefined,
                  onClick: () => askDelete(skill.name),
                }, t('delete')) : null,
              ),
            ),
            rowError === undefined ? null : h('p', { className: 'dsh-sm-row-message', role: 'alert' },
              errorText(t, rowError)),
            isConfirming ? h('div', {
              id: `${baseId}-confirm-${skill.name}`,
              className: 'dsh-sm-confirm',
              role: 'group',
              'aria-label': t('deleteConfirmLabel', { name: skill.name }),
              onKeyDown: (event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  cancelDelete(skill.name)
                }
              },
            },
            h('p', { className: 'dsh-sm-confirm-copy' },
              h(WarningIcon),
              h('span', null, confirmText),
            ),
            h('div', { className: 'dsh-sm-confirm-actions' },
              h('button', {
                type: 'button',
                ref: (element) => { cancelButtonRef.current = element },
                className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
                disabled: isDeleting,
                onClick: () => cancelDelete(skill.name),
              }, t('cancel')),
              h('button', {
                type: 'button',
                ref: (element) => { confirmActionRef.current = element },
                className: 'dsh-sm-button dsh-sm-danger-solid dsh-sm-compact',
                'aria-label': t('confirmDeleteSkill', { name: skill.name }),
                disabled: isDeleting,
                'aria-busy': isDeleting,
                onClick: () => void removeSkill(skill.name),
              }, isDeleting ? h('span', { className: 'dsh-sm-spinner', 'aria-hidden': true }) : null,
              isDeleting ? t('deleting') : t('confirmDelete')),
            )) : null,
            isOpen ? h('section', {
              id: detailId,
              ref: (element) => {
                if (element) detailRefs.current.set(skill.name, element)
                else detailRefs.current.delete(skill.name)
              },
              className: 'dsh-sm-detail',
              'aria-labelledby': nameId,
              tabIndex: -1,
            },
            detail === undefined || detail.status === 'loading'
              ? h('p', { className: 'dsh-sm-detail-state', role: 'status' },
                h('span', { className: 'dsh-sm-spinner', 'aria-hidden': true }),
                t('detailLoading'))
              : detail.status === 'error'
                ? h('div', { className: 'dsh-sm-detail-error', role: 'alert' },
                  h('span', null, errorText(t, detail.error)),
                  h('button', {
                    type: 'button',
                    className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
                    onClick: () => {
                      if (detail.error?.code === 'SKILL_NOT_FOUND') {
                        refreshCatalog({ focusList: true })
                      } else {
                        pendingDetailFocus.current = skill.name
                        void loadDetail(skill.name)
                      }
                    },
                  }, t(detail.error?.code === 'SKILL_NOT_FOUND' ? 'refresh' : 'retry')))
                : (() => {
                  const loaded = detail.skill
                  const hasWhen = typeof loaded.whenToUse === 'string' && loaded.whenToUse.length > 0
                  const hasContent = typeof loaded.content === 'string' && loaded.content.length > 0
                  return [
                    hasWhen ? h('div', { key: 'when', className: 'dsh-sm-detail-block' },
                      h('div', { className: 'dsh-sm-detail-label' }, t('detailWhen')),
                      h('p', { className: 'dsh-sm-detail-text' }, loaded.whenToUse)) : null,
                    h('dl', { key: 'facts', className: 'dsh-sm-facts' },
                      h('div', { className: 'dsh-sm-fact' },
                        h('dt', null, t('detailInvocation')),
                        h('dd', null, invocationLabel(t, loaded.invocation))),
                      h('div', { className: 'dsh-sm-fact' },
                        h('dt', null, t('detailSource')),
                        h('dd', null, source)),
                      typeof loaded.path === 'string' && loaded.path.length > 0 ? h('div', { key: 'path', className: 'dsh-sm-fact', 'data-wide': true },
                        h('dt', null, t('detailPath')),
                        h('dd', null, h('code', null, loaded.path))) : null,
                    ),
                    h('div', { key: 'instructions', className: 'dsh-sm-instructions' },
                      h('div', { className: 'dsh-sm-detail-label' }, t('detailInstructions')),
                      hasContent
                        ? h('pre', { className: 'dsh-sm-pre', tabIndex: 0 }, loaded.content)
                        : h('p', { className: 'dsh-sm-detail-state' }, t('detailEmpty')),
                    ),
                  ]
                })()) : null,
          )
        })
        if (noticeElement !== null) {
          const position = Math.max(0, Math.min(listNotice.index, rowElements.length))
          rowElements.splice(position, 0, noticeElement)
        }
        libraryBody = h('ul', { className: 'dsh-sm-list' }, rowElements)
      }

      const library = h('section', { className: 'dsh-sm-library', 'aria-labelledby': `${baseId}-library-title` },
        h('div', { className: 'dsh-sm-library-head' },
          h('div', { className: 'dsh-sm-library-title' },
            h('h3', {
              id: `${baseId}-library-title`,
              ref: (element) => { libraryHeadingRef.current = element },
              className: 'dsh-sm-section-title',
              tabIndex: -1,
            }, t('listTitle')),
            catalog.status === 'ready'
              ? h('span', { className: 'dsh-sm-count', 'aria-label': t('listCount', { count: visibleSkills.length }) },
                t('listCount', { count: visibleSkills.length }))
              : null,
          ),
          h('div', { className: 'dsh-sm-tools' },
            catalog.status === 'ready' && sortedSkills.length > 0 ? h('div', { className: 'dsh-sm-search', role: 'search' },
              h('label', { htmlFor: searchId, className: 'dsh-sm-hint', style: { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 } }, t('searchLabel')),
              h('span', { className: 'dsh-sm-search-icon', 'aria-hidden': true }, h(SearchIcon)),
              h('input', {
                id: searchId,
                ref: searchInputRef,
                className: 'dsh-sm-input',
                type: 'search',
                value: query,
                placeholder: t('searchPlaceholder'),
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setQuery(event.target.value),
              }),
              query.length > 0 ? h('button', {
                type: 'button',
                className: 'dsh-sm-clear',
                'aria-label': t('clearSearch'),
                onClick: clearSearch,
              }, h(CloseIcon)) : null,
            ) : null,
            h('button', {
              type: 'button',
              className: 'dsh-sm-button dsh-sm-secondary dsh-sm-compact',
              disabled: refreshing || catalog.status === 'loading',
              'aria-busy': refreshing,
              onClick: () => refreshCatalog(),
            },
            h('span', { className: refreshing ? 'dsh-sm-rotating' : undefined, 'aria-hidden': true }, h(RefreshIcon)),
            refreshing ? t('refreshing') : t('refresh')),
          ),
        ),
        flash === null ? null : h('p', {
          className: 'dsh-sm-flash',
          'data-tone': flash.tone,
          role: flash.tone === 'error' ? 'alert' : 'status',
          'aria-live': flash.tone === 'error' ? 'assertive' : 'polite',
        }, flash.message),
        catalog.status === 'ready' && catalog.complete === false
          ? h('p', { className: 'dsh-sm-incomplete', role: 'status' }, t('incomplete'))
          : null,
        h('div', { className: 'dsh-sm-card dsh-sm-list-card' }, libraryBody),
      )

      return h('div', { className: 'dsh-sm-root' },
        h('style', null, CSS),
        header,
        installCard,
        library,
        h('p', { className: 'dsh-sm-footnote' }, rootText.length > 0
          ? t('storageNote', { root: rootText })
          : t('storageUnknown')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-skill-manager: dictionaries')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_ID,
          order: 32,
          label: () => t('title'),
          locale: NS,
        }, ({ t: translate }) => h(SkillManagerPage, { t: translate })))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SETTINGS_ID,
        }, SkillManagerIcon))
      },
    }
  },
})
