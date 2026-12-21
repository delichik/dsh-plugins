/**
 * Browser half of the local MCP server manager.
 *
 * Registers one Settings page. The page polls the Host's secret-free snapshot
 * and sends edits, switches, probes, restarts, and removals as JSON actions.
 * It imports only React from the page's module table and owns all of its CSS.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-mcp-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useId, useRef, useState } = React

    const NS = 'mcpServers'
    const STATE_PATH = 'api/mcp-manager/state'
    const ACTION_PATH = 'api/mcp-manager/action'
    const POLL_MS = 2000

    const zh = {
      title: 'MCP 服务器',
      subtitle: '连接外部 MCP 服务器，为所有会话及子代理提供工具；保存后立即生效，无需重启。',
      add: '添加服务器',
      refresh: '刷新状态',
      loading: '正在加载 MCP 服务器…',
      loadFailedTitle: '当前无法获取 MCP 服务器状态',
      loadFailedBody: '请确认插件已启用且 DSH 服务正在运行，然后重试。',
      retry: '重试',
      stale: '状态暂时无法更新，当前显示的是上次读取的结果。',
      readOnly: '当前配置为只读，无法添加、修改或启停服务器。',
      dismiss: '关闭提示',
      countTotal: '共 {count} 个',
      countConnected: '{count} 个已连接',
      countAttention: '{count} 个需关注',
      saved: '已保存并生效。',
      deleted: '已删除服务器「{name}」。',
      restarted: '已重新启动「{name}」。',
      warningCredentials: '「{name}」已保存，但以下旧凭据未能清理：{refs}',
      warningCredentialsDeleted: '「{name}」已删除，但以下旧凭据未能清理：{refs}',
      toggleServer: '启用或停用 {name}',
      statusConnected: '已连接',
      toolCount: '{count} 个工具',
      statusConnecting: '正在连接…',
      statusReconnectAttempt: '正在重新连接（第 {attempt} 次）…',
      statusReconnecting: '正在重新连接（第 {attempt}/{maxAttempts} 次）',
      retryIn: '约 {seconds} 秒后重试',
      statusDisabled: '已停用',
      statusDisabledDetail: '开启开关后才会建立连接。',
      statusGaveUp: '连接失败，已停止重连',
      statusReconnectDisabled: '连接已断开',
      statusUnclosed: '连接未正常关闭',
      statusLoadFailed: '启动失败',
      statusCleanupFailed: '清理失败',
      statusFailed: '连接失败',
      statusWaitingCredentials: '等待凭据',
      statusWaitingAuth: '需要授权',
      statusClosed: '已关闭',
      statusUnknown: '状态未知',
      statusUnclosedDetail: '传输层未能确认关闭。',
      waitCredentialsDetail: '引用的凭据尚未配置或暂不可用。',
      waitAuthDetail: '尚未完成授权。',
      waitAuthExpired: '授权已过期，需要重新授权。',
      waitAuthBinding: '已保存的授权与当前服务器配置不匹配。',
      waitAuthRejected: '服务器已拒绝授权。',
      waitAuthScope: '服务器要求额外的权限范围。',
      actionTest: '测试连接',
      actionTesting: '测试中…',
      actionRestart: '重启',
      actionRestarting: '重启中…',
      actionEdit: '编辑',
      listAria: 'MCP 服务器列表',
      badgeStdio: 'stdio',
      badgeHttp: 'HTTP',
      badgeOnDemand: '按需加载',
      probePassed: '连接成功，共 {count} 个工具，耗时 {ms} 毫秒',
      probePassedTruncated: '连接成功，至少 {count} 个工具，耗时 {ms} 毫秒',
      probeServer: '服务器：{name} {version}',
      probeFailedConnect: '连接失败（连接阶段）：{message}',
      probeFailedList: '连接失败（读取工具阶段）：{message}',
      probeToolsLabel: '可用工具：',
      probeMore: '另有 {count} 个',
      emptyTitle: '暂无 MCP 服务器',
      emptyBody: '请添加本地命令或远程 Streamable HTTP 地址。连接成功后，其工具将提供给后续会话。',
      emptyCta: '添加首个服务器',
      externalTitle: '其他来源的 MCP 服务器',
      externalHint: '由 profile 配置或其他插件提供，此处仅显示运行状态。',
      externalConfig: '配置文件',
      externalPlugin: '插件',
      formAddTitle: '添加 MCP 服务器',
      formEditTitle: '编辑 {name}',
      back: '返回列表',
      cancel: '取消',
      save: '保存',
      saving: '保存中…',
      unsaved: '有未保存的修改',
      nameLabel: '服务器名称',
      nameHint: '由 1–32 个字母、数字、连字符或下划线组成。该名称将作为工具名前缀：',
      nameFixedHint: '服务器名称保存后不可修改。工具名前缀：',
      namePlaceholder: '例如 filesystem',
      toolPrefixPreview: 'mcp__{name}__*',
      transportLabel: '连接方式',
      transportHttpTitle: '远程 HTTP',
      transportHttpDesc: '连接 Streamable HTTP 端点，适合托管服务或远程网关。',
      transportStdioTitle: '本地命令',
      transportStdioDesc: '启动一个本地 stdio 进程，通过标准输入输出通信。',
      stdioWarning: '本地命令将以当前用户权限在 DSH 沙箱之外运行。请仅添加可信的服务器。',
      urlLabel: '服务器地址',
      urlPlaceholder: 'https://example.com/mcp',
      urlHint: 'Streamable HTTP 端点，仅支持 http 或 https。',
      authLabel: '身份验证',
      authNone: '无需认证',
      authToken: 'Bearer 令牌',
      authNoneHint: '不会自动发送 Authorization 请求头；仍可在下方额外添加。',
      tokenLabel: '访问令牌',
      tokenPlaceholder: '输入令牌',
      tokenStoredPlaceholder: '令牌已保存，留空则保持不变',
      tokenStoredLabel: '已保存',
      tokenHint: '令牌保存在 DSH 凭据库中，配置文件仅记录引用。',
      tokenShow: '显示令牌',
      tokenHide: '隐藏令牌',
      headersLabel: '额外请求头',
      headersHint: '随每个请求发送。标记为「凭据」的值将保存到 DSH 凭据库，不写入配置文件。',
      headersEmpty: '未添加额外请求头。',
      headersAdd: '添加请求头',
      headerKeyPlaceholder: '请求头名称，例如 X-API-Key',
      headerValuePlaceholder: '值',
      envLabel: '环境变量',
      envHint: '仅传递给此服务器进程。标记为「凭据」的值将保存到 DSH 凭据库，不写入配置文件。',
      envEmpty: '未添加额外环境变量。',
      envAdd: '添加环境变量',
      envKeyPlaceholder: '变量名，例如 API_TOKEN',
      envValuePlaceholder: '值',
      secretToggle: '凭据',
      secretToggleTitle: '保存为凭据，不写入配置文件',
      secretStoredPlaceholder: '已安全保存，留空则保持不变',
      secretClearedPlaceholder: '请输入新的普通值，或重新勾选「凭据」',
      secretNewPlaceholder: '输入机密内容',
      headerRowGroup: '请求头',
      envRowGroup: '环境变量',
      rowShowNamed: '{name}：显示值',
      rowHideNamed: '{name}：隐藏值',
      rowRemoveNamed: '移除 {name}',
      secretForRow: '{name}：存为凭据',
      rowWithKey: '{group}第 {index} 行（{key}）',
      rowWithoutKey: '{group}第 {index} 行',
      rowKeyAria: '{group}第 {index} 行名称',
      rowValueAria: '{group}第 {index} 行值',
      commandLabel: '命令',
      commandPlaceholder: '例如 npx 或 uvx',
      commandHint: '可执行文件名或完整路径，不经过 Shell 解析。',
      argsLabel: '参数',
      argsHint: '每行填写一个参数，无需加引号；空行将被忽略。',
      argsPlaceholder: '-y\n@modelcontextprotocol/server-filesystem\nD:\\workspace',
      cwdLabel: '工作目录（可选）',
      cwdPlaceholder: '例如 D:\\workspace\\my-mcp-server',
      cwdHint: '留空时使用 DSH Host 的当前目录。',
      enabledLabel: '启用此服务器',
      enabledHint: '关闭后将保留配置和凭据，但不会建立连接，也不会提供工具。',
      advancedTitle: '高级选项',
      advancedHint: '通常可使用默认设置。',
      toolLoadingLabel: '工具加载方式',
      toolLoadingEager: '预加载（默认）',
      toolLoadingOnDemand: '按需加载',
      toolLoadingHint: '预加载会将全部工具定义加入每次请求；按需加载仅提供工具目录，由代理在需要时加载，适用于工具数量较多的服务器。',
      startupTimeoutLabel: '连接超时（毫秒）',
      startupTimeoutHint: '包括建立连接和首次获取工具的时间；留空时使用 30000。',
      toolCallTimeoutLabel: '工具调用超时（毫秒）',
      toolCallTimeoutHint: '单次工具调用或资源读取的最长耗时；留空时使用 60000。',
      delete: '删除服务器',
      deleteConfirmTitle: '确认删除「{name}」？',
      deleteConfirmBody: '此服务器的配置以及本插件为其保存的凭据将被删除，且无法撤销。',
      deleteConfirm: '确认删除',
      deleteCancel: '保留服务器',
      deleting: '删除中…',
      formUnavailable: '此服务器已不存在，可能已被删除。',
      error_unknown: '操作失败，请重试。',
      error_network: '无法连接 DSH 服务：{message}',
      error_invalid_input: '提交的内容格式不正确，请检查后重试。',
      error_invalid_record: '保存的服务器配置无效。',
      error_name_invalid: '名称须由 1–32 个字母、数字、连字符或下划线组成。',
      error_name_taken: '此名称已被其他服务器使用（比较时忽略大小写以及连字符、下划线的差异）。',
      error_name_immutable: '已保存的服务器无法重命名。请新建服务器，再删除原服务器。',
      error_transport_invalid: '请选择本地命令（stdio）或远程 HTTP。',
      error_command_missing: '请填写要启动的命令。',
      error_args_invalid: '启动参数格式不正确。',
      error_url_invalid: '请填写完整的 http 或 https 地址。',
      error_auth_invalid: '请选择无需认证或 Bearer 令牌；本插件暂不支持配置 OAuth。',
      error_authorization_header: '使用 Bearer 令牌时，请勿在额外请求头中同时填写 Authorization；也可将身份验证改为「无需认证」。',
      error_token_missing: '请填写访问令牌，或将身份验证改为「无需认证」。',
      error_row_invalid: '请求头或环境变量的格式不正确。',
      error_row_key_missing: '请求头或环境变量的名称不能为空。',
      error_row_key_reserved: '此名称为保留名称，不能用作请求头或环境变量。',
      error_row_key_invalid: '名称中含有不允许的字符。',
      error_row_key_duplicate: '名称重复（比较时忽略大小写以及连字符、下划线的差异）。',
      error_row_value_invalid: '值必须为单行文本，不得包含换行符或控制字符。',
      error_row_secret_missing: '请为标记为「凭据」的行填写值，或取消勾选「凭据」。',
      error_row_secret_cleared: '该行原以凭据形式保存。如需取消勾选「凭据」，请填写新的普通值；也可重新勾选以保留原凭据，或移除此行。',
      error_timeout_invalid: '超时时间必须为 1 至 2147483647 之间的整数（单位：毫秒）。',
      error_tool_loading_invalid: '工具加载方式无效。',
      error_credentials_unavailable: 'DSH 凭据服务不可用，无法安全保存机密信息。',
      error_read_only: '当前 profile 为只读，无法保存修改。',
      error_save_failed: '保存配置失败：{message}',
      error_apply_failed: '配置未能生效，已恢复原样：{message}',
      error_secret_save_failed: '保存凭据失败，已尝试恢复原配置：{message}',
      error_restart_failed: '重启失败：{message}',
      error_test_unavailable: '请先启用服务器并确认其已注册，再测试连接。',
      error_probe_failed: '测试连接失败：{message}',
      error_not_running: '服务器当前未运行，无法重启。',
      error_server_not_found: '此服务器已不存在，可能已被删除。',
      error_disposed: '插件已在此操作期间停用，请重新启用后再试。',
      error_unknown_action: '不支持的操作。',
      error_invalid_json: '请求格式无效。',
      error_unsupported_media_type: '请求格式无效。',
      error_internal: 'Host 内部错误：{message}',
    }

    const en = {
      title: 'MCP servers',
      subtitle: 'Connects external MCP servers to provide tools for all sessions and subagents. Changes take effect immediately after saving; no restart is required.',
      add: 'Add server',
      refresh: 'Refresh status',
      loading: 'Loading MCP servers…',
      loadFailedTitle: 'MCP server status is currently unavailable',
      loadFailedBody: 'Confirm that the plugin is enabled and the DSH service is running, then try again.',
      retry: 'Retry',
      stale: 'Status cannot be updated at this time. The last retrieved result is shown.',
      readOnly: 'This configuration is read-only. Servers cannot be added, edited, enabled, or disabled.',
      dismiss: 'Dismiss',
      countTotal: '{count} total',
      countConnected: '{count} connected',
      countAttention: '{count} need attention',
      saved: 'Saved and applied.',
      deleted: 'Server "{name}" was deleted.',
      restarted: 'Server "{name}" was restarted.',
      warningCredentials: 'Server "{name}" was saved, but the following old credentials could not be cleaned up: {refs}',
      warningCredentialsDeleted: 'Server "{name}" was deleted, but the following old credentials could not be cleaned up: {refs}',
      toggleServer: 'Enable or disable {name}',
      statusConnected: 'Connected',
      toolCount: '{count} tools',
      statusConnecting: 'Connecting…',
      statusReconnectAttempt: 'Reconnecting (attempt {attempt})…',
      statusReconnecting: 'Reconnecting (attempt {attempt} of {maxAttempts})',
      retryIn: 'Next retry in approximately {seconds} seconds',
      statusDisabled: 'Disabled',
      statusDisabledDetail: 'Enable the switch to establish a connection.',
      statusGaveUp: 'Connection failed; reconnect stopped',
      statusReconnectDisabled: 'Disconnected',
      statusUnclosed: 'The connection did not close properly',
      statusLoadFailed: 'Failed to start',
      statusCleanupFailed: 'Cleanup failed',
      statusFailed: 'Connection failed',
      statusWaitingCredentials: 'Waiting for credentials',
      statusWaitingAuth: 'Authorization required',
      statusClosed: 'Closed',
      statusUnknown: 'Unknown status',
      statusUnclosedDetail: 'The transport layer could not confirm closure.',
      waitCredentialsDetail: 'A referenced credential has not been configured or is temporarily unavailable.',
      waitAuthDetail: 'Authorization has not been completed.',
      waitAuthExpired: 'Authorization has expired. Authorization is required again.',
      waitAuthBinding: 'The saved authorization does not match this server configuration.',
      waitAuthRejected: 'The server rejected the authorization.',
      waitAuthScope: 'The server requires additional scope.',
      actionTest: 'Test connection',
      actionTesting: 'Testing…',
      actionRestart: 'Restart',
      actionRestarting: 'Restarting…',
      actionEdit: 'Edit',
      listAria: 'MCP server list',
      badgeStdio: 'stdio',
      badgeHttp: 'HTTP',
      badgeOnDemand: 'On demand',
      probePassed: 'Connection succeeded: {count} tools, {ms} ms',
      probePassedTruncated: 'Connection succeeded: at least {count} tools, {ms} ms',
      probeServer: 'Server: {name} {version}',
      probeFailedConnect: 'Connection failed at the connection stage: {message}',
      probeFailedList: 'Connection failed while listing tools: {message}',
      probeToolsLabel: 'Available tools:',
      probeMore: '{count} more',
      emptyTitle: 'No MCP servers configured',
      emptyBody: 'Add a local command or a remote Streamable HTTP endpoint. Once connected, its tools become available in subsequent sessions.',
      emptyCta: 'Add a server',
      externalTitle: 'MCP servers from other sources',
      externalHint: 'Provided by profile configuration or other plugins. Only the running status is displayed here.',
      externalConfig: 'Profile',
      externalPlugin: 'Plugin',
      formAddTitle: 'Add MCP server',
      formEditTitle: 'Edit {name}',
      back: 'Back to list',
      cancel: 'Cancel',
      save: 'Save',
      saving: 'Saving…',
      unsaved: 'Unsaved changes',
      nameLabel: 'Server name',
      nameHint: 'Use 1–32 letters, digits, hyphens, or underscores. The name becomes the prefix for tool names: ',
      nameFixedHint: 'The server name cannot be changed after saving. Tool name prefix: ',
      namePlaceholder: 'For example, filesystem',
      toolPrefixPreview: 'mcp__{name}__*',
      transportLabel: 'Transport',
      transportHttpTitle: 'Remote HTTP',
      transportHttpDesc: 'Connects to a Streamable HTTP endpoint. Suitable for hosted services or remote gateways.',
      transportStdioTitle: 'Local command',
      transportStdioDesc: 'Starts a local stdio process and communicates over standard input and output.',
      stdioWarning: 'Local commands run with the current user permissions outside the DSH sandbox. Only trusted servers should be added.',
      urlLabel: 'Server URL',
      urlPlaceholder: 'https://example.com/mcp',
      urlHint: 'A Streamable HTTP endpoint. Only http and https are supported.',
      authLabel: 'Authentication',
      authNone: 'No authentication',
      authToken: 'Bearer token',
      authNoneHint: 'No Authorization header is sent automatically. You may still add one under Extra headers below.',
      tokenLabel: 'Access token',
      tokenPlaceholder: 'Enter token',
      tokenStoredPlaceholder: 'Token saved; leave blank to keep it unchanged',
      tokenStoredLabel: 'Stored',
      tokenHint: 'The token is stored in DSH credentials. The configuration records only a reference.',
      tokenShow: 'Show token',
      tokenHide: 'Hide token',
      headersLabel: 'Extra headers',
      headersHint: 'Sent with every request. Values marked as credentials are stored in DSH credentials and are not written to the configuration.',
      headersEmpty: 'No extra headers have been added.',
      headersAdd: 'Add header',
      headerKeyPlaceholder: 'Header name, for example X-API-Key',
      headerValuePlaceholder: 'Value',
      envLabel: 'Environment variables',
      envHint: 'Passed only to this server process. Values marked as credentials are stored in DSH credentials and are not written to the configuration.',
      envEmpty: 'No extra environment variables have been added.',
      envAdd: 'Add variable',
      envKeyPlaceholder: 'Variable name, for example API_TOKEN',
      envValuePlaceholder: 'Value',
      secretToggle: 'Credential',
      secretToggleTitle: 'Store as a credential instead of writing it to the configuration',
      secretStoredPlaceholder: 'Stored securely; leave blank to keep it unchanged',
      secretClearedPlaceholder: 'Enter a new plain value, or select Credential again',
      secretNewPlaceholder: 'Enter secret value',
      headerRowGroup: 'Header',
      envRowGroup: 'Environment variable',
      rowShowNamed: 'Show value for {name}',
      rowHideNamed: 'Hide value for {name}',
      rowRemoveNamed: 'Remove {name}',
      secretForRow: 'Store {name} as a credential',
      rowWithKey: '{group} {index} ({key})',
      rowWithoutKey: '{group} {index}',
      rowKeyAria: '{group} {index} name',
      rowValueAria: '{group} {index} value',
      commandLabel: 'Command',
      commandPlaceholder: 'For example, npx or uvx',
      commandHint: 'An executable name or full path. The value is not interpreted by a shell.',
      argsLabel: 'Arguments',
      argsHint: 'Enter one argument per line without quotation marks. Empty lines are ignored.',
      argsPlaceholder: '-y\n@modelcontextprotocol/server-filesystem\nD:\\workspace',
      cwdLabel: 'Working directory (optional)',
      cwdPlaceholder: 'For example, D:\\workspace\\my-mcp-server',
      cwdHint: 'Leave blank to use the working directory of the DSH Host.',
      enabledLabel: 'Enable this server',
      enabledHint: 'When disabled, the configuration and credentials are retained, but no connection is established and no tools are provided.',
      advancedTitle: 'Advanced options',
      advancedHint: 'The default settings are suitable for most servers.',
      toolLoadingLabel: 'Tool loading',
      toolLoadingEager: 'Preload (default)',
      toolLoadingOnDemand: 'On demand',
      toolLoadingHint: 'Preload adds all tool definitions to every request. On demand provides only a tool catalog and lets an agent load tools when needed, which is suitable for servers with many tools.',
      startupTimeoutLabel: 'Connection timeout (ms)',
      startupTimeoutHint: 'Covers establishing the connection and the initial tool listing. Leave blank to use 30000.',
      toolCallTimeoutLabel: 'Tool call timeout (ms)',
      toolCallTimeoutHint: 'Maximum duration of a single tool call or resource read. Leave blank to use 60000.',
      delete: 'Remove server',
      deleteConfirmTitle: 'Remove server "{name}"?',
      deleteConfirmBody: 'The server configuration and the credentials stored for it by this plugin will be deleted. This action cannot be undone.',
      deleteConfirm: 'Confirm removal',
      deleteCancel: 'Keep server',
      deleting: 'Removing…',
      formUnavailable: 'This server no longer exists. It may have been removed.',
      error_unknown: 'The operation failed. Please try again.',
      error_network: 'Unable to connect to DSH: {message}',
      error_invalid_input: 'The submitted values are not formatted correctly. Review them and try again.',
      error_invalid_record: 'The stored server configuration is invalid.',
      error_name_invalid: 'The name must consist of 1–32 letters, digits, hyphens, or underscores.',
      error_name_taken: 'This name is already used by another server (comparison ignores case, hyphens, and underscores).',
      error_name_immutable: 'A saved server cannot be renamed. Create a new server and then remove the original.',
      error_transport_invalid: 'Select Local command (stdio) or Remote HTTP.',
      error_command_missing: 'Enter the command to start the server.',
      error_args_invalid: 'The startup arguments are invalid.',
      error_url_invalid: 'Enter a complete http or https URL.',
      error_auth_invalid: 'Select No authentication or Bearer token. This plugin does not yet support OAuth configuration.',
      error_authorization_header: 'When using Bearer token authentication, do not also specify an Authorization header under Extra headers. Authentication may instead be set to No authentication.',
      error_token_missing: 'Enter the access token, or set Authentication to No authentication.',
      error_row_invalid: 'The headers or environment variables are not formatted correctly.',
      error_row_key_missing: 'A header or environment variable name cannot be empty.',
      error_row_key_reserved: 'This name is reserved and cannot be used as a header or environment variable name.',
      error_row_key_invalid: 'The name contains characters that are not allowed.',
      error_row_key_duplicate: 'A name is duplicated (comparison ignores case, hyphens, and underscores).',
      error_row_value_invalid: 'The value must be single-line text and cannot contain line breaks or control characters.',
      error_row_secret_missing: 'Enter a value for the row marked Credential, or clear its Credential checkbox.',
      error_row_secret_cleared: 'This row was stored as a credential. To clear the Credential checkbox, enter a new plain value. Alternatively, select the checkbox again to retain the stored credential, or remove the row.',
      error_timeout_invalid: 'The timeout must be an integer from 1 to 2147483647 milliseconds.',
      error_tool_loading_invalid: 'Select a valid tool loading mode.',
      error_credentials_unavailable: 'The DSH credentials service is unavailable. Secret values cannot be stored securely.',
      error_read_only: 'This profile is read-only. Changes cannot be saved.',
      error_save_failed: 'Failed to save the configuration: {message}',
      error_apply_failed: 'The configuration did not take effect and was restored to its previous state: {message}',
      error_secret_save_failed: 'Failed to save the credential. An attempt was made to restore the previous configuration: {message}',
      error_restart_failed: 'Restart failed: {message}',
      error_test_unavailable: 'Enable the server and confirm that it is registered before testing the connection.',
      error_probe_failed: 'Connection test failed: {message}',
      error_not_running: 'The server is not running and cannot be restarted.',
      error_server_not_found: 'This server no longer exists. It may have been removed.',
      error_disposed: 'The plugin was disabled during this operation. Enable it again and retry.',
      error_unknown_action: 'Unsupported action.',
      error_invalid_json: 'The request is invalid.',
      error_unsupported_media_type: 'The request format is invalid.',
      error_internal: 'Host internal error: {message}',
    }

    const CSS = `
.dsh-mcp-root {
  --dsh-mcp-card-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  --dsh-mcp-card-stroke: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1));
  --dsh-mcp-divider: var(--dsw-alias-border-l2);
  --dsh-mcp-border: var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  --dsh-mcp-border-strong: var(--dsw-alias-border-l4, var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)));
  --dsh-mcp-field-fill: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-1));
  --dsh-mcp-focus: var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  --dsh-mcp-brand: var(--dsw-alias-brand-primary);
  --dsh-mcp-success: var(--dsw-alias-state-success-primary);
  --dsh-mcp-warn: var(--dsw-alias-state-warn-primary);
  --dsh-mcp-error: var(--dsw-alias-state-error-primary);
  --dsh-mcp-idle: var(--dsw-alias-state-idle-primary);
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 860px;
  min-width: 0;
  padding: 8px 0 24px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}
.dsh-mcp-root *,
.dsh-mcp-root *::before,
.dsh-mcp-root *::after {
  box-sizing: border-box;
}
.dsh-mcp-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-mcp-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 20px;
  min-width: 0;
}
.dsh-mcp-header-copy {
  flex: 1 1 300px;
  min-width: 0;
}
.dsh-mcp-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 18px;
  font-weight: 500;
  line-height: 28px;
}
.dsh-mcp-title:focus,
.dsh-mcp-form-title:focus,
.dsh-mcp-banner:focus {
  outline: none;
}
.dsh-mcp-description {
  max-width: 640px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-mcp-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0 16px;
  border: 0.5px solid var(--dsh-mcp-card-stroke);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsh-mcp-card-fill);
}
.dsh-mcp-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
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
  transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.dsh-mcp-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-mcp-button:focus-visible,
.dsh-mcp-icon-button:focus-visible,
.dsh-mcp-reveal:focus-visible,
.dsh-mcp-add-row:focus-visible,
.dsh-mcp-switch:focus-visible,
.dsh-mcp-banner-close:focus-visible,
.dsh-mcp-advanced > summary:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-mcp-focus);
  outline-offset: 2px;
}
.dsh-mcp-primary {
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-mcp-secondary {
  background: transparent;
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 0.5px var(--dsh-button-outline-color, var(--dsh-mcp-border));
}
.dsh-mcp-ghost {
  background: transparent;
  color: var(--dsh-mcp-brand);
}
.dsh-mcp-small {
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12.5px;
  border-radius: 7px;
}
.dsh-mcp-danger-ghost {
  background: transparent;
  color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--dsh-mcp-error) 45%, transparent);
}
.dsh-mcp-danger-solid {
  background: var(--dsh-mcp-error);
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-mcp-icon-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.dsh-mcp-icon-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
@media (hover: hover) {
  .dsh-mcp-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary));
  }
  .dsh-mcp-secondary:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1));
  }
  .dsh-mcp-ghost:hover:not(:disabled),
  .dsh-mcp-icon-button:hover:not(:disabled),
  .dsh-mcp-reveal:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1));
  }
  .dsh-mcp-icon-button:hover:not(:disabled) {
    color: var(--dsw-alias-label-primary);
  }
  .dsh-mcp-danger-ghost:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dsh-mcp-error) 9%, transparent);
  }
  .dsh-mcp-danger-solid:hover:not(:disabled) {
    filter: brightness(1.07);
  }
  .dsh-mcp-add-row:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-1));
  }
}
.dsh-mcp-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  border: 0.5px solid var(--dsh-mcp-border);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.6;
}
.dsh-mcp-banner-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-mcp-banner[data-tone='success'] {
  border-color: color-mix(in srgb, var(--dsh-mcp-success) 40%, transparent);
  background: color-mix(in srgb, var(--dsh-mcp-success) 9%, transparent);
}
.dsh-mcp-banner[data-tone='error'] {
  border-color: color-mix(in srgb, var(--dsh-mcp-error) 42%, transparent);
  background: color-mix(in srgb, var(--dsh-mcp-error) 8%, transparent);
}
.dsh-mcp-banner[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--dsh-mcp-warn) 45%, transparent);
  background: color-mix(in srgb, var(--dsh-mcp-warn) 9%, transparent);
}
.dsh-mcp-banner[data-tone='info'] {
  color: var(--dsw-alias-label-secondary);
}
.dsh-mcp-banner-close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin: -2px -3px 0 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsh-mcp-state-card {
  align-items: center;
  gap: 8px;
  padding: 28px 20px;
  text-align: center;
}
.dsh-mcp-state-art-error {
  color: var(--dsh-mcp-error);
}
.dsh-mcp-state-title {
  margin: 6px 0 0;
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.5;
}
.dsh-mcp-state-text {
  max-width: 440px;
  margin: 0 0 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-mcp-state-note {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-mcp-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  min-width: 0;
}
.dsh-mcp-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.6;
}
.dsh-mcp-summary-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.dsh-mcp-empty {
  align-items: center;
  padding: 38px 24px 34px;
  text-align: center;
}
.dsh-mcp-empty-art {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  margin-bottom: 14px;
  border-radius: 18px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsh-mcp-brand);
  box-shadow: inset 0 0 0 0.5px var(--dsh-mcp-card-stroke);
}
.dsh-mcp-empty-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.5;
}
.dsh-mcp-empty-text {
  max-width: 470px;
  margin: 6px 0 18px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.7;
}
.dsh-mcp-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  min-width: 0;
}
.dsh-mcp-server {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  padding: 15px 16px 13px;
  border: 0.5px solid var(--dsh-mcp-card-stroke);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsh-mcp-card-fill);
  transition: border-color 140ms ease;
}
@media (hover: hover) {
.dsh-mcp-server:hover {
    border-color: var(--dsh-mcp-border);
  }
}
.dsh-mcp-server-main {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
}
.dsh-mcp-server-info {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-mcp-server-titleline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  min-width: 0;
}
.dsh-mcp-server-name {
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 600;
  line-height: 22px;
  overflow-wrap: anywhere;
}
.dsh-mcp-badge {
  display: inline-flex;
  align-items: center;
  flex: none;
  height: 20px;
  padding: 0 7px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 20px;
  letter-spacing: 0.01em;
}
.dsh-mcp-endpoint {
  display: block;
  margin-top: 3px;
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-mcp-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 7px;
  margin-top: 7px;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-mcp-status-label {
  font-weight: 500;
}
.dsh-mcp-status-detail {
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.dsh-mcp-status[data-tone='error'] .dsh-mcp-status-label,
.dsh-mcp-status[data-tone='error'] .dsh-mcp-status-detail {
  color: var(--dsw-alias-label-primary);
}
.dsh-mcp-status[data-tone='busy'] .dsh-mcp-status-label {
  color: var(--dsh-mcp-brand);
}
.dsh-mcp-dot {
  display: inline-block;
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsh-mcp-idle);
}
.dsh-mcp-dot[data-tone='ok'] {
  background: var(--dsh-mcp-success);
}
.dsh-mcp-dot[data-tone='warn'] {
  background: var(--dsh-mcp-warn);
}
.dsh-mcp-dot[data-tone='error'] {
  background: var(--dsh-mcp-error);
}
.dsh-mcp-dot[data-tone='busy'] {
  background: var(--dsh-mcp-brand);
}
.dsh-mcp-dot[data-spin='true'] {
  animation: dsh-mcp-pulse 1.2s ease-in-out infinite;
}
.dsh-mcp-switch {
  position: relative;
  flex: 0 0 auto;
  width: 36px;
  height: 20px;
  margin: 1px 0 0;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3, var(--dsh-mcp-border));
  cursor: pointer;
  transition: background-color 140ms ease;
}
.dsh-mcp-switch[aria-checked='true'] {
  background: var(--dsh-mcp-brand);
}
.dsh-mcp-switch:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.dsh-mcp-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-base));
  transition: transform 140ms ease;
}
.dsh-mcp-switch[aria-checked='true'] .dsh-mcp-thumb {
  transform: translateX(16px);
  background: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
}
.dsh-mcp-server-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}
.dsh-mcp-server-actions .dsh-mcp-button {
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12.5px;
  border-radius: 7px;
}
.dsh-mcp-probe {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
  margin-top: 10px;
  padding: 9px 11px;
  border: 0.5px solid var(--dsh-mcp-border);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  line-height: 1.65;
}
.dsh-mcp-probe[data-tone='ok'] {
  border-color: color-mix(in srgb, var(--dsh-mcp-success) 38%, transparent);
  background: color-mix(in srgb, var(--dsh-mcp-success) 8%, transparent);
}
.dsh-mcp-probe[data-tone='error'] {
  border-color: color-mix(in srgb, var(--dsh-mcp-error) 38%, transparent);
  background: color-mix(in srgb, var(--dsh-mcp-error) 7%, transparent);
  color: var(--dsw-alias-label-primary);
}
.dsh-mcp-probe-icon {
  display: inline-flex;
  flex: none;
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-mcp-probe[data-tone='ok'] .dsh-mcp-probe-icon {
  color: var(--dsh-mcp-success);
}
.dsh-mcp-probe[data-tone='error'] .dsh-mcp-probe-icon {
  color: var(--dsh-mcp-error);
}
.dsh-mcp-probe-body {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-mcp-probe-line {
  overflow-wrap: anywhere;
}
.dsh-mcp-probe-meta {
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-mcp-probe-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 7px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-mcp-tool-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.dsh-mcp-external {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  min-width: 0;
  margin-top: 4px;
}
.dsh-mcp-external-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}
.dsh-mcp-external-hint {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-mcp-external-list {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  margin-top: 4px;
  padding: 0 14px;
  border: 0.5px solid var(--dsh-mcp-card-stroke);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsh-mcp-card-fill);
}
.dsh-mcp-external-row {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 5px 8px;
  min-width: 0;
  padding: 11px 0;
  border-top: 0.5px solid var(--dsh-mcp-divider);
  font-size: 12.5px;
  line-height: 1.65;
}
.dsh-mcp-external-row:first-child {
  border-top: 0;
}
.dsh-mcp-external-row .dsh-mcp-dot {
  margin-top: 6px;
}
.dsh-mcp-external-name {
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
  overflow-wrap: anywhere;
}
.dsh-mcp-external-status {
  color: var(--dsw-alias-label-secondary);
  overflow-wrap: anywhere;
}
.dsh-mcp-external-row[data-tone='error'] .dsh-mcp-external-status {
  color: var(--dsw-alias-label-primary);
}
.dsh-mcp-missing {
  align-items: flex-start;
  gap: 12px;
  padding: 20px 16px;
}
.dsh-mcp-missing-text {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.dsh-mcp-form {
  padding-bottom: 0;
}
.dsh-mcp-form-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 12px 0 11px;
  min-width: 0;
}
.dsh-mcp-back {
  margin-left: -8px;
}
.dsh-mcp-form-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 500;
  line-height: 24px;
  overflow-wrap: anywhere;
}
.dsh-mcp-form-section {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 18px 0;
  border-top: 0.5px solid var(--dsh-mcp-divider);
}
.dsh-mcp-form-section:first-child {
  border-top: 0;
}
.dsh-mcp-form-top {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 16px 20px;
}
.dsh-mcp-field {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dsh-mcp-form-top > .dsh-mcp-field {
  flex: 1 1 260px;
}
.dsh-mcp-field-grow {
  flex: 0 0 auto;
  width: 100%;
}
.dsh-mcp-enable-box {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex: 0 1 205px;
  gap: 12px;
  min-width: 0;
  padding-top: 2px;
}
.dsh-mcp-copy {
  min-width: 0;
}
.dsh-mcp-label {
  display: block;
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-mcp-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.dsh-mcp-hint {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.dsh-mcp-code {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.dsh-mcp-input {
  appearance: none;
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  margin: 0;
  padding: 7px 11px;
  border: 0.5px solid var(--dsh-mcp-border-strong);
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsh-mcp-field-fill);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  outline: none;
  transition: border-color 140ms ease;
}
.dsh-mcp-input::placeholder {
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  opacity: 0.85;
}
.dsh-mcp-input:hover:not(:disabled) {
  border-color: var(--dsh-mcp-border-strong);
}
.dsh-mcp-input:focus {
  border-color: var(--dsh-mcp-focus);
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-mcp-focus);
  outline-offset: 1px;
}
.dsh-mcp-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.dsh-mcp-input[aria-invalid='true'] {
  border-color: var(--dsh-mcp-error);
}
textarea.dsh-mcp-input {
  min-height: 96px;
  line-height: 1.65;
  resize: vertical;
}
.dsh-mcp-select {
  padding-right: 32px;
  cursor: pointer;
  background-image:
    linear-gradient(45deg, transparent 50%, var(--dsw-alias-label-secondary) 50%),
    linear-gradient(135deg, var(--dsw-alias-label-secondary) 50%, transparent 50%);
  background-position: calc(100% - 17px) 50%, calc(100% - 12px) 50%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
}
.dsh-mcp-row-value {
  position: relative;
  flex: 2 1 190px;
  min-width: 0;
}
.dsh-mcp-rowline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-mcp-token-wrap {
  flex: 0 0 auto;
  width: 100%;
}
.dsh-mcp-row-key {
  flex: 1 1 140px;
  min-width: 0;
}
.dsh-mcp-row-value .dsh-mcp-input {
  width: 100%;
}
.dsh-mcp-has-reveal {
  padding-right: 36px;
}
.dsh-mcp-reveal {
  appearance: none;
  position: absolute;
  top: 50%;
  right: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 29px;
  height: 29px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transform: translateY(-50%);
  transition: background-color 140ms ease, color 140ms ease;
}
.dsh-mcp-reveal:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-mcp-fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.dsh-mcp-legend {
  margin: 0 0 8px;
  padding: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13.5px;
  font-weight: 500;
  line-height: 20px;
}
.dsh-mcp-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.dsh-mcp-option {
  position: relative;
  display: flex;
  align-items: flex-start;
  flex: 1 1 230px;
  gap: 9px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--dsh-mcp-border);
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-mcp-option[data-checked='true'] {
  border-color: var(--dsh-mcp-brand);
  background: color-mix(in srgb, var(--dsh-mcp-brand) 7%, transparent);
}
.dsh-mcp-option[data-disabled='true'] {
  cursor: not-allowed;
  opacity: 0.55;
}
.dsh-mcp-option:focus-within {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-mcp-focus);
  outline-offset: 2px;
}
.dsh-mcp-option-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
.dsh-mcp-radio-mark {
  position: relative;
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  border: 1.5px solid var(--dsh-mcp-border-strong);
  border-radius: 50%;
  background: transparent;
  transition: border-color 140ms ease;
}
.dsh-mcp-option-input:checked + .dsh-mcp-radio-mark {
  border-color: var(--dsh-mcp-brand);
}
.dsh-mcp-option-input:checked + .dsh-mcp-radio-mark::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--dsh-mcp-brand);
}
.dsh-mcp-option-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-mcp-option-title {
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}
.dsh-mcp-option-desc {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.6;
}
.dsh-mcp-options-compact .dsh-mcp-option {
  flex: 0 1 auto;
  align-items: center;
  padding: 7px 12px;
}
.dsh-mcp-options-compact .dsh-mcp-radio-mark {
  margin-top: 0;
}
.dsh-mcp-callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 9px 11px;
  border-left: 2px solid var(--dsh-mcp-warn);
  border-radius: 0 8px 8px 0;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-mcp-callout svg {
  flex: none;
  margin-top: 2px;
  color: var(--dsh-mcp-warn);
}
.dsh-mcp-callout[data-tone='info'] {
  border-left-color: var(--dsh-mcp-border);
}
.dsh-mcp-callout[data-tone='info'] svg {
  color: var(--dsw-alias-label-secondary);
}
.dsh-mcp-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.dsh-mcp-empty-rows {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-mcp-rows-foot {
  margin-top: 8px;
}
.dsh-mcp-add-row {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 0 -6px;
  padding: 5px 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsh-mcp-brand);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  cursor: pointer;
  transition: background-color 140ms ease;
}
.dsh-mcp-add-row:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.dsh-mcp-icon-button-row {
  width: 34px;
  height: 34px;
}
.dsh-mcp-secret-toggle {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  min-height: 34px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}
.dsh-mcp-secret-toggle input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--dsh-mcp-brand);
  cursor: pointer;
}
.dsh-mcp-secret-toggle:has(input:disabled) {
  cursor: not-allowed;
  opacity: 0.55;
}
.dsh-mcp-stored-badge {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsh-mcp-success) 13%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 19px;
}
.dsh-mcp-advanced {
  min-width: 0;
}
.dsh-mcp-advanced > summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  margin-left: -4px;
  border-radius: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
  list-style: none;
  user-select: none;
}
.dsh-mcp-advanced > summary::-webkit-details-marker {
  display: none;
}
.dsh-mcp-chevron {
  display: inline-flex;
  color: var(--dsw-alias-label-secondary);
  transition: transform 140ms ease;
}
.dsh-mcp-advanced[open] .dsh-mcp-chevron {
  transform: rotate(90deg);
}
.dsh-mcp-advanced-hint {
  margin: 2px 0 0 18px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.6;
}
.dsh-mcp-advanced-body {
  display: flex;
  flex-direction: column;
  gap: 15px;
  padding-top: 14px;
}
.dsh-mcp-advanced-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 15px 18px;
}
.dsh-mcp-advanced-grid .dsh-mcp-field {
  flex: 1 1 220px;
}
.dsh-mcp-advanced-grid .dsh-mcp-input {
  max-width: 280px;
}
.dsh-mcp-form-error {
  margin: 0;
  padding: 0 0 14px;
}
.dsh-mcp-danger {
  padding: 14px 0 2px;
  border-top: 0.5px solid var(--dsh-mcp-divider);
}
.dsh-mcp-confirm {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 13px;
  border: 0.5px solid color-mix(in srgb, var(--dsh-mcp-error) 42%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsh-mcp-error) 7%, transparent);
}
.dsh-mcp-confirm-title {
  margin: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.dsh-mcp-confirm-body {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.65;
}
.dsh-mcp-confirm-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.dsh-mcp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 14px 0;
  border-top: 0.5px solid var(--dsh-mcp-divider);
}
.dsh-mcp-feedback {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 160px;
  min-width: 0;
  min-height: 18px;
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.55;
}
.dsh-mcp-feedback[data-tone='dirty']::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsh-mcp-warn);
}
.dsh-mcp-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: auto;
}
.dsh-mcp-spinner {
  display: inline-block;
  flex: none;
  width: 14px;
  height: 14px;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  vertical-align: -2px;
  animation: dsh-mcp-spin 0.8s linear infinite;
}
.dsh-mcp-inline-loading {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--dsw-alias-label-secondary);
}
@keyframes dsh-mcp-spin {
  to { transform: rotate(360deg); }
}
@keyframes dsh-mcp-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
@media (max-width: 640px) {
  .dsh-mcp-root {
    gap: 16px;
  }
  .dsh-mcp-card,
  .dsh-mcp-external-list {
    padding-left: 13px;
    padding-right: 13px;
  }
  .dsh-mcp-server {
    padding-left: 13px;
    padding-right: 13px;
  }
  .dsh-mcp-empty {
    padding: 30px 16px 28px;
  }
  .dsh-mcp-enable-box {
    flex: 1 1 100%;
  }
  .dsh-mcp-option {
    flex-basis: 100%;
  }
  .dsh-mcp-footer {
    align-items: stretch;
  }
  .dsh-mcp-feedback {
    flex-basis: 100%;
  }
  .dsh-mcp-actions {
    width: 100%;
  }
  .dsh-mcp-actions .dsh-mcp-button {
    flex: 1 1 120px;
  }
  .dsh-mcp-advanced-grid .dsh-mcp-input {
    max-width: none;
  }
}
@media (max-width: 400px) {
  .dsh-mcp-header .dsh-mcp-primary {
    width: 100%;
  }
  .dsh-mcp-confirm-actions .dsh-mcp-button {
    flex: 1 1 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-mcp-root *,
  .dsh-mcp-root *::before,
  .dsh-mcp-root *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
`

    let rowSequence = 0
    let formSequence = 0

    function nextRowId() {
      rowSequence += 1
      return `row-${rowSequence}`
    }

    function makeEmptyRow() {
      return { _id: nextRowId(), key: '', value: '', secret: false }
    }

    function errorMessage(error, t) {
      const code = typeof error?.code === 'string' ? error.code : 'unknown'
      const key = `error_${code.replace(/-/g, '_')}`
      const raw = typeof error?.message === 'string' ? error.message : String(error ?? '')
      const translated = t(key, { message: raw })
      if (typeof translated !== 'string' || translated === key || translated === '') {
        return raw !== '' ? raw : t('error_unknown')
      }
      return translated
    }

    function clientError(code, message, details) {
      const error = new Error(message)
      error.code = code
      if (details !== undefined) error.details = details
      return error
    }

    /** The form control a Host refusal belongs to, when it identifies one. */
    function fieldForError(error) {
      const details = error && typeof error.details === 'object' ? error.details : null
      if (details && typeof details.field === 'string' && details.field !== '') return details.field
      switch (error?.code) {
        case 'name-invalid':
        case 'name-taken':
        case 'name-immutable':
          return 'name'
        case 'transport-invalid':
          return 'transport'
        case 'tool-loading-invalid':
          return 'toolLoading'
        case 'row-invalid':
        case 'row-key-missing':
        case 'row-key-reserved':
        case 'row-key-invalid':
        case 'row-key-duplicate':
        case 'row-value-invalid':
        case 'row-secret-missing':
        case 'row-secret-cleared':
          return 'rows'
        default:
          return null
      }
    }

    async function parseResponse(response) {
      let payload
      try {
        payload = await response.json()
      } catch {
        throw clientError('network', `HTTP ${response.status}`)
      }
      if (!response.ok || payload?.ok !== true) {
        const info = payload?.error
        throw clientError(info?.code ?? 'unknown', info?.message ?? `HTTP ${response.status}`, info?.details)
      }
      return payload
    }

    async function fetchSnapshot() {
      let response
      try {
        response = await fetch(STATE_PATH, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
      } catch (error) {
        throw clientError('network', error instanceof Error ? error.message : String(error))
      }
      const payload = await parseResponse(response)
      if (!payload.state || typeof payload.state !== 'object') {
        throw clientError('network', 'The status response was incomplete.')
      }
      return payload.state
    }

    async function postAction(body) {
      let response
      try {
        response = await fetch(ACTION_PATH, {
          method: 'POST',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        })
      } catch (error) {
        throw clientError('network', error instanceof Error ? error.message : String(error))
      }
      return await parseResponse(response)
    }

    function statusInfo(status, t) {
      const s = status && typeof status === 'object' ? status : {}
      switch (s.state) {
        case 'connected':
          return { tone: 'ok', label: t('statusConnected'), detail: t('toolCount', { count: Number(s.toolCount) || 0 }) }
        case 'connecting':
          if (Number(s.attempt) > 0) {
            return { tone: 'busy', spin: true, label: t('statusReconnectAttempt', { attempt: s.attempt }), detail: '' }
          }
          return { tone: 'busy', spin: true, label: t('statusConnecting'), detail: '' }
        case 'reconnecting': {
          let detail = typeof s.lastError === 'string' ? s.lastError : ''
          if (Number.isFinite(s.nextRetryAtMs)) {
            const seconds = Math.max(0, Math.ceil((s.nextRetryAtMs - Date.now()) / 1000))
            if (seconds > 0) {
              const retry = t('retryIn', { seconds })
              detail = detail === '' ? retry : `${retry} · ${detail}`
            }
          }
          return {
            tone: 'warn',
            spin: true,
            label: t('statusReconnecting', { attempt: s.attempt ?? '?', maxAttempts: s.maxAttempts ?? '?' }),
            detail,
          }
        }
        case 'disabled':
          return { tone: 'idle', label: t('statusDisabled'), detail: t('statusDisabledDetail') }
        case 'waiting-credentials':
          return { tone: 'warn', label: t('statusWaitingCredentials'), detail: s.lastError || t('waitCredentialsDetail') }
        case 'waiting-authorization': {
          const key = {
            missing: 'waitAuthDetail', expired: 'waitAuthExpired', binding: 'waitAuthBinding',
            rejected: 'waitAuthRejected', scope: 'waitAuthScope',
          }[s.reason]
          return { tone: 'warn', label: t('statusWaitingAuth'), detail: s.lastError || t(key ?? 'waitAuthDetail') }
        }
        case 'failed': {
          if (s.reason === 'load') {
            return { tone: 'error', label: t('statusLoadFailed'), detail: s.lastError || '' }
          }
          if (s.reason === 'cleanup') {
            const detail = s.result?.cleanupError || (s.result?.closeConfirmed === false ? t('statusUnclosedDetail') : '')
            return { tone: 'error', label: t('statusCleanupFailed'), detail }
          }
          const key = {
            'gave-up': 'statusGaveUp',
            'reconnect-disabled': 'statusReconnectDisabled',
            'unclosed-generation': 'statusUnclosed',
          }[s.reason]
          return { tone: 'error', label: t(key ?? 'statusFailed'), detail: s.lastError || '' }
        }
        case 'closed': {
          const detail = s.result?.cleanupError || (s.result?.closeConfirmed === false ? t('statusUnclosedDetail') : '')
          return { tone: detail === '' ? 'idle' : 'warn', label: t('statusClosed'), detail }
        }
        default:
          return { tone: 'idle', label: t('statusUnknown'), detail: '' }
      }
    }

    function needsAttention(status) {
      const state = status && typeof status === 'object' ? status.state : undefined
      return state === 'failed' || state === 'waiting-credentials' || state === 'waiting-authorization'
        || state === 'reconnecting' || state === 'closed'
    }

    function draftFromServer(server) {
      const fromRow = row => ({
        _id: nextRowId(),
        key: typeof row?.key === 'string' ? row.key : '',
        value: typeof row?.value === 'string' ? row.value : '',
        secret: row?.secret === true,
        ...(typeof row?.ref === 'string' ? { ref: row.ref } : {}),
      })
      return {
        name: server?.name ?? '',
        enabled: server ? server.enabled === true : true,
        transport: server?.transport === 'stdio' ? 'stdio' : 'streamable-http',
        url: server?.url ?? '',
        auth: server?.auth === 'token' ? 'token' : 'none',
        token: '',
        tokenStored: server?.auth === 'token',
        headers: Array.isArray(server?.headers) ? server.headers.map(fromRow) : [],
        command: server?.command ?? '',
        argsText: Array.isArray(server?.args) ? server.args.join('\n') : '',
        cwd: server?.cwd ?? '',
        env: Array.isArray(server?.env) ? server.env.map(fromRow) : [],
        toolLoading: server?.toolLoading === 'on-demand' ? 'on-demand' : 'eager',
        startupTimeoutMs: Number.isInteger(server?.startupTimeoutMs) ? String(server.startupTimeoutMs) : '',
        toolCallTimeoutMs: Number.isInteger(server?.toolCallTimeoutMs) ? String(server.toolCallTimeoutMs) : '',
      }
    }

    function payloadRows(rows) {
      return rows.map(row => ({
        key: row.key,
        value: row.value,
        secret: row.secret === true,
        // Keep the old reference when a stored secret row is unchecked so the
        // Host can refuse silently replacing it with an empty plain value.
        ...(typeof row.ref === 'string' ? { ref: row.ref } : {}),
      }))
    }

    function buildPayload(draft) {
      const http = draft.transport === 'streamable-http'
      return {
        name: draft.name.trim(),
        enabled: draft.enabled === true,
        transport: http ? 'streamable-http' : 'stdio',
        ...(http ? {
          url: draft.url.trim(),
          auth: draft.auth === 'token' ? 'token' : 'none',
          token: draft.auth === 'token' ? draft.token : '',
          headers: payloadRows(draft.headers),
        } : {
          command: draft.command.trim(),
          args: draft.argsText.split(/\r?\n/).map(arg => arg.trim()).filter(arg => arg !== ''),
          cwd: draft.cwd.trim(),
          env: payloadRows(draft.env),
        }),
        toolLoading: draft.toolLoading === 'on-demand' ? 'on-demand' : 'eager',
        startupTimeoutMs: draft.startupTimeoutMs.trim(),
        toolCallTimeoutMs: draft.toolCallTimeoutMs.trim(),
      }
    }

    /** Compact monochrome plug for the Settings navigation rail and empty state. */
    function McpServersIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true, focusable: 'false',
      },
      h('path', {
        d: 'M8.5 3.75v3.5M15.5 3.75v3.5',
        stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round',
      }),
      h('path', {
        d: 'M6.25 7.25h11.5v3.1a5.75 5.75 0 0 1-11.5 0v-3.1Z',
        stroke: 'currentColor', strokeWidth: 1.65, strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M12 16.1v2.15a2 2 0 0 0 2 2h1.4',
        stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round',
      }),
      h('circle', { cx: 17.5, cy: 20.25, r: 1.35, stroke: 'currentColor', strokeWidth: 1.5 }))
    }

    function Glyph({ size = 16, children }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        'aria-hidden': true, focusable: 'false',
      }, children)
    }

    function PlusIcon({ size = 16 }) {
      return h(Glyph, { size }, h('path', { d: 'M12 5v14M5 12h14', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }))
    }

    function RefreshIcon({ size = 16 }) {
      return h(Glyph, { size },
        h('path', { d: 'M19.5 8.5V4.75m0 0h-3.75m3.75 0-2.6 2.6a7.5 7.5 0 1 0 1.75 7.4', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function CheckCircleIcon({ size = 16 }) {
      return h(Glyph, { size },
        h('circle', { cx: 12, cy: 12, r: 8.5, stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'm8.2 12.2 2.5 2.5 5-5.3', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function AlertIcon({ size = 16 }) {
      return h(Glyph, { size },
        h('path', { d: 'M12 4.25 21 19.5H3L12 4.25Z', stroke: 'currentColor', strokeWidth: 1.65, strokeLinejoin: 'round' }),
        h('path', { d: 'M12 9.5v4.4', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' }),
        h('circle', { cx: 12, cy: 16.55, r: 0.95, fill: 'currentColor' }))
    }

    function InfoIcon({ size = 16 }) {
      return h(Glyph, { size },
        h('circle', { cx: 12, cy: 12, r: 8.5, stroke: 'currentColor', strokeWidth: 1.65 }),
        h('path', { d: 'M12 11v5', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' }),
        h('circle', { cx: 12, cy: 7.9, r: 1, fill: 'currentColor' }))
    }

    function CloseIcon({ size = 14 }) {
      return h(Glyph, { size }, h('path', { d: 'm6.5 6.5 11 11m0-11-11 11', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' }))
    }

    function ArrowLeftIcon({ size = 15 }) {
      return h(Glyph, { size }, h('path', { d: 'M19 12H5m6-6-6 6 6 6', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function ChevronRightIcon({ size = 14 }) {
      return h(Glyph, { size }, h('path', { d: 'm9 6 6 6-6 6', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function EyeIcon({ size = 15 }) {
      return h(Glyph, { size },
        h('path', { d: 'M2.75 12S6.2 6.25 12 6.25 21.25 12 21.25 12 17.8 17.75 12 17.75 2.75 12 2.75 12Z', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' }),
        h('circle', { cx: 12, cy: 12, r: 2.65, stroke: 'currentColor', strokeWidth: 1.6 }))
    }

    function EyeOffIcon({ size = 15 }) {
      return h(Glyph, { size },
        h('path', { d: 'M4.2 4.2l15.6 15.6M9.7 6.6c.74-.23 1.51-.35 2.3-.35 5.8 0 9.25 5.75 9.25 5.75a16.7 16.7 0 0 1-2.6 3.24M6.4 8A16.3 16.3 0 0 0 2.75 12S6.2 17.75 12 17.75c1.25 0 2.4-.27 3.44-.68', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M10.05 10.05a2.75 2.75 0 0 0 3.9 3.9', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }

    function PencilIcon({ size = 14 }) {
      return h(Glyph, { size },
        h('path', { d: 'm14.7 5.3 4 4M4.75 19.25l.85-4 9.6-9.6a1.4 1.4 0 0 1 2 0l1.15 1.15a1.4 1.4 0 0 1 0 2l-9.6 9.6-4 .85Z', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function TrashIcon({ size = 14 }) {
      return h(Glyph, { size },
        h('path', { d: 'M4.75 7.25h14.5M9.25 7.25V5.1h5.5v2.15M6.75 7.25l.8 11.1h8.9l.8-11.1M10.25 10.5v4.75m3.5-4.75v4.75', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function ActivityIcon({ size = 14 }) {
      return h(Glyph, { size }, h('path', { d: 'M3.25 12h4l2.4-6 4.7 12 2.4-6h4', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function RestartIcon({ size = 14 }) {
      return h(Glyph, { size }, h('path', { d: 'M19.25 12a7.25 7.25 0 1 1-2.1-5.1m.1-3.15v3.55h-3.55', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function StatusDot({ tone = 'idle', spin = false }) {
      return h('span', {
        className: 'dsh-mcp-dot',
        'data-tone': tone,
        'data-spin': spin ? 'true' : undefined,
        'aria-hidden': true,
      })
    }

    function Banner({ t, tone = 'info', children, onDismiss, id, focusRef }) {
      return h('div', {
        id,
        ref: focusRef,
        tabIndex: -1,
        className: 'dsh-mcp-banner',
        'data-tone': tone,
        role: tone === 'error' ? 'alert' : 'status',
        'aria-live': tone === 'error' ? 'assertive' : 'polite',
      },
      h('span', { className: 'dsh-mcp-banner-text' }, children),
      onDismiss === undefined ? null : h('button', {
        type: 'button',
        className: 'dsh-mcp-banner-close',
        'aria-label': t('dismiss'),
        title: t('dismiss'),
        onClick: onDismiss,
      }, h(CloseIcon, { size: 14 })))
    }

    function ToggleSwitch({ checked, onChange, disabled, label, labelledBy, describedBy }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        className: 'dsh-mcp-switch',
        'aria-checked': checked === true,
        'aria-label': label,
        'aria-labelledby': labelledBy,
        'aria-describedby': describedBy,
        disabled: disabled === true,
        onClick: () => { if (disabled !== true) onChange(!checked) },
      }, h('span', { className: 'dsh-mcp-thumb', 'aria-hidden': true }))
    }

    function RowsEditor({
      t, kind, rows, onChange, disabled, keyPlaceholder, valuePlaceholder,
      emptyText, addLabel, groupLabel, hintId, invalid, errorId,
    }) {
      const [shown, setShown] = useState(() => new Set())
      const describedBy = invalid === true && errorId
        ? `${hintId} ${errorId}`
        : hintId
      const toggleShown = id => {
        setShown(current => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }
      const update = (id, patch) => onChange(rows.map(row => (row._id === id ? { ...row, ...patch } : row)))
      return h('div', { className: 'dsh-mcp-rows' },
        rows.map((row, index) => {
          const visible = shown.has(row._id)
          const keyText = row.key.trim()
          const rowName = keyText === ''
            ? t('rowWithoutKey', { group: groupLabel, index: index + 1 })
            : t('rowWithKey', { group: groupLabel, index: index + 1, key: keyText })
          const placeholder = row.secret
            ? (row.ref ? t('secretStoredPlaceholder') : t('secretNewPlaceholder'))
            : (row.ref ? t('secretClearedPlaceholder') : valuePlaceholder)
          return h('div', { className: 'dsh-mcp-rowline', key: row._id },
            h('input', {
              className: 'dsh-mcp-input dsh-mcp-row-key',
              type: 'text',
              value: row.key,
              placeholder: keyPlaceholder,
              'aria-label': t('rowKeyAria', { group: groupLabel, index: index + 1 }),
              'aria-describedby': describedBy,
              'aria-invalid': invalid === true ? 'true' : undefined,
              spellCheck: false,
              autoComplete: 'off',
              disabled: disabled === true,
              onChange: event => update(row._id, { key: event.target.value }),
            }),
            h('div', { className: 'dsh-mcp-row-value' },
              h('input', {
                className: `dsh-mcp-input${row.secret ? ' dsh-mcp-has-reveal' : ''}`,
                type: row.secret && !visible ? 'password' : 'text',
                value: row.value,
                placeholder,
                'aria-label': t('rowValueAria', { group: groupLabel, index: index + 1 }),
                'aria-describedby': describedBy,
                'aria-invalid': invalid === true ? 'true' : undefined,
                spellCheck: false,
                autoComplete: 'off',
                disabled: disabled === true,
                onChange: event => update(row._id, { value: event.target.value }),
              }),
              row.secret ? h('button', {
                type: 'button',
                className: 'dsh-mcp-reveal',
                disabled: disabled === true,
                'aria-label': visible ? t('rowHideNamed', { name: rowName }) : t('rowShowNamed', { name: rowName }),
                title: visible ? t('rowHideNamed', { name: rowName }) : t('rowShowNamed', { name: rowName }),
                onClick: () => toggleShown(row._id),
              }, visible ? h(EyeOffIcon, { size: 15 }) : h(EyeIcon, { size: 15 })) : null),
            h('label', { className: 'dsh-mcp-secret-toggle', title: t('secretToggleTitle') },
              h('input', {
                type: 'checkbox',
                checked: row.secret === true,
                disabled: disabled === true,
                'aria-label': t('secretForRow', { name: rowName }),
                onChange: event => update(row._id, { secret: event.target.checked }),
              }),
              h('span', null, t('secretToggle'))),
            h('button', {
              type: 'button',
              className: 'dsh-mcp-icon-button dsh-mcp-icon-button-row',
              disabled: disabled === true,
              'aria-label': t('rowRemoveNamed', { name: rowName }),
              title: t('rowRemoveNamed', { name: rowName }),
              onClick: () => onChange(rows.filter(item => item._id !== row._id)),
            }, h(CloseIcon, { size: 14 })))
        }),
        rows.length === 0 ? h('p', { className: 'dsh-mcp-empty-rows' }, emptyText) : null,
        h('div', { className: 'dsh-mcp-rows-foot' },
          h('button', {
            type: 'button',
            className: 'dsh-mcp-add-row',
            disabled: disabled === true,
            onClick: () => onChange([...rows, makeEmptyRow()]),
          }, h(PlusIcon, { size: 13 }), h('span', null, addLabel))))
    }

    function RadioOption({ name, value, checked, onChange, disabled, title, desc }) {
      return h('label', {
        className: 'dsh-mcp-option',
        'data-checked': checked ? 'true' : 'false',
        'data-disabled': disabled ? 'true' : 'false',
      },
      h('input', {
        className: 'dsh-mcp-option-input',
        type: 'radio',
        name,
        value,
        checked,
        disabled,
        onChange: () => onChange(value),
      }),
      h('span', { className: 'dsh-mcp-radio-mark', 'aria-hidden': true }),
      h('span', { className: 'dsh-mcp-option-copy' },
        h('span', { className: 'dsh-mcp-option-title' }, title),
        desc ? h('span', { className: 'dsh-mcp-option-desc' }, desc) : null))
    }

    function ServerForm({ t, server, saving, deleting, readOnly, onSave, onDelete, onCancel }) {
      const baseId = useId()
      const [initial] = useState(() => {
        const value = draftFromServer(server)
        return { draft: value, key: JSON.stringify(buildPayload(value)) }
      })
      const [draft, setDraft] = useState(initial.draft)
      const [error, setError] = useState(null)
      const [confirmDelete, setConfirmDelete] = useState(false)
      const [revealToken, setRevealToken] = useState(false)
      const errorRef = useRef(null)
      const titleRef = useRef(null)
      const nameRef = useRef(null)
      const deleteButtonRef = useRef(null)
      const keepButtonRef = useRef(null)
      const restoreDeleteFocus = useRef(false)
      const editing = server !== undefined && server !== null
      const busy = saving === true || deleting === true
      const locked = busy || readOnly === true
      const dirty = JSON.stringify(buildPayload(draft)) !== initial.key
      const canSave = dirty && !busy && readOnly !== true
      const http = draft.transport === 'streamable-http'
      const invalidField = error === null ? null : fieldForError(error)

      // Move focus into the page that replaced the list, and announce failures.
      useEffect(() => {
        if (editing) titleRef.current?.focus()
        else nameRef.current?.focus()
      }, [])
      useEffect(() => {
        if (error !== null) errorRef.current?.focus()
      }, [error])
      // The destructive confirmation opens on its safe action and returns focus to Delete when dismissed.
      useEffect(() => {
        if (confirmDelete) {
          keepButtonRef.current?.focus()
        } else if (restoreDeleteFocus.current) {
          restoreDeleteFocus.current = false
          deleteButtonRef.current?.focus()
        }
      }, [confirmDelete])

      const describedBy = (hintId, field) => (
        invalidField === field && error !== null ? `${hintId} ${baseId}-error` : hintId
      )
      const invalid = field => (invalidField === field ? 'true' : undefined)

      const update = patch => {
        setDraft(current => ({ ...current, ...patch }))
        setError(null)
      }
      const updateRows = (field, rows) => {
        setDraft(current => ({ ...current, [field]: rows }))
        setError(null)
      }

      const nameId = `${baseId}-name`
      const nameHintId = `${baseId}-name-hint`
      const enabledLabelId = `${baseId}-enabled-label`
      const enabledHintId = `${baseId}-enabled-hint`
      const urlId = `${baseId}-url`
      const urlHintId = `${baseId}-url-hint`
      const tokenId = `${baseId}-token`
      const tokenHintId = `${baseId}-token-hint`
      const headersHintId = `${baseId}-headers-hint`
      const commandId = `${baseId}-command`
      const commandHintId = `${baseId}-command-hint`
      const argsId = `${baseId}-args`
      const argsHintId = `${baseId}-args-hint`
      const cwdId = `${baseId}-cwd`
      const cwdHintId = `${baseId}-cwd-hint`
      const envHintId = `${baseId}-env-hint`
      const toolLoadingId = `${baseId}-tool-loading`
      const toolLoadingHintId = `${baseId}-tool-loading-hint`
      const startupId = `${baseId}-startup-timeout`
      const startupHintId = `${baseId}-startup-hint`
      const toolCallId = `${baseId}-tool-call-timeout`
      const toolCallHintId = `${baseId}-tool-call-hint`

      const submit = async event => {
        event.preventDefault()
        if (!canSave) return
        setError(null)
        setConfirmDelete(false)
        try {
          await onSave(buildPayload(draft), editing ? server.name : undefined)
        } catch (failure) {
          setError(failure)
        }
      }

      const remove = async () => {
        if (!editing || busy || readOnly === true) return
        setError(null)
        setConfirmDelete(false)
        try {
          await onDelete(server.name)
        } catch (failure) {
          setError(failure)
        }
      }

      const namePreview = draft.name.trim() === '' ? '{name}' : draft.name.trim()

      const remoteFields = h(React.Fragment, null,
        h('div', { className: 'dsh-mcp-field' },
          h('label', { htmlFor: urlId, className: 'dsh-mcp-label' }, t('urlLabel')),
          h('input', {
            id: urlId,
            className: 'dsh-mcp-input',
            type: 'text',
            inputMode: 'url',
            value: draft.url,
            placeholder: t('urlPlaceholder'),
            spellCheck: false,
            autoComplete: 'off',
            'aria-describedby': describedBy(urlHintId, 'url'),
            'aria-invalid': invalid('url'),
            disabled: locked,
            onChange: event => update({ url: event.target.value }),
          }),
          h('p', { id: urlHintId, className: 'dsh-mcp-hint' }, t('urlHint'))),
        h('fieldset', { className: 'dsh-mcp-fieldset', 'aria-invalid': invalid('auth') },
          h('legend', { className: 'dsh-mcp-legend' }, t('authLabel')),
          h('div', { className: 'dsh-mcp-options dsh-mcp-options-compact' },
            h(RadioOption, {
              name: `${baseId}-auth`, value: 'none', checked: draft.auth !== 'token',
              onChange: value => update({ auth: value }), disabled: locked, title: t('authNone'),
            }),
            h(RadioOption, {
              name: `${baseId}-auth`, value: 'token', checked: draft.auth === 'token',
              onChange: value => update({ auth: value }), disabled: locked, title: t('authToken'),
            })),
          draft.auth === 'token' ? null : h('p', { className: 'dsh-mcp-hint' }, t('authNoneHint'))),
        draft.auth === 'token' ? h('div', { className: 'dsh-mcp-field' },
          h('div', { className: 'dsh-mcp-label-row' },
            h('label', { htmlFor: tokenId, className: 'dsh-mcp-label' }, t('tokenLabel')),
            draft.tokenStored ? h('span', { className: 'dsh-mcp-stored-badge' }, t('tokenStoredLabel')) : null),
          h('div', { className: 'dsh-mcp-row-value dsh-mcp-token-wrap' },
            h('input', {
              id: tokenId,
              className: 'dsh-mcp-input dsh-mcp-has-reveal',
              type: revealToken ? 'text' : 'password',
              value: draft.token,
              placeholder: draft.tokenStored ? t('tokenStoredPlaceholder') : t('tokenPlaceholder'),
              autoComplete: 'new-password',
              spellCheck: false,
              'aria-describedby': describedBy(tokenHintId, 'token'),
              'aria-invalid': invalid('token'),
              disabled: locked,
              onChange: event => update({ token: event.target.value }),
            }),
            h('button', {
              type: 'button',
              className: 'dsh-mcp-reveal',
              disabled: locked,
              'aria-label': revealToken ? t('tokenHide') : t('tokenShow'),
              title: revealToken ? t('tokenHide') : t('tokenShow'),
              onClick: () => setRevealToken(value => !value),
            }, revealToken ? h(EyeOffIcon, { size: 15 }) : h(EyeIcon, { size: 15 }))),
          h('p', { id: tokenHintId, className: 'dsh-mcp-hint' }, t('tokenHint'))) : null,
        h('div', { className: 'dsh-mcp-field dsh-mcp-field-grow' },
          h('span', { className: 'dsh-mcp-label' }, t('headersLabel')),
          h('p', { id: headersHintId, className: 'dsh-mcp-hint' }, t('headersHint')),
          h(RowsEditor, {
            t, kind: 'headers', rows: draft.headers, disabled: locked,
            onChange: rows => updateRows('headers', rows),
            keyPlaceholder: t('headerKeyPlaceholder'),
            valuePlaceholder: t('headerValuePlaceholder'),
            emptyText: t('headersEmpty'),
            addLabel: t('headersAdd'),
            groupLabel: t('headerRowGroup'),
            hintId: headersHintId,
            invalid: invalidField === 'headers',
            errorId: `${baseId}-error`,
          })))

      const stdioFields = h(React.Fragment, null,
        h('p', { className: 'dsh-mcp-callout', 'data-tone': 'warn' },
          h(AlertIcon, { size: 15 }),
          h('span', null, t('stdioWarning'))),
        h('div', { className: 'dsh-mcp-field' },
          h('label', { htmlFor: commandId, className: 'dsh-mcp-label' }, t('commandLabel')),
          h('input', {
            id: commandId,
            className: 'dsh-mcp-input',
            type: 'text',
            value: draft.command,
            placeholder: t('commandPlaceholder'),
            spellCheck: false,
            autoComplete: 'off',
            'aria-describedby': describedBy(commandHintId, 'command'),
            'aria-invalid': invalid('command'),
            disabled: locked,
            onChange: event => update({ command: event.target.value }),
          }),
          h('p', { id: commandHintId, className: 'dsh-mcp-hint' }, t('commandHint'))),
        h('div', { className: 'dsh-mcp-field' },
          h('label', { htmlFor: argsId, className: 'dsh-mcp-label' }, t('argsLabel')),
          h('textarea', {
            id: argsId,
            className: 'dsh-mcp-input',
            rows: 4,
            value: draft.argsText,
            placeholder: t('argsPlaceholder'),
            spellCheck: false,
            autoComplete: 'off',
            'aria-describedby': describedBy(argsHintId, 'args'),
            'aria-invalid': invalid('args'),
            disabled: locked,
            onChange: event => update({ argsText: event.target.value }),
          }),
          h('p', { id: argsHintId, className: 'dsh-mcp-hint' }, t('argsHint'))),
        h('div', { className: 'dsh-mcp-field' },
          h('label', { htmlFor: cwdId, className: 'dsh-mcp-label' }, t('cwdLabel')),
          h('input', {
            id: cwdId,
            className: 'dsh-mcp-input',
            type: 'text',
            value: draft.cwd,
            placeholder: t('cwdPlaceholder'),
            spellCheck: false,
            autoComplete: 'off',
            'aria-describedby': describedBy(cwdHintId, 'cwd'),
            'aria-invalid': invalid('cwd'),
            disabled: locked,
            onChange: event => update({ cwd: event.target.value }),
          }),
          h('p', { id: cwdHintId, className: 'dsh-mcp-hint' }, t('cwdHint'))),
        h('div', { className: 'dsh-mcp-field dsh-mcp-field-grow' },
          h('span', { className: 'dsh-mcp-label' }, t('envLabel')),
          h('p', { id: envHintId, className: 'dsh-mcp-hint' }, t('envHint')),
          h(RowsEditor, {
            t, kind: 'env', rows: draft.env, disabled: locked,
            onChange: rows => updateRows('env', rows),
            keyPlaceholder: t('envKeyPlaceholder'),
            valuePlaceholder: t('envValuePlaceholder'),
            emptyText: t('envEmpty'),
            addLabel: t('envAdd'),
            groupLabel: t('envRowGroup'),
            hintId: envHintId,
            invalid: invalidField === 'env',
            errorId: `${baseId}-error`,
          })))

      return h('form', {
        className: 'dsh-mcp-card dsh-mcp-form',
        noValidate: true,
        'aria-label': editing ? t('formEditTitle', { name: server.name }) : t('formAddTitle'),
        onSubmit: submit,
      },
      h('div', { className: 'dsh-mcp-form-head' },
        h('button', {
          type: 'button',
          className: 'dsh-mcp-button dsh-mcp-ghost dsh-mcp-small dsh-mcp-back',
          disabled: busy,
          onClick: onCancel,
        }, h(ArrowLeftIcon, { size: 14 }), h('span', null, t('back'))),
        h('h3', {
          ref: titleRef,
          tabIndex: -1,
          className: 'dsh-mcp-form-title',
        }, editing ? t('formEditTitle', { name: server.name }) : t('formAddTitle'))),
      h('div', { className: 'dsh-mcp-form-section' },
        h('div', { className: 'dsh-mcp-form-top' },
          h('div', { className: 'dsh-mcp-field' },
            h('label', { htmlFor: nameId, className: 'dsh-mcp-label' }, t('nameLabel')),
            h('input', {
              ref: nameRef,
              id: nameId,
              className: 'dsh-mcp-input',
              type: 'text',
              value: draft.name,
              placeholder: t('namePlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              'aria-describedby': describedBy(nameHintId, 'name'),
              'aria-invalid': invalid('name'),
              disabled: locked || editing,
              onChange: event => update({ name: event.target.value }),
            }),
            h('p', { id: nameHintId, className: 'dsh-mcp-hint' },
              editing ? t('nameFixedHint') : t('nameHint'),
              h('code', { className: 'dsh-mcp-code' }, t('toolPrefixPreview', { name: namePreview })))),
          h('div', { className: 'dsh-mcp-enable-box' },
            h('div', { className: 'dsh-mcp-copy' },
              h('span', { id: enabledLabelId, className: 'dsh-mcp-label' }, t('enabledLabel')),
              h('p', { id: enabledHintId, className: 'dsh-mcp-hint' }, t('enabledHint'))),
            h(ToggleSwitch, {
              checked: draft.enabled === true,
              onChange: value => update({ enabled: value }),
              disabled: locked,
              labelledBy: enabledLabelId,
              describedBy: enabledHintId,
            }))),
        h('fieldset', { className: 'dsh-mcp-fieldset', 'aria-invalid': invalid('transport') },
          h('legend', { className: 'dsh-mcp-legend' }, t('transportLabel')),
          h('div', { className: 'dsh-mcp-options' },
            h(RadioOption, {
              name: `${baseId}-transport`, value: 'streamable-http', checked: http,
              onChange: value => update({ transport: value }), disabled: locked,
              title: t('transportHttpTitle'), desc: t('transportHttpDesc'),
            }),
            h(RadioOption, {
              name: `${baseId}-transport`, value: 'stdio', checked: !http,
              onChange: value => update({ transport: value }), disabled: locked,
              title: t('transportStdioTitle'), desc: t('transportStdioDesc'),
            })))),
      h('div', { className: 'dsh-mcp-form-section' }, http ? remoteFields : stdioFields),
      h('div', { className: 'dsh-mcp-form-section' },
        h('details', { className: 'dsh-mcp-advanced' },
          h('summary', null,
            h('span', { className: 'dsh-mcp-chevron' }, h(ChevronRightIcon, { size: 14 })),
            t('advancedTitle')),
          h('p', { className: 'dsh-mcp-advanced-hint' }, t('advancedHint')),
          h('div', { className: 'dsh-mcp-advanced-body' },
            h('div', { className: 'dsh-mcp-field' },
              h('label', { htmlFor: toolLoadingId, className: 'dsh-mcp-label' }, t('toolLoadingLabel')),
              h('select', {
                id: toolLoadingId,
                className: 'dsh-mcp-input dsh-mcp-select',
                value: draft.toolLoading,
                disabled: locked,
                'aria-describedby': describedBy(toolLoadingHintId, 'toolLoading'),
                'aria-invalid': invalid('toolLoading'),
                onChange: event => update({ toolLoading: event.target.value }),
              },
              h('option', { value: 'eager' }, t('toolLoadingEager')),
              h('option', { value: 'on-demand' }, t('toolLoadingOnDemand'))),
              h('p', { id: toolLoadingHintId, className: 'dsh-mcp-hint' }, t('toolLoadingHint'))),
            h('div', { className: 'dsh-mcp-advanced-grid' },
              h('div', { className: 'dsh-mcp-field' },
                h('label', { htmlFor: startupId, className: 'dsh-mcp-label' }, t('startupTimeoutLabel')),
                h('input', {
                  id: startupId,
                  className: 'dsh-mcp-input',
                  type: 'text',
                  inputMode: 'numeric',
                  value: draft.startupTimeoutMs,
                  placeholder: '30000',
                  spellCheck: false,
                  autoComplete: 'off',
                  'aria-describedby': describedBy(startupHintId, 'startupTimeoutMs'),
                  'aria-invalid': invalid('startupTimeoutMs'),
                  disabled: locked,
                  onChange: event => update({ startupTimeoutMs: event.target.value }),
                }),
                h('p', { id: startupHintId, className: 'dsh-mcp-hint' }, t('startupTimeoutHint'))),
              h('div', { className: 'dsh-mcp-field' },
                h('label', { htmlFor: toolCallId, className: 'dsh-mcp-label' }, t('toolCallTimeoutLabel')),
                h('input', {
                  id: toolCallId,
                  className: 'dsh-mcp-input',
                  type: 'text',
                  inputMode: 'numeric',
                  value: draft.toolCallTimeoutMs,
                  placeholder: '60000',
                  spellCheck: false,
                  autoComplete: 'off',
                  'aria-describedby': describedBy(toolCallHintId, 'toolCallTimeoutMs'),
                  'aria-invalid': invalid('toolCallTimeoutMs'),
                  disabled: locked,
                  onChange: event => update({ toolCallTimeoutMs: event.target.value }),
                }),
                h('p', { id: toolCallHintId, className: 'dsh-mcp-hint' }, t('toolCallTimeoutHint'))))))),
      error ? h('div', { className: 'dsh-mcp-form-error' },
        h(Banner, { t, tone: 'error', id: `${baseId}-error`, focusRef: errorRef }, errorMessage(error, t))) : null,
      editing && readOnly !== true ? h('div', { className: 'dsh-mcp-danger' },
        confirmDelete ? h('div', {
          className: 'dsh-mcp-confirm',
          role: 'group',
          'aria-label': t('deleteConfirmTitle', { name: server.name }),
          onKeyDown: event => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            restoreDeleteFocus.current = true
            setConfirmDelete(false)
            setError(null)
          },
        },
        h('p', { className: 'dsh-mcp-confirm-title' }, t('deleteConfirmTitle', { name: server.name })),
        h('p', { className: 'dsh-mcp-confirm-body' }, t('deleteConfirmBody')),
        h('div', { className: 'dsh-mcp-confirm-actions' },
          h('button', {
            ref: keepButtonRef,
            type: 'button', className: 'dsh-mcp-button dsh-mcp-secondary dsh-mcp-small', disabled: busy,
            onClick: () => {
              restoreDeleteFocus.current = true
              setConfirmDelete(false)
              setError(null)
            },
          }, t('deleteCancel')),
          h('button', {
            type: 'button', className: 'dsh-mcp-button dsh-mcp-danger-solid dsh-mcp-small', disabled: busy,
            onClick: () => { void remove() },
          }, deleting === true ? t('deleting') : t('deleteConfirm')))) : h('button', {
          ref: deleteButtonRef,
          type: 'button',
          className: 'dsh-mcp-button dsh-mcp-danger-ghost dsh-mcp-small',
          disabled: busy,
          onClick: () => { setConfirmDelete(true); setError(null) },
        }, h(TrashIcon, { size: 14 }), h('span', null, t('delete')))) : null,
      h('div', { className: 'dsh-mcp-footer' },
        h('p', {
          className: 'dsh-mcp-feedback',
          'data-tone': dirty && error === null ? 'dirty' : undefined,
          role: 'status',
          'aria-live': 'polite',
        }, dirty && error === null ? t('unsaved') : ''),
        h('div', { className: 'dsh-mcp-actions' },
          h('button', {
            type: 'button', className: 'dsh-mcp-button dsh-mcp-secondary', disabled: busy, onClick: onCancel,
          }, h(ArrowLeftIcon, { size: 14 }), h('span', null, t('cancel'))),
          h('button', {
            type: 'submit', className: 'dsh-mcp-button dsh-mcp-primary', disabled: !canSave,
          }, saving === true ? t('saving') : t('save')))))
    }

    function ProbeResult({ t, state }) {
      if (!state) return null
      if (state.status === 'running') {
        return h('div', { className: 'dsh-mcp-probe', 'data-tone': 'busy', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'dsh-mcp-probe-icon' }, h('span', { className: 'dsh-mcp-spinner', 'aria-hidden': true })),
          h('div', { className: 'dsh-mcp-probe-body' },
            h('div', { className: 'dsh-mcp-probe-line' }, t('actionTesting'))))
      }
      if (state.status === 'passed') {
        const tools = Array.isArray(state.toolNames) ? state.toolNames : []
        const shown = tools.slice(0, 8)
        const more = tools.length - shown.length
        return h('div', { className: 'dsh-mcp-probe', 'data-tone': 'ok', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'dsh-mcp-probe-icon' }, h(CheckCircleIcon, { size: 15 })),
          h('div', { className: 'dsh-mcp-probe-body' },
            h('div', { className: 'dsh-mcp-probe-line' }, t(state.truncated ? 'probePassedTruncated' : 'probePassed', {
              count: tools.length, ms: Math.round(Number(state.durationMs) || 0),
            })),
            state.serverInfo && state.serverInfo.name
              ? h('div', { className: 'dsh-mcp-probe-meta' }, t('probeServer', {
                name: state.serverInfo.name, version: state.serverInfo.version ?? '',
              }))
              : null,
            shown.length > 0 ? h('div', { className: 'dsh-mcp-probe-tools' },
              h('span', null, t('probeToolsLabel')),
              shown.map(name => h('code', { className: 'dsh-mcp-tool-chip', key: name }, name)),
              more > 0 ? h('span', null, t('probeMore', { count: more })) : null) : null))
      }
      let line = state.message || t('error_unknown')
      if (state.stage === 'connect' || state.stage === 'list') {
        line = t(state.stage === 'connect' ? 'probeFailedConnect' : 'probeFailedList', { message: line })
      }
      return h('div', { className: 'dsh-mcp-probe', 'data-tone': 'error', role: 'alert' },
        h('span', { className: 'dsh-mcp-probe-icon' }, h(AlertIcon, { size: 15 })),
        h('div', { className: 'dsh-mcp-probe-body' },
          h('div', { className: 'dsh-mcp-probe-line' }, line)))
    }

    function ServerCard({ t, server, test, writable, pending, onToggle, onTest, onRestart, onEdit }) {
      const info = statusInfo(server.status, t)
      const testing = test?.status === 'running'
      const loadFailure = server.status?.state === 'failed' && server.status?.reason === 'load'
      const active = server.enabled === true && !loadFailure && server.status?.state !== 'disabled'
      const commandLine = [server.command ?? '', ...(Array.isArray(server.args) ? server.args : []).map(
        arg => (/\s/.test(arg) ? JSON.stringify(arg) : arg))].join(' ')
      const endpoint = server.transport === 'stdio' ? commandLine : (server.url ?? '')
      const locked = pending.toggle === true || pending.restart === true
      return h('article', { className: 'dsh-mcp-server', 'data-state': server.status?.state ?? 'unknown' },
        h('div', { className: 'dsh-mcp-server-main' },
          h('div', { className: 'dsh-mcp-server-info' },
            h('div', { className: 'dsh-mcp-server-titleline' },
              h('span', { className: 'dsh-mcp-server-name' }, server.name),
              h('span', { className: 'dsh-mcp-badge' }, server.transport === 'stdio' ? t('badgeStdio') : t('badgeHttp')),
              server.toolLoading === 'on-demand' ? h('span', { className: 'dsh-mcp-badge' }, t('badgeOnDemand')) : null),
            h('code', { className: 'dsh-mcp-endpoint', title: endpoint }, endpoint === '' ? '—' : endpoint),
            h('div', { className: 'dsh-mcp-status', 'data-tone': info.tone },
              h(StatusDot, { tone: info.tone, spin: info.spin === true }),
              h('span', { className: 'dsh-mcp-status-label' }, info.label),
              info.detail === '' ? null : h('span', { className: 'dsh-mcp-status-detail' }, info.detail))),
          h(ToggleSwitch, {
            checked: server.enabled === true,
            onChange: next => onToggle(server.name, next),
            disabled: writable !== true || pending.toggle === true || pending.restart === true,
            label: t('toggleServer', { name: server.name }),
          })),
        h('div', { className: 'dsh-mcp-server-actions' },
          active ? h('button', {
            type: 'button',
            className: 'dsh-mcp-button dsh-mcp-secondary dsh-mcp-small',
            disabled: testing || locked,
            onClick: () => onTest(server.name),
          },
          testing ? h('span', { className: 'dsh-mcp-spinner', 'aria-hidden': true }) : h(ActivityIcon, { size: 14 }),
          h('span', null, testing ? t('actionTesting') : t('actionTest'))) : null,
          active ? h('button', {
            type: 'button',
            className: 'dsh-mcp-button dsh-mcp-secondary dsh-mcp-small',
            disabled: testing || locked,
            onClick: () => onRestart(server.name),
          },
          pending.restart === true ? h('span', { className: 'dsh-mcp-spinner', 'aria-hidden': true }) : h(RestartIcon, { size: 14 }),
          h('span', null, pending.restart === true ? t('actionRestarting') : t('actionRestart'))) : null,
          h('button', {
            type: 'button',
            className: 'dsh-mcp-button dsh-mcp-ghost dsh-mcp-small',
            disabled: writable !== true || locked,
            onClick: () => onEdit(server.name),
          }, h(PencilIcon, { size: 14 }), h('span', null, t('actionEdit')))),
        h(ProbeResult, { t, state: test }))
    }

    function ExternalServers({ t, servers }) {
      const headingId = useId()
      return h('section', { className: 'dsh-mcp-external', 'aria-labelledby': headingId },
        h('div', null,
          h('h3', { id: headingId, className: 'dsh-mcp-external-title' }, t('externalTitle')),
          h('p', { className: 'dsh-mcp-external-hint' }, t('externalHint'))),
        h('div', { className: 'dsh-mcp-external-list' },
          servers.map(view => {
            const info = statusInfo(view.status, t)
            const text = info.detail === '' ? info.label : `${info.label} · ${info.detail}`
            return h('div', { className: 'dsh-mcp-external-row', key: view.name, 'data-tone': info.tone },
              h(StatusDot, { tone: info.tone, spin: info.spin === true }),
              h('span', { className: 'dsh-mcp-external-name' }, view.name),
              h('span', { className: 'dsh-mcp-badge' }, view.configured ? t('externalConfig') : t('externalPlugin')),
              h('span', { className: 'dsh-mcp-external-status' }, text))
          })))
    }

    function McpServersPage({ t }) {
      const [state, setState] = useState({ phase: 'loading', data: null, error: null })
      const [view, setView] = useState({ mode: 'list' })
      const [notice, setNotice] = useState(null)
      const [tests, setTests] = useState({})
      const [pending, setPending] = useState({})
      const seqRef = useRef(0)
      const testTokens = useRef(new Map())
      const titleRef = useRef(null)
      const noticeRef = useRef(null)
      const restoreListFocusRef = useRef(false)

      const applySnapshot = useCallback(data => {
        seqRef.current += 1
        setState({ phase: 'ready', data, error: null })
      }, [])

      const loadState = useCallback(async () => {
        const seq = ++seqRef.current
        try {
          const data = await fetchSnapshot()
          if (seq !== seqRef.current) return
          setState({ phase: 'ready', data, error: null })
        } catch (error) {
          if (seq !== seqRef.current) return
          setState(previous => ({
            phase: previous.data ? 'ready' : 'error',
            data: previous.data ?? null,
            error: error instanceof Error ? error.message : String(error),
          }))
        }
      }, [])

      useEffect(() => {
        let active = true
        const refresh = () => {
          if (!active) return
          if (typeof document !== 'undefined' && document.hidden) return
          void loadState()
        }
        refresh()
        const timer = setInterval(refresh, POLL_MS)
        const onFocus = () => refresh()
        const onVisibility = () => {
          if (typeof document !== 'undefined' && !document.hidden) refresh()
        }
        window.addEventListener('focus', onFocus)
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          active = false
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
          document.removeEventListener('visibilitychange', onVisibility)
          seqRef.current += 1
        }
      }, [loadState])

      useEffect(() => {
        if (!notice || notice.tone !== 'success') return undefined
        const current = notice
        const timer = setTimeout(() => {
          if (noticeRef.current && noticeRef.current.contains(document.activeElement)) {
            titleRef.current?.focus()
          }
          setNotice(value => (value === current ? null : value))
        }, 5000)
        return () => clearTimeout(timer)
      }, [notice])

      // A form unmounts when it returns to the list. Move focus to the new notice (or the page title).
      useEffect(() => {
        if (view.mode !== 'list' || !restoreListFocusRef.current) return
        restoreListFocusRef.current = false
        const target = noticeRef.current ?? titleRef.current
        target?.focus()
      }, [view.mode, notice])

      const clearTest = useCallback(name => {
        const next = (testTokens.current.get(name) ?? 0) + 1
        testTokens.current.set(name, next)
        setTests(current => {
          if (!(name in current)) return current
          const copy = { ...current }
          delete copy[name]
          return copy
        })
      }, [])

      const runPending = async (key, task) => {
        setPending(current => ({ ...current, [key]: true }))
        try {
          return await task()
        } finally {
          setPending(current => {
            if (!(key in current)) return current
            const next = { ...current }
            delete next[key]
            return next
          })
        }
      }

      const noticeForWarnings = (name, warnings, baseText, warningKey = 'warningCredentials') => {
        if (!Array.isArray(warnings) || warnings.length === 0) return { tone: 'success', text: baseText }
        const refs = warnings.map(item => item.ref ?? '').filter(Boolean).join(', ')
        return { tone: 'warn', text: t(warningKey, { name, refs }) }
      }

      const backToList = () => {
        restoreListFocusRef.current = true
        setView({ mode: 'list' })
      }

      const dismissNotice = () => {
        if (noticeRef.current && noticeRef.current.contains(document.activeElement)) {
          titleRef.current?.focus()
        }
        setNotice(null)
      }

      const openAdd = () => {
        if (state.data?.writable !== true) return
        setNotice(null)
        formSequence += 1
        setView({ mode: 'edit', name: null, key: `new-${formSequence}` })
      }

      const openEdit = name => {
        if (state.data?.writable !== true) return
        setNotice(null)
        formSequence += 1
        setView({ mode: 'edit', name, key: `edit-${name}-${formSequence}` })
      }

      const handleSave = async (draft, originalName) => {
        setNotice(null)
        setPending(current => ({ ...current, save: true }))
        try {
          const result = await postAction({
            action: 'save',
            server: draft,
            ...(originalName === undefined ? {} : { originalName }),
          })
          clearTest(draft.name)
          if (originalName !== undefined && originalName !== draft.name) clearTest(originalName)
          if (result.state) applySnapshot(result.state)
          restoreListFocusRef.current = true
          setView({ mode: 'list' })
          setNotice(noticeForWarnings(draft.name, result.warnings, t('saved')))
        } finally {
          setPending(current => {
            if (!('save' in current)) return current
            const next = { ...current }
            delete next.save
            return next
          })
        }
      }

      const handleDelete = async name => {
        setNotice(null)
        setPending(current => ({ ...current, delete: true }))
        try {
          const result = await postAction({ action: 'delete', name })
          clearTest(name)
          if (result.state) applySnapshot(result.state)
          restoreListFocusRef.current = true
          setView({ mode: 'list' })
          setNotice(noticeForWarnings(name, result.warnings, t('deleted', { name }), 'warningCredentialsDeleted'))
        } finally {
          setPending(current => {
            if (!('delete' in current)) return current
            const next = { ...current }
            delete next.delete
            return next
          })
        }
      }

      const handleToggle = async (name, enabled) => {
        setNotice(null)
        try {
          const result = await runPending(`toggle:${name}`, () => postAction({ action: 'toggle', name, enabled }))
          clearTest(name)
          if (result.state) applySnapshot(result.state)
          if (Array.isArray(result.warnings) && result.warnings.length > 0) {
            setNotice(noticeForWarnings(name, result.warnings, ''))
          }
        } catch (error) {
          setNotice({ tone: 'error', text: errorMessage(error, t) })
          void loadState()
        }
      }

      const handleRestart = async name => {
        setNotice(null)
        try {
          const result = await runPending(`restart:${name}`, () => postAction({ action: 'restart', name }))
          clearTest(name)
          if (result.state) applySnapshot(result.state)
          setNotice({ tone: 'success', text: t('restarted', { name }) })
        } catch (error) {
          setNotice({ tone: 'error', text: errorMessage(error, t) })
          void loadState()
        }
      }

      const handleTest = async name => {
        const token = (testTokens.current.get(name) ?? 0) + 1
        testTokens.current.set(name, token)
        setTests(current => ({ ...current, [name]: { status: 'running' } }))
        try {
          const result = await postAction({ action: 'test', name })
          if (testTokens.current.get(name) !== token) return
          if (result.state) applySnapshot(result.state)
          const probe = result.result
          if (probe?.ok === true) {
            const toolNames = Array.isArray(probe.toolNames) ? probe.toolNames : []
            setTests(current => {
              if (testTokens.current.get(name) !== token) return current
              return {
                ...current,
                [name]: {
                  status: 'passed',
                  toolNames,
                  truncated: probe.truncated === true,
                  durationMs: probe.durationMs,
                  serverInfo: probe.serverInfo,
                },
              }
            })
          } else {
            setTests(current => {
              if (testTokens.current.get(name) !== token) return current
              return {
                ...current,
                [name]: { status: 'failed', message: probe?.message || t('error_unknown'), stage: probe?.stage },
              }
            })
          }
        } catch (error) {
          if (testTokens.current.get(name) !== token) return
          setTests(current => {
            if (testTokens.current.get(name) !== token) return current
            return { ...current, [name]: { status: 'failed', message: errorMessage(error, t) } }
          })
        }
      }

      const data = state.data
      const servers = Array.isArray(data?.servers) ? data.servers : []
      const external = Array.isArray(data?.external) ? data.external : []
      const content = []

      if (data === null) {
        if (state.phase === 'error') {
          content.push(h('div', { className: 'dsh-mcp-card dsh-mcp-state-card', key: 'load-error' },
            h('div', { className: 'dsh-mcp-empty-art dsh-mcp-state-art-error', 'aria-hidden': true }, h(AlertIcon, { size: 26 })),
            h('p', { className: 'dsh-mcp-state-title' }, t('loadFailedTitle')),
            h('p', { className: 'dsh-mcp-state-text' }, t('loadFailedBody')),
            h('button', {
              type: 'button', className: 'dsh-mcp-button dsh-mcp-primary', onClick: () => { void loadState() },
            }, h(RefreshIcon, { size: 15 }), h('span', null, t('retry')))))
        } else {
          content.push(h('div', { className: 'dsh-mcp-card dsh-mcp-state-card', key: 'loading', role: 'status', 'aria-live': 'polite' },
            h('p', { className: 'dsh-mcp-state-note dsh-mcp-inline-loading' },
              h('span', { className: 'dsh-mcp-spinner', 'aria-hidden': true }), t('loading'))))
        }
      } else {
        if (data.writable !== true) content.push(h(Banner, { key: 'readonly', t, tone: 'info' }, t('readOnly')))
        if (state.error) content.push(h(Banner, { key: 'stale', t, tone: 'warn' }, t('stale')))

        if (view.mode === 'edit') {
          const editingServer = view.name && typeof view.name === 'string'
            ? servers.find(server => server.name === view.name)
            : undefined
          if (view.name && editingServer === undefined) {
            content.push(h('div', { className: 'dsh-mcp-card dsh-mcp-missing', key: 'missing' },
              h('p', { className: 'dsh-mcp-missing-text', role: 'status' }, t('formUnavailable')),
              h('button', {
                type: 'button', className: 'dsh-mcp-button dsh-mcp-secondary dsh-mcp-small', onClick: backToList,
              }, h(ArrowLeftIcon, { size: 14 }), h('span', null, t('back')))))
          } else {
            content.push(h(ServerForm, {
              key: view.key ?? view.name ?? 'new',
              t,
              server: view.name ? editingServer : null,
              saving: pending.save === true,
              deleting: pending.delete === true,
              readOnly: data.writable !== true,
              onSave: handleSave,
              onDelete: handleDelete,
              onCancel: backToList,
            }))
          }
        } else {
          if (notice) {
            content.push(h(Banner, {
              key: 'notice', t, tone: notice.tone, onDismiss: dismissNotice, focusRef: noticeRef,
            }, notice.text))
          }
          const connectedCount = servers.filter(server => server.status?.state === 'connected').length
          const attentionCount = servers.filter(server => needsAttention(server.status)).length
          if (servers.length > 0) {
            content.push(h('div', { className: 'dsh-mcp-toolbar', key: 'toolbar' },
              h('div', { className: 'dsh-mcp-summary' },
                h('span', { className: 'dsh-mcp-summary-item' }, t('countTotal', { count: servers.length })),
                h('span', { className: 'dsh-mcp-summary-item' }, h(StatusDot, { tone: 'ok' }), t('countConnected', { count: connectedCount })),
                attentionCount > 0
                  ? h('span', { className: 'dsh-mcp-summary-item' }, h(StatusDot, { tone: 'warn' }), t('countAttention', { count: attentionCount }))
                  : null),
              h('button', {
                type: 'button', className: 'dsh-mcp-button dsh-mcp-ghost dsh-mcp-small', onClick: () => { void loadState() },
              }, h(RefreshIcon, { size: 14 }), h('span', null, t('refresh')))))
          }
          if (servers.length === 0) {
            content.push(h('div', { className: 'dsh-mcp-card dsh-mcp-empty', key: 'empty' },
              h('div', { className: 'dsh-mcp-empty-art', 'aria-hidden': true }, h(McpServersIcon, { size: 30 })),
              h('p', { className: 'dsh-mcp-empty-title' }, t('emptyTitle')),
              h('p', { className: 'dsh-mcp-empty-text' }, t('emptyBody')),
              data.writable === true ? h('button', {
                type: 'button', className: 'dsh-mcp-button dsh-mcp-primary', onClick: openAdd,
              }, h(PlusIcon, { size: 15 }), h('span', null, t('emptyCta'))) : null))
          } else {
            content.push(h('div', {
              className: 'dsh-mcp-list', key: 'list', role: 'list', 'aria-label': t('listAria'),
            }, servers.map(server => h('div', { role: 'listitem', key: server.name },
              h(ServerCard, {
                t,
                server,
                test: tests[server.name],
                writable: data.writable === true,
                pending: {
                  toggle: pending[`toggle:${server.name}`] === true,
                  restart: pending[`restart:${server.name}`] === true,
                },
                onToggle: handleToggle,
                onTest: handleTest,
                onRestart: handleRestart,
                onEdit: openEdit,
              })))))
          }
          if (external.length > 0) content.push(h(ExternalServers, { key: 'external', t, servers: external }))
        }
      }

      return h('div', { className: 'dsh-mcp-root' },
        h('style', null, CSS),
        h('header', { className: 'dsh-mcp-header' },
          h('div', { className: 'dsh-mcp-header-row' },
            h('div', { className: 'dsh-mcp-header-copy' },
              h('h2', { ref: titleRef, tabIndex: -1, className: 'dsh-mcp-title' }, t('title'))),
            view.mode === 'list' && data !== null
              ? h('button', {
                type: 'button',
                className: 'dsh-mcp-button dsh-mcp-primary',
                disabled: data.writable !== true || pending.save === true || pending.delete === true,
                onClick: openAdd,
              }, h(PlusIcon, { size: 15 }), h('span', null, t('add')))
              : null),
          h('p', { className: 'dsh-mcp-description' }, t('subtitle'))),
        ...content)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-mcp-manager: dictionaries')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'mcp-servers',
          order: 25,
          label: () => t('title'),
          locale: NS,
        }, ({ t: translate }) => h(McpServersPage, { t: translate })))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'mcp-servers',
        }, McpServersIcon))
      },
    }
  },
})
