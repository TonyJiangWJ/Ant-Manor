let singletonRequire = require('./SingletonRequirer.js')(runtime, this)
let FileUtils = singletonRequire('FileUtils')
let commonFunctions = singletonRequire('CommonFunction')
let processShare = singletonRequire('ProcessShare')
let floatyInstance = singletonRequire('FloatyUtil')
let { changeAccount, inspectMainAccountAvatar } = require('../lib/AlipayAccountManage.js')

module.exports = function (BaseHandler, postMessageToWebView) {
  let manorAiBridgeConfig = require('../config.js')(runtime, global).config
  let manorAiBridgeRules = require('./AIRequestConfig.js')
  function manorAiBridgeReply (callbackId, action) {
    try {
      postMessageToWebView({ callbackId: callbackId, data: { success: true, data: action() } })
    } catch (bridgeError) {
      postMessageToWebView({
        callbackId: callbackId,
        data: {
          success: false,
          error: {
            code: bridgeError.code || 'AI_STORAGE_ERROR',
            message: bridgeError.code ? bridgeError.message : 'AI 配置操作失败，请重新加载',
            fieldErrors: bridgeError.fieldErrors || {}
          }
        }
      })
    }
  }
  BaseHandler.loadAIRequestConfig = (data, callbackId) => manorAiBridgeReply(callbackId, () => {
    return manorAiBridgeRules.toPublicView(manorAiBridgeConfig.loadAIRequestConfig())
  })
  BaseHandler.saveAIRequestConfig = (data, callbackId) => manorAiBridgeReply(callbackId, () => {
    let savedRecord = manorAiBridgeConfig.saveAIRequestConfig(data)
    // 通知失败不改变已经完成的保存；请求时重新读取配置。
    try {
      processShare.setBufferSize(2048 * 1024)
        .postInfo(JSON.stringify({ ai_request_config: savedRecord.revision }), '.configShare')
    } catch (notifyError) {
      console.warn('AI 配置已保存，广播失败；请求时会重新读取')
    }
    return manorAiBridgeRules.toPublicView(savedRecord)
  })
  BaseHandler.revealAIRequestApiKey = (data, callbackId) => manorAiBridgeReply(callbackId, () => {
    let record = manorAiBridgeConfig.loadAIRequestConfig()
    if (!data || data.expectedRevision !== record.revision) {
      throw manorAiBridgeRules.error('', '配置已变更，请重新加载', 'AI_CONFIG_CONFLICT')
    }
    return { apiKey: record.apiKey }
  })
  // 每个 handler 独占诊断槽位；惰性加载，不影响原有配置入口。
  let manorAiDiagnostics = null
  function manorAiDiagnosticDispatch(kind, data, callbackId) {
    try {
      if (!manorAiDiagnostics) {
        manorAiDiagnostics = require('./AIServiceDiagnostics.js').create({
          loadConfig: function () { return manorAiBridgeConfig.loadAIRequestConfig() },
          postMessage: postMessageToWebView
        })
      }
      if (kind === 'cancel') manorAiDiagnostics.cancel(data, callbackId)
      else manorAiDiagnostics.run(kind, data, callbackId)
    } catch (ignoredDiagnosticError) {
      postMessageToWebView({ callbackId: callbackId, data: { success: false, error: {
        operationId: data && typeof data.operationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(data.operationId) ? data.operationId : '',
        code: 'AI_DIAGNOSTIC_UNAVAILABLE', message: '原生诊断不可用，请稍后重试', elapsedMs: 0
      } } })
    }
  }
  BaseHandler.listAIRequestModels = (data, callbackId) => manorAiDiagnosticDispatch('models', data, callbackId)
  BaseHandler.testAIRequestConfig = (data, callbackId) => manorAiDiagnosticDispatch('test', data, callbackId)
  BaseHandler.cancelAIRequestDiagnostic = (data, callbackId) => manorAiDiagnosticDispatch('cancel', data, callbackId)
  // Agent 独占来源与操作槽，不读取答题或其他角色的凭据。
  let manorAgentDiagnostics = null
  function manorAgentDiagnosticDispatch(kind, data, callbackId) {
    try {
      if (!manorAgentDiagnostics) manorAgentDiagnostics = require('./agent/model/ConfigDiagnostics.js').create({
        loadSettings: function () { return manorAiBridgeConfig.loadAgentSettings() },
        postMessage: postMessageToWebView
      })
      if (kind === 'load') manorAgentDiagnostics.load(data, callbackId)
      else if (kind === 'cancel') manorAgentDiagnostics.cancel(data, callbackId)
      else manorAgentDiagnostics.run(kind, data, callbackId)
    } catch (ignoredAgentDiagnostic) {
      postMessageToWebView({ callbackId: callbackId, data: { success: false, error: {
        operationId: data && typeof data.operationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(data.operationId) ? data.operationId : '',
        role: data && (data.role === 'brain' || data.role === 'vision') ? data.role : '',
        code: 'AGENT_DIAGNOSTIC_UNAVAILABLE', message: '原生诊断不可用，请重新加载', elapsedMs: 0
      } } })
    }
  }
  BaseHandler.loadAgentModelConfigMetadata = (data, callbackId) => manorAgentDiagnosticDispatch('load', data, callbackId)
  BaseHandler.listAgentModelModels = (data, callbackId) => manorAgentDiagnosticDispatch('models', data, callbackId)
  BaseHandler.testAgentModelConfig = (data, callbackId) => manorAgentDiagnosticDispatch('test', data, callbackId)
  BaseHandler.cancelAgentModelDiagnostic = (data, callbackId) => manorAgentDiagnosticDispatch('cancel', data, callbackId)
  // 扩展方法 
  BaseHandler.showRealtimeVisualConfig = () => {
    // 不在ui线程启动的话会丢失线程上下文，导致执行异常
    ui.run(function () {
      let source = FileUtils.getCurrentWorkPath() + '/test/全局悬浮窗显示-音量上键关闭.js'
      engines.execScriptFile(source, { path: source.substring(0, source.lastIndexOf('/')) })
    })
  }

  BaseHandler.colorRegionConfigChanged = (data) => {
    let newVal = undefined
    let changedConfig = {}
    let changed = false
    Object.keys(data).forEach(key => {
      newVal = data[key]
      if (typeof config[key] !== 'undefined' && typeof newVal !== 'undefined' && newVal !== config[key]) {
        changedConfig[key] = newVal
        changed = true
      }
    })
    if (!changed) {
      return
    }
    processShare
      // 设置缓冲区大小为4kB
      .setBufferSize(4 * 1024)
      .postInfo(JSON.stringify(changedConfig), '.region_config_share')
  }
  BaseHandler.showRealtimeVisualConfigVillage = () => {
    // 不在ui线程启动的话会丢失线程上下文，导致执行异常
    ui.run(function () {
      let source = FileUtils.getCurrentWorkPath() + '/test/蚂蚁新村悬浮窗显示-音量上键关闭.js'
      engines.execScriptFile(source, { path: source.substring(0, source.lastIndexOf('/')) })
    })
  }
  BaseHandler.villageConfigChanged = (data) => {
    let newVal = undefined
    let changedConfig = { village_config: {} }
    let changed = false
    Object.keys(data).forEach(key => {
      newVal = data[key]
      if (typeof config.village_config[key] !== 'undefined' && typeof newVal !== 'undefined' && newVal !== config.village_config[key]) {
        changedConfig.village_config[key] = newVal
        changed = true
      }
    })
    if (!changed) {
      return
    }
    processShare
      // 设置缓冲区大小为4kB
      .setBufferSize(4 * 1024)
      .postInfo(JSON.stringify(changedConfig), '.region_config_share')
  }

  BaseHandler.changeAlipayAccount = (data, callbackId) => {
    threads.start(function () {
      changeAccount(data.account, null, true)
      floatyInstance.close()
      commonFunctions.minimize()
    })
  }

  BaseHandler.getAvatar = (data, callbackId) => {
    inspectMainAccountAvatar()
    postMessageToWebView({ callbackId: callbackId, data: {} })
  }
  return BaseHandler
}