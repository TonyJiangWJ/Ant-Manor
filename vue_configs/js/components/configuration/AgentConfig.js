let AgentConfig = {
  mixins: [mixin_common],
  data () {
    return {
      configs: {
        agent_settings: {
          enabled: false,
          runtime: { maxRounds: 15 },
          observe: { ocr: true, accessibility: true, vision: false },
          brain: {
            enabled: false, provider: 'deepseek', baseUrl: 'https://api.deepseek.com',
            model: 'deepseek-flash', temperature: 0.2, maxTokens: 4096,
            timeoutSeconds: 60, contextTokens: 32768, providerOptions: {}
          },
          vision: {
            enabled: true, provider: 'bigmodel', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'autoglm-phone',
            timeoutSeconds: 45, providerOptions: {}
          }
        }
      },
      loaded: false,
      pageClosed: false,
      saving: false,
      uncertain: false,
      loadToken: 0,
      saveToken: 0,
      showBrainKey: false,
      showVisionKey: false,
      saveError: '',
      brainOptionsText: '{}',
      visionOptionsText: '{}',
      brainKey: '',
      visionKey: '',
      clearBrainKey: false,
      clearVisionKey: false,
      presets: [],
      metadataToken: 0,
      diagnosticEpoch: 0,
      diagnosticBusy: false,
      diagnosticOperation: null,
      diagnosticRoles: {
        brain: { sourceToken: '', hasApiKey: false, models: [], signature: '', message: '', resultSnapshot: '' },
        vision: { sourceToken: '', hasApiKey: false, models: [], signature: '', message: '', resultSnapshot: '' }
      }
    }
  },
  methods: {
    roleConfig: function (role) {
      let config = JSON.parse(JSON.stringify(this.configs.agent_settings[role]))
      delete config.apiKey
      delete config.enabled
      config.timeoutSeconds = this.strictNumber(config.timeoutSeconds, '超时', 1, 9007199254740991, true)
      config.providerOptions = this.parseOptions(this[role + 'OptionsText'], '扩展参数')
      if (role === 'brain') {
        config.temperature = this.strictNumber(config.temperature, 'Temperature', 0, 2, false)
        ;['maxTokens', 'contextTokens'].forEach(field => {
          config[field] = this.strictNumber(config[field], field, 1, 9007199254740991, true)
        })
      }
      return config
    },
    roleSnapshot: function (role) {
      return JSON.stringify([this.configs.agent_settings[role], this[role + 'OptionsText'],
        this[role + 'Key'], this[role === 'brain' ? 'clearBrainKey' : 'clearVisionKey']])
    },
    modelTargetSignature: function (role) {
      let config = this.configs.agent_settings[role]
      let url = config.baseUrl || (role === 'vision' && config.provider === 'bigmodel' ? 'https://open.bigmodel.cn/api/paas/v4' : '')
      return JSON.stringify([config.provider.trim().toLowerCase(), url.trim().replace(/\/+$/, ''),
        role === 'vision' && config.provider === 'bigmodel', this.diagnosticRoles[role].sourceToken,
        this[role + 'Key'], this[role === 'brain' ? 'clearBrainKey' : 'clearVisionKey']])
    },
    diagnosticMessage: function (role) {
      let state = this.diagnosticRoles[role]
      return state.resultSnapshot && state.resultSnapshot !== this.roleSnapshot(role)
        ? '配置已变化，请重新测试' : state.message
    },
    invalidateSources: function () {
      this.metadataToken++
      ;['brain', 'vision'].forEach(role => {
        this.diagnosticRoles[role].sourceToken = ''
        this.diagnosticRoles[role].models = []
        this.diagnosticRoles[role].signature = ''
        this.diagnosticRoles[role].resultSnapshot = ''
      })
    },
    refreshModelMetadata: function (baseline) {
      this.invalidateSources()
      let token = this.metadataToken
      $app.invoke('loadAgentModelConfigMetadata', {}, response => {
        if (this.pageClosed || token !== this.metadataToken) return
        let data = response && response.success && response.data
        if (!data || !Array.isArray(data.presets) || !data.roles) {
          ;['brain', 'vision'].forEach(role => { this.diagnosticRoles[role].message = '诊断来源加载失败，请重新加载' })
          return
        }
        this.presets = data.presets.filter(preset => preset && typeof preset.provider === 'string' &&
          typeof preset.baseUrl === 'string' && preset.model === '' &&
          (!preset.aliases || (Array.isArray(preset.aliases) && preset.aliases.every(alias => typeof alias === 'string'))))
        ;['brain', 'vision'].forEach(role => {
          let source = data.roles[role], state = this.diagnosticRoles[role]
          if (source && source.config && !Object.prototype.hasOwnProperty.call(source.config, 'apiKey') &&
            typeof source.sourceToken === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(source.sourceToken) &&
            typeof source.hasApiKey === 'boolean' && this.publicRoleEqual(source.config, baseline[role])) {
            state.sourceToken = source.sourceToken
            state.hasApiKey = source.hasApiKey
            state.message = '来源已就绪；模型列表不保证推理可用'
          } else state.message = '配置来源不一致，请重新加载'
        })
      })
    },
    publicRoleEqual: function (a, b) {
      if (!a || !b) return false
      // 固定字段序列比较，避免对象属性次序或数字输入字符串造成假陈旧。
      let project = value => {
        let copy = JSON.parse(JSON.stringify(value)); delete copy.apiKey
        ;['temperature', 'maxTokens', 'timeoutSeconds', 'contextTokens'].forEach(field => {
          if (Object.prototype.hasOwnProperty.call(copy, field) && copy[field] !== '' && isFinite(Number(copy[field]))) copy[field] = Number(copy[field])
        })
        let sort = object => object && typeof object === 'object' ? (Array.isArray(object)
          ? object.map(sort) : Object.keys(object).sort().map(key => [key, sort(object[key])])) : object
        return JSON.stringify(sort(copy))
      }
      return project(a) === project(b)
    },
    findPreset: function (provider) {
      let name = String(provider || '').trim().toLowerCase()
      return this.presets.find(preset => [preset.provider].concat(preset.aliases || []).some(alias => alias.toLowerCase() === name))
    },
    onProviderInput: function (role, provider) {
      if (!this.loaded || this.pageClosed || this.saving) return
      let preset = this.findPreset(provider), config = this.configs.agent_settings[role]
      if (preset && !config.baseUrl.trim()) config.baseUrl = preset.baseUrl
    },
    applyPreset: async function (role) {
      if (this.diagnosticBusy || this.saving || !this.loaded || this.pageClosed) return false
      let preset = this.findPreset(this.configs.agent_settings[role].provider)
      if (!preset) { this.diagnosticRoles[role].message = '无同名预设，请手填兼容服务地址'; return false }
      let operation = this.beginDiagnostic(role, 'preset')
      try {
        await this.diagnosticConfirm(operation, '应用同名预设', '仅替换当前角色地址；预设模型建议为空，不覆盖手填模型和 Key。')
        if (!this.diagnosticMatches(operation)) return false
        this.configs.agent_settings[role].baseUrl = preset.baseUrl
        return true
      } catch (ignored) { return false } finally { this.endDiagnostic(operation) }
    },
    beginDiagnostic: function (role, kind) {
      let operation = { role: role, kind: kind, epoch: ++this.diagnosticEpoch,
        operationId: 'agent-' + Date.now() + '-' + this.diagnosticEpoch + '-' + role,
        sourceToken: this.diagnosticRoles[role].sourceToken, snapshot: this.roleSnapshot(role), sent: false, cancelled: false }
      this.diagnosticOperation = operation
      this.diagnosticBusy = true
      return operation
    },
    diagnosticMatches: function (operation) {
      return !this.pageClosed && !operation.cancelled && this.diagnosticOperation === operation &&
        this.diagnosticEpoch === operation.epoch && this.diagnosticRoles[operation.role].sourceToken === operation.sourceToken &&
        this.roleSnapshot(operation.role) === operation.snapshot
    },
    endDiagnostic: function (operation) {
      if (this.diagnosticOperation !== operation) return
      this.diagnosticOperation = null
      this.diagnosticBusy = false
    },
    diagnosticConfirm: function (operation, title, message) {
      return new Promise((resolve, reject) => {
        let done = false
        let finish = ok => {
          if (done) return
          done = true
          operation.abortConfirmation = null
          if (ok) resolve(true); else reject(new Error('AGENT_CONFIRM_CANCELLED'))
        }
        operation.abortConfirmation = () => { finish(false); vant.Dialog.close() }
        try {
          vant.Dialog.confirm({ title: title, message: message, closeOnPopstate: false,
            getContainer: () => this.$el }).then(() => finish(true), () => finish(false))
        } catch (ignored) { finish(false) }
      })
    },
    diagnosticRequest: function (operation, payload) {
      return new Promise((resolve, reject) => {
        let done = false, timer
        let finish = (value, failed) => {
          if (done) return
          done = true
          clearTimeout(timer)
          operation.abortWait = null
          if (failed) reject(new Error('AGENT_WAIT_UNKNOWN')); else resolve(value)
        }
        operation.abortWait = () => finish(null, true)
        timer = setTimeout(() => {
          if (this.diagnosticOperation !== operation) return
          try { $app.invoke('cancelAgentModelDiagnostic', { operationId: operation.operationId, role: operation.role }) } catch (ignored) {}
          finish(null, true)
        }, (Math.min(payload.config.timeoutSeconds, 30) + 10) * 1000)
        operation.sent = true
        try {
          $app.invoke(operation.kind === 'models' ? 'listAgentModelModels' : 'testAgentModelConfig', payload, response => finish(response, false))
        } catch (ignored) { finish(null, true) }
      })
    },
    cancelDiagnostic: function () {
      let operation = this.diagnosticOperation
      if (!operation) return
      operation.cancelled = true
      this.diagnosticEpoch++
      this.diagnosticRoles[operation.role].message = '正在取消；远端仍可能处理或计费'
      if (operation.abortConfirmation) operation.abortConfirmation()
      if (operation.sent) {
        try { $app.invoke('cancelAgentModelDiagnostic', { operationId: operation.operationId, role: operation.role }) } catch (ignored) {}
      } else this.endDiagnostic(operation)
    },
    diagnose: async function (role, kind) {
      if (this.diagnosticBusy || this.saving || this.uncertain || !this.loaded || this.pageClosed ||
        !this.diagnosticRoles[role].sourceToken) return false
      let operation = this.beginDiagnostic(role, kind), state = this.diagnosticRoles[role]
      state.resultSnapshot = ''
      try {
        let config = this.roleConfig(role)
        let clear = this[role === 'brain' ? 'clearBrainKey' : 'clearVisionKey']
        let key = this[role + 'Key']
        if (clear || (kind === 'test' && !config.model.trim())) { state.message = '请配置 Key 和模型；清除 Key 时不能诊断'; return false }
        let payload = { operationId: operation.operationId, role: role, sourceToken: operation.sourceToken,
          config: config, apiKeyAction: key ? 'replace' : 'keep', credentialConfirmed: false, allowHttp: false }
        if (key) {
          await this.diagnosticConfirm(operation, '确认当前角色新 Key', '仅本次向 ' + config.provider + ' / ' + config.baseUrl + ' 发送当前新 Key；不会保存。')
          if (!this.diagnosticMatches(operation)) return false
          payload.apiKey = key
          payload.credentialConfirmed = true
        }
        if (/^http:\/\//.test(config.baseUrl)) {
          await this.diagnosticConfirm(operation, 'HTTP 明文风险', '本次诊断会明文发送凭据和固定测试内容，仍可能计费。')
          if (!this.diagnosticMatches(operation)) return false
          payload.allowHttp = true
        }
        if (!this.diagnosticMatches(operation)) return false
        state.message = '诊断中（最多30秒），不会保存；取消不保证不计费'
        let response = await this.diagnosticRequest(operation, payload)
        if (!this.diagnosticMatches(operation)) {
          if (!this.pageClosed && this.diagnosticOperation === operation) state.message = operation.cancelled ? '诊断已取消；远端仍可能计费' : '配置已变化，请重新测试'
          return false
        }
        let data = response && response.success ? response.data : null
        if (!data) {
          let error = response && response.error
          // 仅展示本页固定状态，不信任任意异常正文。
          let codes = { AGENT_DIAGNOSTIC_SOURCE_STALE: '配置来源已变化，请重新加载', AGENT_DIAGNOSTIC_KEY_SCOPE: '旧 Key 不属于当前目标，请输入新 Key',
            AGENT_MODELS_UNSUPPORTED: '服务不支持 models，可手填模型 ID', AGENT_AUTH_FAILED: '认证失败，请检查当前角色 Key',
            AGENT_RATE_LIMITED: '服务限流，请稍后重试', AGENT_TIMEOUT: '诊断超时', AGENT_CANCELLED: '诊断已取消；远端仍可能计费',
            AGENT_DIAGNOSTIC_BUSY: '原生上一项诊断尚未结束，请稍后重试', AGENT_RESPONSE_INVALID: '未获得有效非空回复',
            AGENT_MODEL_UNAVAILABLE: '模型不可用，请检查模型 ID 或权限', AGENT_CONFIG_INVALID: '配置无效，请检查参数、地址和 Key' }
          state.message = error && error.operationId === operation.operationId && error.role === role && codes[error.code] || '诊断失败，可检查配置或手填模型'
          if (error && error.code === 'AGENT_DIAGNOSTIC_SOURCE_STALE') state.sourceToken = ''
          return false
        }
        if (data.operationId !== operation.operationId || data.role !== role || data.kind !== kind ||
          typeof data.elapsedMs !== 'number' || !isFinite(data.elapsedMs) || data.elapsedMs < 0 ||
          (kind === 'test' ? data.valid !== true : !Array.isArray(data.models) || data.models.length > 500 ||
            data.models.some(id => typeof id !== 'string' || !id.trim() || id.length > 256 || /[\x00-\x1f\x7f]/.test(id) || (key && id.indexOf(key) >= 0)))) {
          state.message = '诊断响应无效'; return false
        }
        if (kind === 'models') { state.models = data.models; state.signature = this.modelTargetSignature(role) }
        state.resultSnapshot = operation.snapshot
        state.message = (kind === 'test' ? '已获得有效非空回复' : data.models.length ? '模型列表已加载，不保证推理可用' : '模型列表为空，可手填模型 ID') + '（' + Math.floor(data.elapsedMs) + 'ms；未保存）'
        return true
      } catch (ignored) {
        if (!this.pageClosed && this.diagnosticOperation === operation) state.message = operation.sent ? '原生结束状态未确认，请稍后重试或重载' : '确认取消或配置无效，未发送诊断'
        return false
      } finally { this.endDiagnostic(operation) }
    },
    selectModel: function (role, id) {
      let state = this.diagnosticRoles[role]
      if (this.pageClosed || this.saving || this.diagnosticBusy || state.signature !== this.modelTargetSignature(role) || state.models.indexOf(id) < 0) return false
      this.configs.agent_settings[role].model = id
      return true
    },
    draftSnapshot: function () {
      return JSON.stringify([this.configs.agent_settings, this.brainOptionsText, this.visionOptionsText,
        this.brainKey, this.visionKey, this.clearBrainKey, this.clearVisionKey])
    },
    loadConfigs: function () {
      if (this.pageClosed || this.saving || this.diagnosticBusy) return false
      this.invalidateSources()
      let token = ++this.loadToken
      let snapshot = this.draftSnapshot()
      $app.invoke('loadConfigs', {}, config => {
        if (this.pageClosed || token !== this.loadToken || snapshot !== this.draftSnapshot()) return
        this.onConfigLoad(config)
      })
    },
    onConfigLoad: function (config) {
      this.loaded = !config.agentSettingsLoadError && !!config.agent_settings
      this.saveError = this.loaded ? '' : 'Agent 配置加载失败，请重新加载后再保存'
      if (!this.loaded) return
      this.saveToken++
      this.saving = false
      this.uncertain = false
      this.configs.agent_settings = JSON.parse(JSON.stringify(config.agent_settings))
      delete this.configs.agent_settings.brain.apiKey
      delete this.configs.agent_settings.vision.apiKey
      this.showBrainKey = this.showVisionKey = false
      this.brainOptionsText = JSON.stringify(this.configs.agent_settings.brain.providerOptions, null, 2)
      this.visionOptionsText = JSON.stringify(this.configs.agent_settings.vision.providerOptions, null, 2)
      this.brainKey = this.visionKey = ''
      this.clearBrainKey = this.clearVisionKey = false
      this.refreshModelMetadata(JSON.parse(JSON.stringify(this.configs.agent_settings)))
    },
    strictNumber: function (value, field, minimum, maximum, integer) {
      if (typeof value !== 'number' &&
        (typeof value !== 'string' || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()))) {
        throw new Error(field + '必须是有效数字')
      }
      let number = Number(value)
      if (!isFinite(number) || number < minimum || number > maximum ||
        (integer && Math.floor(number) !== number)) throw new Error(field + '数值范围错误')
      return number
    },
    parseOptions: function (text, field) {
      let value
      try { value = JSON.parse(text) } catch (error) { throw new Error(field + '必须是 JSON 对象') }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(field + '必须是 JSON 对象')
      return value
    },
    buildSettings: function () {
      let settings = JSON.parse(JSON.stringify(this.configs.agent_settings))
      settings.runtime.maxRounds = this.strictNumber(settings.runtime.maxRounds, '最大轮数', 1, 9007199254740991, true)
      ;['maxTokens', 'timeoutSeconds', 'contextTokens'].forEach(field => {
        settings.brain[field] = this.strictNumber(settings.brain[field], '大脑 ' + field, 1, 9007199254740991, true)
      })
      settings.brain.temperature = this.strictNumber(settings.brain.temperature, 'Temperature', 0, 2, false)
      settings.vision.timeoutSeconds = this.strictNumber(settings.vision.timeoutSeconds, '视觉超时', 1, 9007199254740991, true)
      settings.brain.providerOptions = this.parseOptions(this.brainOptionsText, '大脑扩展参数')
      settings.vision.providerOptions = this.parseOptions(this.visionOptionsText, '视觉扩展参数')
      // 空白输入表示未编辑；只有显式清除才发送空串。加载结果从不包含已有密钥。
      delete settings.brain.apiKey
      delete settings.vision.apiKey
      if (this.clearBrainKey) settings.brain.apiKey = ''
      else if (this.brainKey) settings.brain.apiKey = this.brainKey
      if (this.clearVisionKey) settings.vision.apiKey = ''
      else if (this.visionKey) settings.vision.apiKey = this.visionKey
      return settings
    },
    doSaveConfigs: function () {
      if (!this.loaded || this.saving || this.uncertain || (this.diagnosticBusy && !this.pageClosed)) return false
      let settings
      try {
        settings = this.buildSettings()
      } catch (error) {
        this.saveError = error.message
        return false
      }
      this.saveError = ''
      this.invalidateSources()
      let submittedBrainKey = this.brainKey
      let submittedVisionKey = this.visionKey
      let submittedClearBrain = this.clearBrainKey
      let submittedClearVision = this.clearVisionKey
      let token = ++this.saveToken
      this.saving = true
      let timeout = setTimeout(() => {
        if (token !== this.saveToken) return
        this.saveToken++
        if (this.pageClosed) return
        this.saving = false
        this.uncertain = true
        this.saveError = '保存响应超时，请重新加载确认状态，不要重复保存'
      }, 10000)
      try {
        $app.invoke('saveConfigs', { agent_settings: settings }, result => {
          clearTimeout(timeout)
          if (this.pageClosed || token !== this.saveToken) return
          this.saving = false
          this.saveError = result && result.success ? '' : 'Agent 配置保存失败，请检查输入或重新加载'
          if (result && result.success) {
            // 已保存输入不在下一次离页保存中重放；较新的输入继续保留。
            if (this.brainKey === submittedBrainKey) this.brainKey = ''
            if (this.visionKey === submittedVisionKey) this.visionKey = ''
            if (this.clearBrainKey === submittedClearBrain) this.clearBrainKey = false
            if (this.clearVisionKey === submittedClearVision) this.clearVisionKey = false
            this.showBrainKey = this.showVisionKey = false
            this.refreshModelMetadata(settings)
          }
        })
      } catch (error) {
        clearTimeout(timeout)
        this.saving = false
        this.uncertain = true
        this.saveError = '保存状态未知，请重新加载确认'
        return false
      }
      return true
    }
  },
  beforeDestroy: function () {
    // 先结束诊断等待；mixin destroyed 仍只执行一次既有离页保存。
    this.cancelDiagnostic()
    let operation = this.diagnosticOperation
    if (operation && operation.abortWait) operation.abortWait()
    if (operation) this.endDiagnostic(operation)
    this.invalidateSources()
    this.pageClosed = true
    this.loadToken++
  },
  destroyed: function () {
    this.brainKey = this.visionKey = ''
    this.showBrainKey = this.showVisionKey = false
  },
  template: `<div class="agent-config-page" data-config-anchor="cfg-agent-page">
    <section class="agent-config-group">
    <tip-block>仅配置 Agent，不会自动启动。请在独立工具/Agent自动化助手.js 中显式选择目标并开始；答题、大脑与视觉凭据互不继承。</tip-block>
    <van-notice-bar v-if="saveError" :text="saveError" />
    <van-divider content-position="left">Agent 基础配置</van-divider>
    <switch-cell data-config-anchor="cfg-agent-enabled" title="启用Agent自动化" v-model="configs.agent_settings.enabled" />
    <van-field data-config-anchor="cfg-agent-maxRounds" label="最大执行轮数" v-model="configs.agent_settings.runtime.maxRounds" type="number" />
    <switch-cell data-config-anchor="cfg-agent-ocr" title="观测时启用OCR" v-model="configs.agent_settings.observe.ocr" />
    <switch-cell data-config-anchor="cfg-agent-accessibility" title="观测时启用无障碍" v-model="configs.agent_settings.observe.accessibility" />
    <switch-cell data-config-anchor="cfg-agent-observeVision" title="观测时启用视觉识别" v-model="configs.agent_settings.observe.vision" />
    </section><section class="agent-config-group">
    <van-divider content-position="left">大脑 LLM 配置</van-divider>
    <tip-block>大脑使用 OpenAI Chat Completions 兼容协议；手填名称不表示支持厂商其他原生协议。</tip-block>
    <switch-cell data-config-anchor="cfg-agent-brain-enabled" title="启用大脑LLM" v-model="configs.agent_settings.brain.enabled" />
    <div data-config-anchor="cfg-agent-brain-provider"><van-field data-config-anchor="cfg-agent-brain-provider-input" label="大脑服务商" v-model="configs.agent_settings.brain.provider" @input="onProviderInput('brain', $event)" /></div>
    <van-field data-config-anchor="cfg-agent-brain-baseUrl" label="大脑API Base URL" v-model="configs.agent_settings.brain.baseUrl" />
    <van-field data-config-anchor="cfg-agent-brain-apiKey" label="大脑API Key" v-model="brainKey" :type="showBrainKey ? 'text' : 'password'" autocomplete="off" placeholder="留空保留；变更服务目标需重新输入" :disabled="clearBrainKey" />
    <van-button @click="showBrainKey = !showBrainKey">{{showBrainKey ? '隐藏' : '显示'}}大脑新Key</van-button>
    <switch-cell data-config-anchor="cfg-agent-brain-clearKey" title="清除大脑密钥" v-model="clearBrainKey" />
    <van-field data-config-anchor="cfg-agent-brain-model" label="大脑模型名称" v-model="configs.agent_settings.brain.model" />
    <div class="agent-model-actions">
      <van-button :disabled="diagnosticBusy || saving || !loaded" @click="applyPreset('brain')">应用同名预设</van-button>
      <van-button data-config-anchor="cfg-agent-brain-models" :disabled="diagnosticBusy || saving || !diagnosticRoles.brain.sourceToken" @click="diagnose('brain', 'models')">加载模型列表</van-button>
      <van-button data-config-anchor="cfg-agent-brain-test" :disabled="diagnosticBusy || saving || !diagnosticRoles.brain.sourceToken" @click="diagnose('brain', 'test')">简短测试</van-button>
      <van-button data-config-anchor="cfg-agent-brain-cancel" :disabled="!diagnosticBusy || !diagnosticOperation || diagnosticOperation.role !== 'brain'" @click="cancelDiagnostic">取消诊断</van-button>
    </div>
    <p class="agent-model-status" role="status">{{diagnosticMessage('brain')}}</p>
    <div class="agent-model-list" v-if="diagnosticRoles.brain.signature && diagnosticRoles.brain.signature === modelTargetSignature('brain')">
      <van-button v-for="id in diagnosticRoles.brain.models" :key="id" :disabled="diagnosticBusy || saving" @click="selectModel('brain', id)">{{id}}</van-button>
      <van-button :disabled="diagnosticBusy" @click="diagnosticRoles.brain.signature = ''">关闭列表</van-button>
    </div>
    <van-field data-config-anchor="cfg-agent-brain-timeoutSeconds" label="大脑请求超时" v-model="configs.agent_settings.brain.timeoutSeconds" type="number" />
    <van-field data-config-anchor="cfg-agent-brain-temperature" label="Temperature" v-model="configs.agent_settings.brain.temperature" type="number" />
    <van-field data-config-anchor="cfg-agent-brain-maxTokens" label="Max Tokens" v-model="configs.agent_settings.brain.maxTokens" type="number" />
    <van-field data-config-anchor="cfg-agent-brain-contextTokens" label="上下文Token预算" v-model="configs.agent_settings.brain.contextTokens" type="number" />
    <van-field data-config-anchor="cfg-agent-brain-providerOptions" label="大脑扩展参数 JSON" v-model="brainOptionsText" type="textarea" autosize />
    </section><section class="agent-config-group">
    <van-divider content-position="left">视觉模型配置</van-divider>
    <tip-block>{{configs.agent_settings.vision.provider === 'bigmodel' ? '历史 BigModel 专用视觉适配器（空地址仍回退标准地址），不同于 ChatGLM 同名预设。' : 'OpenAI Chat Completions 兼容视觉适配器。'}}短测仅发送固定64×64测试图，不读取屏幕，不证明坐标或准确性。</tip-block>
    <switch-cell data-config-anchor="cfg-agent-vision-enabled" title="启用视觉模型" v-model="configs.agent_settings.vision.enabled" />
    <div data-config-anchor="cfg-agent-vision-provider"><van-field data-config-anchor="cfg-agent-vision-provider-input" label="视觉服务商" v-model="configs.agent_settings.vision.provider" @input="onProviderInput('vision', $event)" /></div>
    <van-field data-config-anchor="cfg-agent-vision-baseUrl" label="视觉API Base URL" v-model="configs.agent_settings.vision.baseUrl" />
    <van-field data-config-anchor="cfg-agent-vision-model" label="视觉模型名称" v-model="configs.agent_settings.vision.model" />
    <div class="agent-model-actions">
      <van-button :disabled="diagnosticBusy || saving || !loaded" @click="applyPreset('vision')">应用同名预设</van-button>
      <van-button data-config-anchor="cfg-agent-vision-models" :disabled="diagnosticBusy || saving || !diagnosticRoles.vision.sourceToken" @click="diagnose('vision', 'models')">加载模型列表</van-button>
      <van-button data-config-anchor="cfg-agent-vision-test" :disabled="diagnosticBusy || saving || !diagnosticRoles.vision.sourceToken" @click="diagnose('vision', 'test')">简短测试</van-button>
      <van-button data-config-anchor="cfg-agent-vision-cancel" :disabled="!diagnosticBusy || !diagnosticOperation || diagnosticOperation.role !== 'vision'" @click="cancelDiagnostic">取消诊断</van-button>
    </div>
    <p class="agent-model-status" role="status">{{diagnosticMessage('vision')}}</p>
    <div class="agent-model-list" v-if="diagnosticRoles.vision.signature && diagnosticRoles.vision.signature === modelTargetSignature('vision')">
      <van-button v-for="id in diagnosticRoles.vision.models" :key="id" :disabled="diagnosticBusy || saving" @click="selectModel('vision', id)">{{id}}</van-button>
      <van-button :disabled="diagnosticBusy" @click="diagnosticRoles.vision.signature = ''">关闭列表</van-button>
    </div>
    <van-field data-config-anchor="cfg-agent-vision-apiKey" label="视觉API Key" v-model="visionKey" :type="showVisionKey ? 'text' : 'password'" autocomplete="off" placeholder="留空保留；变更服务目标需重新输入" :disabled="clearVisionKey" />
    <van-button @click="showVisionKey = !showVisionKey">{{showVisionKey ? '隐藏' : '显示'}}视觉新Key</van-button>
    <switch-cell data-config-anchor="cfg-agent-vision-clearKey" title="清除视觉密钥" v-model="clearVisionKey" />
    <van-field data-config-anchor="cfg-agent-vision-timeoutSeconds" label="视觉请求超时" v-model="configs.agent_settings.vision.timeoutSeconds" type="number" />
    <van-field data-config-anchor="cfg-agent-vision-providerOptions" label="视觉扩展参数 JSON" v-model="visionOptionsText" type="textarea" autosize />
    </section><section class="agent-config-group agent-model-actions">
    <van-button type="primary" :loading="saving" :disabled="!loaded || uncertain || diagnosticBusy" @click="doSaveConfigs">保存Agent配置</van-button>
    <tip-block>离开页面仍按既有流程保存；服务商、地址或模型改变时不会沿用旧 Key。重新加载会放弃当前输入。</tip-block>
    <van-button :disabled="saving || diagnosticBusy" @click="loadConfigs">重新加载Agent配置</van-button>
    </section>
  </div>`
}
