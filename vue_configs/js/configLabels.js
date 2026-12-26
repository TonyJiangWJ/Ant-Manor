const CONFIG_LABELS = {
  ai: {
    ai_request_config: 'AI 服务配置',
    provider: '提供商标识',
    baseUrl: 'API 根地址',
    model: '模型 ID',
    authMode: '认证方式',
    apiKey: 'API Key',
    allowHttp: '允许 HTTP 明文传输',
    timeoutSeconds: '请求超时',
    retryCount: '重试次数',
    temperature: 'Temperature',
    maxTokens: 'Max Tokens',
  },
  agent: {
    agent_settings: 'Agent 配置',
  },
  about: {
    version: '版本',
    qq_group: 'QQ交流群',
  },
}

const PAGES = Object.keys(CONFIG_LABELS)

function getLabelByConfigKey(key) {
  for (let page of PAGES) {
    if (CONFIG_LABELS[page][key]) {
      return CONFIG_LABELS[page][key]
    }
  }
  return key
}

/**
 * getLabelByConfigKey 简化写法
 * @param {String} key 
 * @returns 
 */
function $t(key) {
  return getLabelByConfigKey(key)
}