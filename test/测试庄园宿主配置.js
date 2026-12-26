// Auto.js 宿主测试，不是 Node 测试；不会启动庄园、设备动作或模型请求。
// 从项目根运行：engines.execScriptFile(files.path('./test/测试庄园宿主配置.js'), { path: files.cwd() })
// 完整加载 config_ex / 两个 Bridge 工厂；仅注入配置身份、项目外围功能及广播。
// AES、Android ID、storages、Java 文件锁均使用真实宿主实现，不替换为内存密文。
// 回读是同 engine 重构配置；跨 engine 竞争、真实 ProcessShare、进程重启不在本脚本覆盖范围。
;(function manorFoundationHostSuite () {
  var mfHostCases = []
  var mfHostRoot = null
  var mfHostStorageName = 'manor_foundation_test_' + Date.now() + '_' + Math.floor(Math.random() * 1000000000)
  var mfHostStore = null
  var mfHostLockFile = null
  var mfHostConfig = null
  var mfHostConfigReady = false
  var mfHostSetupStage = 'find_root'
  var mfHostDefaults = null
  var mfHostRules = null
  var mfHostSettings = null
  var mfHostMakeConfig = null
  var mfHostBridge = null
  var mfHostReplies = []
  var mfHostBroadcasts = []
  var mfHostNotifyFails = false
  var mfHostLoadFails = false
  var mfHostCallbackSequence = 0
  var mfHostSecrets = ['host-synthetic-ai-one', 'host-synthetic-ai-two', 'host-synthetic-brain-one',
    'host-synthetic-brain-two', 'host-synthetic-vision-one', 'host-synthetic-vision-two']
  var mfHostPrivateError = 'host-private-error-sentinel'
  var mfHostReasonCodes = ['AI_CONFIG_CONFLICT', 'AI_CONFIG_INVALID', 'AI_STORAGE_ERROR', 'AI_CONFIG_BUSY',
    'AGENT_SETTINGS_INVALID', 'AGENT_SETTINGS_STORAGE_ERROR']

  function mfHostAssert (condition, reason) {
    if (!condition) {
      var failure = new Error('host assertion')
      failure.mfHostReason = reason
      throw failure
    }
  }
  function mfHostSetupDiagnostic (failure) {
    // 仅初始化阶段识别预设宿主绑定错误；不输出原始 message/stack、Android ID 或配置。
    // 不泛化截断/脱敏原文：未匹配的异常一律只报告固定类型。
    var diagnostic = 'UNCLASSIFIED_INITIALIZATION_ERROR'
    if (!failure) return diagnostic
    if (['ReferenceError', 'TypeError', 'SyntaxError'].indexOf(failure.name) >= 0) diagnostic = failure.name
    if (typeof failure.message !== 'string') return diagnostic
    ;['com', 'device', 'engines', 'files', 'java', 'context', 'sleep', 'runtime', 'global'].some(function (binding) {
      var missing = new RegExp('^(?:ReferenceError: )?(?:"' + binding + '" is not defined\\.?|' + binding + ' is not defined\\.?)$')
      if (!missing.test(failure.message)) return false
      diagnostic = 'MISSING_HOST_BINDING_' + binding.toUpperCase()
      return true
    })
    return diagnostic
  }
  function mfHostCase (name, action) {
    var isSetup = name === 'host_setup_isolated_config'
    var needsConfig = /^(ai_|whole_project_|project_bridge_|agent_)/.test(name)
    try {
      if (needsConfig) mfHostAssert(mfHostConfigReady, 'CONFIG_NOT_READY')
      action()
      mfHostCases.push({ case: name, status: 'pass' })
    } catch (failure) {
      var safeReason = 'UNEXPECTED_HOST_ERROR'
      if (failure && failure.mfHostReason) safeReason = failure.mfHostReason
      else if (failure && mfHostReasonCodes.indexOf(failure.code) >= 0) safeReason = failure.code
      var result = { case: name, status: 'fail', reason: safeReason }
      if (isSetup) {
        result.stage = mfHostSetupStage
        result.diagnostic = mfHostSetupDiagnostic(failure)
      }
      mfHostCases.push(result)
    }
  }
  function mfHostClone (value) { return JSON.parse(JSON.stringify(value)) }
  function mfHostNoSecrets (value) {
    var text = typeof value === 'string' ? value : JSON.stringify(value)
    return mfHostSecrets.every(function (secret) { return text.indexOf(secret) < 0 }) &&
      text.indexOf(mfHostPrivateError) < 0
  }
  function mfHostBlocked () {
    mfHostAssert(false, 'UNEXPECTED_PROJECT_OPERATION')
  }
  function mfHostFindRoot () {
    // 从实际部署脚本路径定位，不硬编码开发机目录，也不依赖调用者 cwd 必须为根。
    var source = String(engines.myEngine().getSource())
    var candidate = source.charAt(0) === '/' ? String(new java.io.File(source).getParent()) : files.cwd()
    while (candidate) {
      if (files.exists(candidate + '/config_ex.js') && files.exists(candidate + '/lib/ProjectBridgeHandler.js') &&
        files.exists(candidate + '/main.js')) return candidate
      var parent = String(new java.io.File(candidate).getParent())
      if (!parent || parent === candidate) break
      candidate = parent
    }
    mfHostAssert(false, 'DEPLOYMENT_ROOT_NOT_FOUND')
  }
  function mfHostNativeRequire (relativePath) {
    return require(mfHostRoot + '/' + relativePath)
  }
  function mfHostLoadWholeModule (relativePath, injectedRequire, injectedStorages) {
    // Auto.js 的 Function/CommonJS 包装，不用 Node vm，不提取方法片段、不修改源文件。
    // 每份源码拥有独立函数作用域，避免多个宿主 require 的顶层绑定碰撞。
    var localModule = { exports: {} }
    var quietConsole = {
      log: function () {}, info: function () {}, verbose: function () {},
      warn: function () {}, error: function () {}
    }
    var localStorages = injectedStorages || storages
    // Auto.js 的 Function 全局环境不保证继承脚本宿主绑定。config_ex 在模块
    // 顶层读取 com/device，工厂读取 engines/device/java/context/sleep；显式传入
    // 真实宿主能力，不能指望 global={} 或 Function 默认 this 帮忙解析它们。
    // global 和顶层 this 使用同一局部 scope，不污染真实脚本全局/单例缓存。
    var localScope = {
      runtime: runtime, com: com, device: device, engines: engines, files: files,
      java: java, context: context, sleep: sleep, storages: localStorages, console: quietConsole
    }
    localScope.global = localScope
    var source = files.read(mfHostRoot + '/' + relativePath)
    var evaluate = new Function('require', 'module', 'exports', 'runtime', 'global', 'storages', 'console',
      'com', 'device', 'engines', 'files', 'java', 'context', 'sleep',
      source + '\n;return module.exports;')
    return evaluate.call(localScope, injectedRequire, localModule, localModule.exports, runtime, localScope,
      localStorages, quietConsole, com, device, engines, files, java, context, sleep)
  }
  function mfHostExpectAIRejected (input, expectedCode) {
    var before = mfHostConfig.loadAIRequestConfig()
    var rejected = false
    try { mfHostConfig.saveAIRequestConfig(input) } catch (failure) {
      rejected = true
      mfHostAssert(failure.code === expectedCode, 'WRONG_REJECTION_CODE')
    }
    mfHostAssert(rejected, 'SAVE_NOT_REJECTED')
    mfHostAssert(JSON.stringify(mfHostConfig.loadAIRequestConfig()) === JSON.stringify(before), 'REJECTED_SAVE_CHANGED_RECORD')
  }
  function mfHostCallBridge (method, input) {
    var callbackId = 'foundation_callback_' + (++mfHostCallbackSequence)
    mfHostReplies.length = 0
    mfHostAssert(mfHostBridge && typeof mfHostBridge[method] === 'function', 'BRIDGE_METHOD_MISSING')
    mfHostBridge[method](input || {}, callbackId)
    mfHostAssert(mfHostReplies.length === 1 && mfHostReplies[0].callbackId === callbackId, 'BRIDGE_CALLBACK_MISMATCH')
    return mfHostReplies.pop().data
  }
  function mfHostSaveAgent (settings) {
    var response = mfHostCallBridge('saveConfigs', { agent_settings: settings })
    mfHostAssert(response.success === true, 'AGENT_BRIDGE_SAVE_FAILED')
    mfHostAssert(mfHostNoSecrets(response), 'AGENT_SAVE_RESPONSE_LEAK')
    return mfHostConfig.loadAgentSettings()
  }
  function mfHostRawHasNoSecrets () {
    var storage = storages.create(mfHostStorageName)
    var rawText = JSON.stringify({
      ai_request_config: storage.get('ai_request_config'),
      agent_settings: storage.get('agent_settings')
    })
    mfHostAssert(mfHostNoSecrets(rawText), 'STORAGE_RAW_SECRET_LEAK')
    mfHostAssert(typeof storage.get('ai_request_config') === 'string' &&
      storage.get('ai_request_config').indexOf('AI_REQUEST_V1:') === 0, 'AI_CIPHERTEXT_MARKER_MISSING')
    if (storage.contains('agent_settings')) {
      mfHostAssert(typeof storage.get('agent_settings') === 'string' &&
        storage.get('agent_settings').indexOf('AGENT_SETTINGS_V1:') === 0, 'AGENT_CIPHERTEXT_MARKER_MISSING')
    }
  }

  try {
    mfHostCase('host_setup_isolated_config', function () {
      mfHostRoot = mfHostFindRoot()
      mfHostSetupStage = 'check_host'
      mfHostAssert(typeof java !== 'undefined' && typeof context !== 'undefined', 'AUTOJS_HOST_REQUIRED')
      mfHostSetupStage = 'create_storage'
      mfHostStore = storages.create(mfHostStorageName)
      mfHostAssert(!mfHostStore.contains('ai_request_config') && !mfHostStore.contains('agent_settings'), 'NAMESPACE_NOT_EMPTY')
      mfHostSetupStage = 'create_lock_path'
      mfHostLockFile = new java.io.File(context.getFilesDir(), mfHostStorageName + '.ai-request.lock')
      mfHostSetupStage = 'load_ai_rules'
      mfHostRules = mfHostNativeRequire('lib/AIRequestConfig.js')
      mfHostSetupStage = 'load_agent_settings'
      mfHostSettings = mfHostNativeRequire('lib/agent/Settings.js')
      mfHostSetupStage = 'resolve_defaults'
      mfHostDefaults = { ai_request_config: mfHostRules.getDefaults(), agent_settings: mfHostSettings.resolve() }
      // config_ex 自动登记 PUB_INFO_STORAGE。仅该元数据登记使用局部 mock，
      // 不污染真实全项目注册表；目标存储仍完全为宿主 storages。
      var isolatedMetadata = []
      var storageBoundary = { create: function (name) {
        if (name === mfHostStorageName) return storages.create(name)
        if (name === 'PUB_INFO_STORAGE') return {
          get: function () { return isolatedMetadata.slice() },
          put: function (key, value) { isolatedMetadata = value.slice() }
        }
        mfHostAssert(false, 'NON_TEST_STORAGE_ACCESS_BLOCKED')
      } }
      mfHostSetupStage = 'evaluate_config_module'
      var configFactory = mfHostLoadWholeModule('config_ex.js', function (name) {
        if (name === './lib/AIRequestConfig.js') return mfHostRules
        if (name === './lib/agent/Settings.js') return mfHostSettings
        if (name === './lib/AesUtil.js') return mfHostNativeRequire('lib/AesUtil.js')
        mfHostAssert(false, 'UNEXPECTED_CONFIG_DEPENDENCY')
      }, storageBoundary)
      mfHostMakeConfig = function () {
        return configFactory(mfHostClone(mfHostDefaults), {
          CONFIG_STORAGE_NAME: mfHostStorageName,
          PROJECT_NAME: 'foundation host test',
          securityFields: ['ai_request_config', 'agent_settings']
        })
      }
      mfHostSetupStage = 'construct_config'
      mfHostConfig = mfHostMakeConfig()
      mfHostSetupStage = 'check_disabled_default'
      mfHostAssert(mfHostConfig.agent_settings.enabled === false, 'AGENT_NOT_DISABLED_BY_DEFAULT')
      mfHostSetupStage = 'read_initial_ai_record'
      mfHostAssert(mfHostConfig.loadAIRequestConfig().revision === 0, 'INITIAL_REVISION_NOT_ZERO')
      mfHostConfigReady = true
      mfHostSetupStage = 'ready'
    })
    mfHostCase('ai_save_load_and_public_projection', function () {
      var saved = mfHostConfig.saveAIRequestConfig({
        expectedRevision: 0, config: { baseUrl: 'https://example.test/v1', model: 'host-synthetic-model' },
        apiKeyAction: 'replace', apiKey: mfHostSecrets[0], credentialConfirmed: true
      })
      var loaded = mfHostConfig.loadAIRequestConfig()
      mfHostAssert(saved.revision === 1 && loaded.apiKey === mfHostSecrets[0], 'AI_SAVE_LOAD_MISMATCH')
      var projected = mfHostRules.toPublicView(loaded)
      mfHostAssert(projected.ready && projected.hasApiKey && projected.revision === 1 && projected.metadata &&
        !Object.prototype.hasOwnProperty.call(projected.config, 'apiKey') && mfHostNoSecrets(projected), 'AI_PUBLIC_PROJECTION_INVALID')
    })
    mfHostCase('ai_revision_conflict_and_destination_rejection', function () {
      var revision = mfHostConfig.loadAIRequestConfig().revision
      mfHostExpectAIRejected({ expectedRevision: revision - 1, apiKeyAction: 'keep' }, 'AI_CONFIG_CONFLICT')
      mfHostExpectAIRejected({ expectedRevision: revision, config: { baseUrl: 'https://example.test/other' },
        apiKeyAction: 'keep' }, 'AI_CONFIG_INVALID')
      mfHostExpectAIRejected({ expectedRevision: revision, apiKeyAction: 'replace', apiKey: mfHostSecrets[1] }, 'AI_CONFIG_INVALID')
    })
    mfHostCase('ai_http_independent_confirmation', function () {
      var revision = mfHostConfig.loadAIRequestConfig().revision
      mfHostExpectAIRejected({ expectedRevision: revision, config: { baseUrl: 'http://example.test/v1' },
        credentialConfirmed: true, apiKeyAction: 'keep' }, 'AI_CONFIG_INVALID')
      mfHostExpectAIRejected({ expectedRevision: revision, config: { baseUrl: 'http://example.test/v1', allowHttp: true },
        apiKeyAction: 'keep' }, 'AI_CONFIG_INVALID')
      var saved = mfHostConfig.saveAIRequestConfig({ expectedRevision: revision,
        config: { baseUrl: 'http://example.test/v1', allowHttp: true }, apiKeyAction: 'keep', credentialConfirmed: true })
      mfHostAssert(saved.allowHttp && saved.apiKey === mfHostSecrets[0], 'HTTP_CONFIRMED_SAVE_FAILED')
      mfHostConfig.saveAIRequestConfig({ expectedRevision: saved.revision,
        config: { baseUrl: 'https://example.test/v1', allowHttp: false }, apiKeyAction: 'keep', credentialConfirmed: true })
    })
    mfHostCase('ai_keep_replace_clear_and_ciphertext', function () {
      var revision = mfHostConfig.loadAIRequestConfig().revision
      var kept = mfHostConfig.saveAIRequestConfig({ expectedRevision: revision, apiKeyAction: 'keep' })
      mfHostAssert(kept.apiKey === mfHostSecrets[0] && kept.revision === revision + 1, 'AI_KEEP_FAILED')
      var replaced = mfHostConfig.saveAIRequestConfig({ expectedRevision: kept.revision, apiKeyAction: 'replace',
        apiKey: mfHostSecrets[1], credentialConfirmed: true })
      mfHostAssert(replaced.apiKey === mfHostSecrets[1], 'AI_REPLACE_FAILED')
      mfHostRawHasNoSecrets()
      var reconstructed = mfHostMakeConfig()
      mfHostAssert(reconstructed.loadAIRequestConfig().apiKey === mfHostSecrets[1] &&
        reconstructed.loadAIRequestConfig().revision === replaced.revision, 'AI_RECONSTRUCTION_FAILED')
      var cleared = mfHostConfig.saveAIRequestConfig({ expectedRevision: replaced.revision, apiKeyAction: 'clear' })
      mfHostAssert(cleared.apiKey === '' && !mfHostRules.toPublicView(cleared).ready, 'AI_CLEAR_FAILED')
      mfHostAssert(mfHostMakeConfig().loadAIRequestConfig().apiKey === '', 'AI_CLEAR_RECONSTRUCTION_FAILED')
      // 后续三凭据隔离测试需要答题记录保留独立凭据。
      mfHostConfig.saveAIRequestConfig({ expectedRevision: cleared.revision, apiKeyAction: 'replace',
        apiKey: mfHostSecrets[1], credentialConfirmed: true })
    })

    mfHostCase('whole_project_and_base_bridge_factory_injection', function () {
      var share = {
        setBufferSize: function () { return this },
        postInfo: function (message) {
          if (mfHostNotifyFails) throw new Error(mfHostPrivateError)
          mfHostBroadcasts.push(JSON.parse(message))
        }
      }
      var singletons = {
        FileUtils: { getCurrentWorkPath: function () { return mfHostRoot } },
        CommonFunction: {}, MyEngines: {}, Timers: {}, FloatyUtil: {}, ProcessShare: share
      }
      function dependencySingleton () {
        return function (name) {
          mfHostAssert(Object.prototype.hasOwnProperty.call(singletons, name), 'UNEXPECTED_SINGLETON')
          return singletons[name]
        }
      }
      var injectedConfig = {
        loadAIRequestConfig: function () {
          if (mfHostLoadFails) throw new Error(mfHostPrivateError)
          return mfHostConfig.loadAIRequestConfig()
        },
        saveAIRequestConfig: function (input) { return mfHostConfig.saveAIRequestConfig(input) }
      }
      function projectRequire (name) {
        if (name === './SingletonRequirer.js') return dependencySingleton
        if (name === '../lib/AlipayAccountManage.js') return { changeAccount: mfHostBlocked, inspectMainAccountAvatar: mfHostBlocked }
        if (name === '../config.js') return function () { return { config: injectedConfig } }
        if (name === './AIRequestConfig.js') return mfHostRules
        mfHostAssert(false, 'UNEXPECTED_PROJECT_BRIDGE_DEPENDENCY')
      }
      var projectFactory = mfHostLoadWholeModule('lib/ProjectBridgeHandler.js', projectRequire)
      function unusedService () { this.store = {} }
      function baseRequire (name) {
        if (name === '../config.js') return function () { return {
          config: mfHostConfig, default_config: mfHostDefaults, storage_name: mfHostStorageName,
          securityFields: ['ai_request_config', 'agent_settings']
        } }
        if (name === './SingletonRequirer.js') return dependencySingleton
        if (name === './ProjectBridgeHandler.js') return projectFactory
        if (name === './UpdateChecker') return { updateDownloader: mfHostBlocked }
        if (name === './AesUtil.js') return mfHostNativeRequire('lib/AesUtil.js')
        if (name === './agent/Settings.js') return mfHostSettings
        if (name === './AIRequestConfig.js') return mfHostRules
        if (name === './agent/profiles/AgentProfiles.js') return { ProfileStore: unusedService }
        mfHostAssert(false, 'UNEXPECTED_BASE_BRIDGE_DEPENDENCY')
      }
      var baseFactory = mfHostLoadWholeModule('lib/BridgeHandler.js', baseRequire)
      mfHostBridge = baseFactory(function (reply) { mfHostReplies.push(reply) })
      mfHostAssert(typeof mfHostBridge.saveConfigs === 'function' && typeof mfHostBridge.loadAIRequestConfig === 'function' &&
        typeof mfHostBridge.revealAIRequestApiKey === 'function', 'FULL_BRIDGE_FACTORY_FAILED')
      var response = mfHostCallBridge('loadAIRequestConfig')
      mfHostAssert(response.success === true && response.data.hasApiKey && mfHostNoSecrets(response), 'PROJECT_BRIDGE_LOAD_FAILED')
    })
    mfHostCase('project_bridge_revision_save_reveal_and_safe_errors', function () {
      var revision = mfHostConfig.loadAIRequestConfig().revision
      var conflict = mfHostCallBridge('saveAIRequestConfig', { expectedRevision: revision - 1 })
      mfHostAssert(conflict.success === false && conflict.error.code === 'AI_CONFIG_CONFLICT' &&
        mfHostNoSecrets(conflict), 'BRIDGE_CONFLICT_INVALID')
      var denied = mfHostCallBridge('saveAIRequestConfig', { expectedRevision: revision,
        config: { baseUrl: 'https://example.test/changed' }, apiKeyAction: 'keep' })
      mfHostAssert(denied.success === false && mfHostNoSecrets(denied), 'BRIDGE_DESTINATION_NOT_REJECTED')
      var saved = mfHostCallBridge('saveAIRequestConfig', { expectedRevision: revision, apiKeyAction: 'keep' })
      mfHostAssert(saved.success && saved.data.revision === revision + 1 && mfHostNoSecrets(saved), 'BRIDGE_SAVE_INVALID')
      var broadcast = mfHostBroadcasts[mfHostBroadcasts.length - 1]
      mfHostAssert(Object.keys(broadcast).length === 1 && broadcast.ai_request_config === revision + 1 &&
        mfHostNoSecrets(broadcast), 'BRIDGE_BROADCAST_NOT_REVISION_ONLY')
      var staleReveal = mfHostCallBridge('revealAIRequestApiKey', { expectedRevision: revision })
      mfHostAssert(!staleReveal.success && staleReveal.error.code === 'AI_CONFIG_CONFLICT', 'STALE_REVEAL_NOT_REJECTED')
      // 显式显隐的回包仅内存比对，不写结果/日志。
      var reveal = mfHostCallBridge('revealAIRequestApiKey', { expectedRevision: revision + 1 })
      mfHostAssert(reveal.success && reveal.data.apiKey === mfHostSecrets[1], 'EXPLICIT_REVEAL_FAILED')
      try {
        mfHostNotifyFails = true
        var notifyFailure = mfHostCallBridge('saveAIRequestConfig', { expectedRevision: revision + 1, apiKeyAction: 'keep' })
        mfHostAssert(notifyFailure.success && mfHostConfig.loadAIRequestConfig().revision === revision + 2,
          'NOTIFY_FAILURE_REVERSED_COMMIT')
      } finally { mfHostNotifyFails = false }
      try {
        mfHostLoadFails = true
        var privateFailure = mfHostCallBridge('loadAIRequestConfig')
        mfHostAssert(!privateFailure.success && privateFailure.error.code === 'AI_STORAGE_ERROR' &&
          mfHostNoSecrets(privateFailure), 'PRIVATE_ERROR_RESPONSE_LEAK')
      } finally { mfHostLoadFails = false }
    })
    mfHostCase('agent_whole_object_encryption_three_credentials_and_reconstruction', function () {
      var settings = mfHostSettings.resolve()
      settings.brain.provider = 'openai_compatible'
      settings.brain.baseUrl = 'https://example.test/brain'
      settings.brain.model = 'host-brain-model'
      settings.brain.apiKey = mfHostSecrets[2]
      settings.vision.provider = 'openai_compatible'
      settings.vision.baseUrl = 'https://example.test/vision'
      settings.vision.model = 'host-vision-model'
      settings.vision.apiKey = mfHostSecrets[4]
      var loaded = mfHostSaveAgent(settings)
      mfHostAssert(!loaded.enabled && loaded.brain.apiKey === mfHostSecrets[2] && loaded.vision.apiKey === mfHostSecrets[4] &&
        mfHostConfig.loadAIRequestConfig().apiKey === mfHostSecrets[1], 'THREE_CREDENTIALS_NOT_ISOLATED')
      mfHostRawHasNoSecrets()
      var reconstructed = mfHostMakeConfig()
      mfHostAssert(JSON.stringify(reconstructed.loadAgentSettings()) === JSON.stringify(loaded), 'AGENT_RECONSTRUCTION_FAILED')
      var publicConfig = mfHostCallBridge('loadConfigs')
      mfHostAssert(mfHostNoSecrets(publicConfig) && !Object.prototype.hasOwnProperty.call(publicConfig.agent_settings.brain, 'apiKey') &&
        !Object.prototype.hasOwnProperty.call(publicConfig.agent_settings.vision, 'apiKey'), 'GENERIC_PUBLIC_CONFIG_LEAK')
    })
    mfHostCase('agent_omitted_keep_replace_explicit_clear_and_target_isolation', function () {
      var incoming = mfHostConfig.loadAgentSettings()
      delete incoming.brain.apiKey
      delete incoming.vision.apiKey
      var kept = mfHostSaveAgent(incoming)
      mfHostAssert(kept.brain.apiKey === mfHostSecrets[2] && kept.vision.apiKey === mfHostSecrets[4], 'AGENT_OMITTED_KEEP_FAILED')
      incoming = mfHostClone(kept)
      incoming.brain.apiKey = mfHostSecrets[3]
      incoming.vision.apiKey = mfHostSecrets[5]
      var replaced = mfHostSaveAgent(incoming)
      mfHostAssert(replaced.brain.apiKey === mfHostSecrets[3] && replaced.vision.apiKey === mfHostSecrets[5], 'AGENT_REPLACE_FAILED')
      mfHostRawHasNoSecrets()
      incoming = mfHostClone(replaced)
      incoming.vision.apiKey = ''
      var visionCleared = mfHostSaveAgent(incoming)
      mfHostAssert(visionCleared.vision.apiKey === '' && visionCleared.brain.apiKey === mfHostSecrets[3] &&
        mfHostConfig.loadAIRequestConfig().apiKey === mfHostSecrets[1], 'VISION_CLEAR_INHERITED_OTHER_CREDENTIAL')
      incoming = mfHostClone(visionCleared)
      incoming.brain.apiKey = ''
      mfHostAssert(mfHostSaveAgent(incoming).brain.apiKey === '', 'BRAIN_EXPLICIT_CLEAR_FAILED')
      // 分别验证 Brain/Vision 改目标并省略 Key，绝不沿用旧目标凭据。
      incoming.brain.apiKey = mfHostSecrets[3]
      incoming.vision.apiKey = mfHostSecrets[5]
      var seeded = mfHostSaveAgent(incoming)
      incoming = mfHostClone(seeded)
      delete incoming.brain.apiKey
      incoming.brain.baseUrl = 'https://example.test/brain-other'
      var brainMoved = mfHostSaveAgent(incoming)
      mfHostAssert(brainMoved.brain.apiKey === '' && brainMoved.vision.apiKey === mfHostSecrets[5], 'BRAIN_TARGET_INHERITED_KEY')
      incoming = mfHostClone(brainMoved)
      delete incoming.vision.apiKey
      incoming.vision.baseUrl = 'https://example.test/vision-other'
      var visionMoved = mfHostSaveAgent(incoming)
      mfHostAssert(visionMoved.vision.apiKey === '' && mfHostConfig.loadAIRequestConfig().apiKey === mfHostSecrets[1],
        'VISION_TARGET_INHERITED_KEY')
      var reconstructed = mfHostMakeConfig().loadAgentSettings()
      mfHostAssert(reconstructed.brain.apiKey === '' && reconstructed.vision.apiKey === '' && !reconstructed.enabled,
        'CLEARED_AGENT_RECONSTRUCTION_FAILED')
      mfHostRawHasNoSecrets()
    })
    mfHostCase('agent_invalid_object_rejected_with_safe_callback', function () {
      var before = mfHostConfig.loadAgentSettings()
      var bad = mfHostClone(before)
      bad.enabled = 'invalid'
      var response = mfHostCallBridge('saveConfigs', { agent_settings: bad })
      mfHostAssert(response.success === false && response.errorCode === 'AGENT_SETTINGS_SAVE_FAILED' &&
        mfHostNoSecrets(response), 'AGENT_INVALID_RESPONSE_UNSAFE')
      mfHostAssert(JSON.stringify(before) === JSON.stringify(mfHostConfig.loadAgentSettings()), 'AGENT_INVALID_SAVE_CHANGED_RECORD')
    })
    mfHostCase('deployed_task_registry_templates', function () {
      var profiles = mfHostNativeRequire('lib/agent/profiles/AgentProfiles.js')
      var registry = new profiles.TaskRegistry({ baseDir: mfHostRoot + '/config_data/agent_profiles' })
      ;['default', 'manual_goal'].forEach(function (id) {
        var profile = registry.get(id)
        mfHostAssert(profile && profiles.validate(profile, id).success, 'DEPLOYED_TEMPLATE_INVALID')
        var raw = files.read(mfHostRoot + '/config_data/agent_profiles/' + id + '.json')
        mfHostAssert(!/apiKey|api_key|Ant-Forest/.test(raw), 'DEPLOYED_TEMPLATE_NOT_CREDENTIAL_FREE')
      })
      var ids = registry.listCandidates().map(function (profile) { return profile.taskId })
      mfHostAssert(ids.indexOf('default') >= 0 && ids.indexOf('manual_goal') >= 0, 'DEPLOYED_CANDIDATES_MISSING')
    })
    mfHostCase('runtime_default_disabled_without_external_calls', function () {
      var factory = mfHostNativeRequire('lib/agent/RuntimeFactory.js')
      // 可选持久化服务关闭；必要执行能力放置阻断器，门禁前不得调用。
      var guardedDependency = { build: mfHostBlocked, parse: mfHostBlocked, list: mfHostBlocked,
        execute: mfHostBlocked, observe: mfHostBlocked, chat: mfHostBlocked }
      var dependencies = {
        traceStore: null, apiSessionStore: null, historySummaryScheduler: null,
        experienceRetriever: null, experienceGovernance: null, learningMetrics: null
      }
      ;['chatClient', 'toolRegistry', 'promptBuilder', 'outputParser', 'actionGuard', 'observationBuilder',
        'completionEvaluator', 'effectEvaluator', 'stageManager', 'recoveryPolicy'].forEach(function (name) {
        dependencies[name] = guardedDependency
      })
      var disabledRuntime = factory.createRuntime({ dependencies: dependencies })
      var result = disabledRuntime.run({})
      mfHostAssert(result.success === false && result.errorCode === 'AGENT_DISABLED' && disabledRuntime.running === false,
        'RUNTIME_DEFAULT_DISABLED_GATE_FAILED')
    })
    // fail + 固定 reason 明确记录未覆盖，不伪装成宿主跨 engine / 重启验收通过。
    mfHostCases.push({ case: 'cross_engine_parallel_lock_and_real_process_share', status: 'fail', reason: 'NOT_COVERED_CROSS_ENGINE' })
    mfHostCases.push({ case: 'new_engine_or_process_restart_readback', status: 'fail', reason: 'NOT_COVERED_RESTART' })
  } finally {
    mfHostCase('cleanup_isolated_storage', function () {
      mfHostAssert(/^manor_foundation_test_[0-9]+_[0-9]+$/.test(mfHostStorageName), 'CLEANUP_NAMESPACE_INVALID')
      // 只按本次唯一名称移除，不访问 chick_config_version，不删除任何项目目录。
      mfHostAssert(storages.remove(mfHostStorageName) !== false, 'TEST_STORAGE_CLEANUP_FAILED')
    })
    mfHostCase('cleanup_test_lock_file', function () {
      if (mfHostLockFile && mfHostLockFile.exists()) {
        mfHostAssert(String(mfHostLockFile.getName()) === mfHostStorageName + '.ai-request.lock', 'CLEANUP_LOCK_NAME_INVALID')
        mfHostAssert(mfHostLockFile.delete(), 'TEST_LOCK_CLEANUP_FAILED')
      }
    })
    // 结果仅 case/pass/fail/固定 reason；setup 附固定 stage 与白名单 diagnostic。
    // 无完整回包、配置、Key 或原始异常。
    files.write(files.path('./host-test-result.json'), JSON.stringify(mfHostCases, null, 2))
    mfHostCases.forEach(function (result) {
      console.log(result.case + ': ' + result.status + (result.reason ? ' (' + result.reason + ')' : '') +
        (result.stage ? ' stage=' + result.stage + ' diagnostic=' + result.diagnostic : ''))
    })
  }
})()
