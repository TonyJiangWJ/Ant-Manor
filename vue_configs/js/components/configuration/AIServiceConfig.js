let AIServiceConfig = {
  // 使用显式保存，不继承通用配置页销毁时自动保存、清空非法字段的行为。
  // 草稿与已保存基线分开，校验失败或取消时保留用户输入。
  mixins: [mixin_methods],
  data: function () {
    return {
      draft: {},
      baseline: '',
      original: {},
      metadata: null,
      revision: 0,
      ready: false,
      hasApiKey: false,
      secretAction: 'keep',
      secretInput: '',
      revealedKey: '',
      showSecret: false,
      saving: false,
      loading: false,
      uncertain: false,
      error: '',
      fieldErrors: {},
      leaveDialog: false,
      leaveResolve: null,
      disposed: false,
      loadToken: 0,
      revealToken: 0,
      diagnosticBusy: false,
      diagnosticKind: '',
      diagnosticOperation: null,
      diagnosticSequence: 0,
      diagnosticPrefix: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      diagnosticEpoch: 0,
      diagnosticMessage: '',
      diagnosticSnapshot: '',
      diagnosticRevision: -1,
      models: [],
      modelsSignature: '',
      modelsExpanded: false
    }
  },
  computed: {
    modelsCurrent: function () {
      return this.modelsSignature === this.modelTargetSignature()
    },
    diagnosticStatus: function () {
      if (this.diagnosticSnapshot && (this.diagnosticSnapshot !== this.snapshot() || this.diagnosticRevision !== this.revision)) {
        return '配置已变化，请重新验证'
      }
      return this.diagnosticMessage
    },
    dirty: function () {
      return !!this.baseline && this.snapshot() !== this.baseline
    },
    endpoint: function () {
      return this.draft.baseUrl ? this.draft.baseUrl.replace(/\/+$/, '') + '/chat/completions' : '尚未配置'
    }
  },
  watch: {
    secretAction: function () {
      this.revealToken++
      this.revealedKey = ''
      this.showSecret = false
    }
  },
  methods: {
    modelTargetSignature: function () {
      return JSON.stringify([this.draft.provider, this.draft.protocol, this.draft.baseUrl,
        this.draft.authMode, this.secretAction, this.secretInput, this.revision])
    },
    selectModel: function (id) {
      if (this.disposed || this.diagnosticBusy || this.loading || this.saving || !this.modelsCurrent || this.models.indexOf(id) < 0) return
      this.draft.model = id
    },
    diagnosticMatches: function (operation) {
      return !this.disposed && this.diagnosticOperation === operation &&
        operation.epoch === this.diagnosticEpoch && operation.snapshot === this.snapshot() && operation.revision === this.revision
    },
    cancelDiagnostic: function () {
      let operation = this.diagnosticOperation
      if (!operation || operation.cancelled) return
      operation.cancelled = true
      this.diagnosticEpoch++
      this.diagnosticMessage = '取消中；服务端仍可能处理或计费'
      // 取消确认等待可立即释放；已发送则等待原请求终态，不能把取消回执当完成。
      if (!operation.sent) {
        if (operation.abortConfirmation) operation.abortConfirmation()
        this.diagnosticOperation = null
        this.diagnosticBusy = false
        this.diagnosticMessage = '诊断已取消'
        return
      }
      try { $app.invoke('cancelAIRequestDiagnostic', { operationId: operation.id }, function () {}) } catch (ignoredCancel) {}
    },
    diagnosticConfirm: function (operation, options) {
      return new Promise(function (resolve, reject) {
        let done = false
        function finish(ok) {
          if (done) return
          done = true
          operation.abortConfirmation = null
          if (ok) resolve()
          else reject({ code: 'DIAGNOSTIC_CONFIRM_CANCELLED' })
        }
        operation.abortConfirmation = function () {
          finish(false)
          vant.Dialog.close()
        }
        vant.Dialog.confirm(options).then(function () { finish(true) }, function () { finish(false) })
      })
    },
    diagnosticRequest: function (operation, payload) {
      let self = this
      let seconds = Number(payload.config.timeoutSeconds)
      if (!isFinite(seconds) || seconds < 5 || seconds > 300 || Math.floor(seconds) !== seconds) seconds = this.metadata.defaults.timeoutSeconds
      return new Promise(function (resolve, reject) {
        let done = false
        function finish(response) {
          if (done) return
          done = true
          clearTimeout(operation.timer)
          operation.timer = null
          if (response && response.success) resolve(response.data)
          else reject(response && response.error || { message: '诊断响应无效' })
        }
        operation.abortWait = function () { finish({ success: false, error: { code: 'PAGE_DISPOSED' } }) }
        operation.timer = setTimeout(function () {
          if (done) return
          self.cancelDiagnostic()
          finish({ success: false, error: { code: 'DIAGNOSTIC_WATCHDOG', message: '等待超时，原生结束状态未确认；服务端仍可能计费' } })
        }, seconds * 1000 + 10000)
        operation.sent = true
        try {
          $app.invoke(operation.kind === 'models' ? 'listAIRequestModels' : 'testAIRequestConfig', payload, finish)
        } catch (ignoredInvoke) { finish({ success: false, error: { message: '原生诊断不可用' } }) }
      })
    },
    diagnose: function (kind) {
      if (this.disposed || this.diagnosticBusy || this.saving || this.loading || this.uncertain || !this.metadata || this.leaveDialog || ['models', 'test'].indexOf(kind) < 0) return Promise.resolve(false)
      let self = this
      let operation = {
        id: this.diagnosticPrefix + '-' + (++this.diagnosticSequence), kind: kind,
        epoch: ++this.diagnosticEpoch, snapshot: this.snapshot(), revision: this.revision,
        sent: false, cancelled: false, timer: null
      }
      let payload = {
        operationId: operation.id, expectedRevision: this.revision,
        config: JSON.parse(JSON.stringify(this.draft)), apiKeyAction: this.secretAction,
        apiKey: this.secretAction === 'replace' ? this.secretInput : undefined, credentialConfirmed: false
      }
      if (payload.apiKeyAction === 'clear' || (kind === 'test' && !payload.config.model.trim())) {
        this.diagnosticMessage = payload.apiKeyAction === 'clear' ? '清除 Key 表示停用，不能执行诊断' : '请先填写模型 ID'
        this.diagnosticSnapshot = ''
        return Promise.resolve(false)
      }
      this.diagnosticOperation = operation
      this.diagnosticBusy = true
      this.diagnosticKind = kind
      this.diagnosticMessage = '等待确认 / 准备诊断'
      this.diagnosticSnapshot = operation.snapshot
      this.diagnosticRevision = operation.revision
      this.revealToken++
      this.revealedKey = ''
      this.showSecret = false
      let changed = ['provider', 'baseUrl', 'authMode'].some(function (field) { return self.original[field] !== payload.config[field] })
      let confirm = (payload.apiKeyAction === 'replace' || (this.hasApiKey && changed))
        ? this.diagnosticConfirm(operation, { title: '确认凭据归属', message: '旧地址：' + (this.original.baseUrl || '未配置') + '\n新地址：' + payload.config.baseUrl + '\n确认本次 Key 属于新服务并允许向此地址发送？' })
        : Promise.resolve()
      return confirm.then(function () {
        if (!self.diagnosticMatches(operation)) throw { code: 'DIAGNOSTIC_STALE' }
        payload.credentialConfirmed = true
        if (/^http:\/\//.test(payload.config.baseUrl.trim())) {
          return self.diagnosticConfirm(operation, { title: 'HTTP 明文风险', message: '本次诊断的 API Key 与输入将明文传输，确认仅在可信环境使用？' }).then(function () { payload.config.allowHttp = true })
        }
      }).then(function () {
        if (!self.diagnosticMatches(operation)) throw { code: 'DIAGNOSTIC_STALE' }
        self.diagnosticMessage = kind === 'models' ? '正在加载模型…' : '正在执行简短推理验证…'
        return self.diagnosticRequest(operation, payload)
      }).then(function (data) {
        if (!self.diagnosticMatches(operation)) return false
        if (!data || data.operationId !== operation.id || data.kind !== kind ||
          typeof data.elapsedMs !== 'number' || !isFinite(data.elapsedMs) || data.elapsedMs < 0 ||
          (kind === 'test' && data.valid !== true)) throw { message: '诊断响应无效' }
        if (kind === 'models') {
          if (!Array.isArray(data.models) || data.models.some(function (id) { return typeof id !== 'string' })) throw { message: '模型列表响应无效' }
          self.models = data.models
          self.modelsSignature = self.modelTargetSignature()
          self.modelsExpanded = true
          self.diagnosticMessage = data.models.length ? '模型列表已加载；不代表推理可用' : '服务返回空模型列表，可手填 ID'
        } else self.diagnosticMessage = '验证成功：已返回有效非空文本'
        self.diagnosticMessage += '（耗时 ' + data.elapsedMs + ' ms）'
        return true
      }).catch(function (error) {
        if (self.disposed || self.diagnosticOperation !== operation) return false
        if (error && error.code === 'DIAGNOSTIC_WATCHDOG') self.diagnosticMessage = error.message
        else if (operation.cancelled) self.diagnosticMessage = '诊断已取消；服务端仍可能处理或计费'
        else if (self.diagnosticMatches(operation)) {
          self.diagnosticMessage = (error && error.message || '确认已取消，未发送诊断') +
            (error && typeof error.httpStatus === 'number' ? '（HTTP ' + error.httpStatus + '）' : '') +
            (error && typeof error.elapsedMs === 'number' ? '（耗时 ' + error.elapsedMs + ' ms）' : '')
        }
        return false
      }).then(function (ok) {
        if (!self.disposed && self.diagnosticOperation === operation) {
          if (operation.cancelled && self.diagnosticMessage.indexOf('取消中') === 0) self.diagnosticMessage = '诊断已取消；服务端仍可能处理或计费'
          self.diagnosticBusy = false
          self.diagnosticOperation = null
        }
        return ok
      })
    },
    snapshotConfig: function (config) {
      let aiSnapshotConfig = Object.assign({}, config)
      // Vant 数字输入挂载/恢复时会回传字符串；仅快照统一语义，不改草稿或保存载荷。
      ;['timeoutSeconds', 'retryCount', 'temperature', 'maxTokens'].forEach(function (field) {
        let value = aiSnapshotConfig[field]
        if (typeof value === 'number' || (
          typeof value === 'string' && value.trim() !== '' && isFinite(Number(value)))) {
          aiSnapshotConfig[field] = String(Number(value))
        } else if (value === null && (field === 'temperature' || field === 'maxTokens')) {
          aiSnapshotConfig[field] = ''
        }
      })
      return aiSnapshotConfig
    },
    snapshot: function () {
      return JSON.stringify({ config: this.snapshotConfig(this.draft), action: this.secretAction, key: this.secretInput })
    },
    request: function (name, payload) {
      return new Promise(function (resolve, reject) {
        let aiCallbackDone = false
        let aiCallbackTimeout = setTimeout(function () {
          aiCallbackDone = true
          reject({
            code: 'BRIDGE_TIMEOUT',
            message: '原生响应超时，请重新加载确认保存状态；不要重复保存'
          })
        }, 10000)
        $app.invoke(
          name,
          payload || {},
          function (response) {
            if (aiCallbackDone) {
              return
            }
            aiCallbackDone = true
            clearTimeout(aiCallbackTimeout)
            if (response && response.success) {
              resolve(response.data)
            } else {
              reject(response && response.error || { message: 'AI 配置操作失败' })
            }
          })
      })
    },
    editable: function (config) {
      let aiUiDraft = {}
      this.metadata.editableFields.forEach(function (field) {
        aiUiDraft[field] = config[field]
      })
      return aiUiDraft
    },
    accept: function (data) {
      this.metadata = data.metadata
      this.original = data.config
      this.revision = data.revision
      this.ready = data.ready
      this.hasApiKey = data.hasApiKey
      this.draft = this.editable(data.config)
      this.secretInput = ''
      this.revealedKey = ''
      this.showSecret = false
      this.secretAction = 'keep'
      this.baseline = this.snapshot()
    },
    load: function () {
      if (this.saving || this.diagnosticBusy || this.disposed) return Promise.resolve(false)
      let self = this
      let token = ++this.loadToken
      let snapshot = this.snapshot()
      this.revealToken++
      this.loading = true
      return this.request('loadAIRequestConfig').then(function (data) {
        if (self.disposed || token !== self.loadToken || self.snapshot() !== snapshot) return false
        self.accept(data)
        self.error = ''
        self.uncertain = false
        self.fieldErrors = {}
        return true
      }).catch(function () {
        if (!self.disposed && token === self.loadToken) self.error = '加载失败，请重新加载'
        return false
      }).then(function (loaded) {
        if (!self.disposed && token === self.loadToken) self.loading = false
        return loaded
      })
    },
    reload: function () {
      if (this.disposed || this.diagnosticBusy || this.saving || this.loading) return Promise.resolve(false)
      let self = this
      if (!this.dirty) {
        return this.load()
      }
      return vant.Dialog.confirm({ title: '重新加载', message: '将放弃当前草稿并读取已保存配置，是否继续？' }).then(function () {
        return self.load()
      }).catch(function () {})
    },
    findPreset: function (provider) {
      let aiProviderName = provider.trim().toLowerCase()
      return this.metadata.presets.filter(function (preset) {
        return preset.provider === aiProviderName || (preset.aliases || []).indexOf(aiProviderName) >= 0
      })[0]
    },
    onProviderInput: function (provider) {
      if (this.disposed || this.diagnosticBusy || this.saving || this.loading || !this.metadata || this.draft.baseUrl.trim()) return
      // 只响应用户输入，不在加载、放弃草稿或单独清空地址时补全。
      let aiPreset = this.findPreset(provider)
      if (aiPreset && aiPreset.baseUrl) this.draft.baseUrl = aiPreset.baseUrl
    },
    choosePreset: function () {
      if (this.disposed || this.diagnosticBusy || this.saving || this.loading || !this.metadata) return
      let self = this
      vant.Dialog.confirm({
        title: '应用预设',
        message: '预设仅替换提供商、地址及模型建议值（模型留空，请自行填写）。' +
          '旧 Key 不会自动发送；保存时必须确认凭据归属。'
      }).then(function () {
        if (self.disposed || self.diagnosticBusy || self.saving || self.loading) return
        self.revealToken++
        let aiPreset = self.findPreset(self.draft.provider)
        if (!aiPreset) {
          self.error = '自定义提供商请直接填写地址和模型'
          return
        }
        self.draft.baseUrl = aiPreset.baseUrl
        self.draft.model = aiPreset.model
        self.draft.allowHttp = false
        self.revealedKey = ''
        self.showSecret = false
      }).catch(function () {})
    },
    reveal: function () {
      if (this.disposed || this.diagnosticBusy || this.loading || this.saving) return
      let token = ++this.revealToken
      let self = this
      if (this.showSecret) {
        this.showSecret = false
        this.revealedKey = ''
        return
      }
      if (this.secretAction === 'replace') {
        this.showSecret = true
        return
      }
      if (this.secretAction !== 'keep') {
        return
      }
      // 明文显示与待保存输入分开；异步回包只在页面仍存活、revision 未变
      // 且仍选择保留 Key 时应用，不把显隐结果当成更换凭据的输入。
      let aiRevealRevision = this.revision
      this.request('revealAIRequestApiKey', { expectedRevision: aiRevealRevision }).then(function (data) {
        if (!self.disposed && token === self.revealToken && self.revision === aiRevealRevision && self.secretAction === 'keep') {
          self.revealedKey = data.apiKey
          self.showSecret = true
        }
      }).catch(function () {
        if (!self.disposed && token === self.revealToken) self.error = '凭据显示失败，请重新加载'
      })
    },
    save: function () {
      if (this.disposed || this.diagnosticBusy || this.saving || this.loading || this.uncertain || !this.metadata) {
        return Promise.resolve(false)
      }
      let self = this
      // 确认对话框与原生保存共用这份快照，等待期间的新编辑不混入本次提交。
      let aiSaveSnapshot = this.snapshot()
      let aiPayload = {
        config: JSON.parse(JSON.stringify(this.draft)),
        expectedRevision: this.revision,
        apiKeyAction: this.secretAction,
        apiKey: this.secretAction === 'replace' ? this.secretInput : undefined,
        credentialConfirmed: false
      }
      if (!aiPayload.config.baseUrl || !aiPayload.config.model || (
        aiPayload.apiKeyAction === 'replace' && !aiPayload.apiKey)) {
        this.error = '请填写 API 根地址、模型和待更换的 Key'
        return Promise.resolve(false)
      }
      this.saving = true
      this.revealToken++
      this.revealedKey = ''
      this.showSecret = false
      this.error = ''
      this.fieldErrors = {}
      let aiDestinationChanged = this.original.baseUrl !== aiPayload.config.baseUrl ||
        this.original.provider !== aiPayload.config.provider ||
        this.original.authMode !== aiPayload.config.authMode
      let aiNeedsCredentialConfirmation = (this.hasApiKey || aiPayload.apiKey) &&
        aiPayload.apiKeyAction !== 'clear' &&
        (aiPayload.apiKeyAction === 'replace' || aiDestinationChanged)
      let aiConfirmPromise = aiNeedsCredentialConfirmation
        ? vant.Dialog.confirm({
          title: '确认凭据归属',
          message: '旧地址：' + (this.original.baseUrl || '未配置') +
            '\n新地址：' + aiPayload.config.baseUrl +
            '\n确认本次 Key 属于新服务并允许向此地址发送？'
        })
        : Promise.resolve()
      return aiConfirmPromise.then(function () {
        aiPayload.credentialConfirmed = true
        if (/^http:\/\//.test(aiPayload.config.baseUrl)) {
          return vant.Dialog.confirm({
            title: 'HTTP 明文风险',
            message: '题目与 API Key 将明文传输。确认仅在可信本地环境使用？'
          }).then(function () {
            aiPayload.config.allowHttp = true
          })
        }
      }).then(function () {
        if (self.disposed) throw { code: 'PAGE_DISPOSED' }
        return self.request('saveAIRequestConfig', aiPayload)
      }).then(function (data) {
        if (self.disposed) {
          return false
        }
        // 回包只覆盖未继续编辑的草稿；否则推进已保存基线与 revision，
        // 保留较新的输入，离开前仍需处理这些未保存修改。
        if (self.snapshot() === aiSaveSnapshot) {
          self.accept(data)
        } else {
          self.revision = data.revision
          self.original = data.config
          self.ready = data.ready
          self.hasApiKey = data.hasApiKey
          self.baseline = JSON.stringify({ config: self.snapshotConfig(self.editable(data.config)), action: 'keep', key: '' })
        }
        vant.Toast(data.ready ? '已保存，下一次答题生效' : '凭据已清除，答题已停用')
        return true
      }).catch(function (error) {
        if (self.disposed) return false
        // 回调超时不代表原生写入失败，先重载确认状态，不自动重放保存。
        if (error && error.code === 'BRIDGE_TIMEOUT') {
          self.uncertain = true
        }
        self.error = error && error.code === 'AI_CONFIG_CONFLICT'
          ? '配置已被更新，请重新加载后再保存'
          : error && error.code === 'BRIDGE_TIMEOUT'
            ? '响应超时，请重新加载确认保存状态，不要重复保存'
            : '保存未完成，请检查字段或重新加载；草稿保留'
        self.fieldErrors = error && error.fieldErrors || {}
        return false
      }).then(function (saved) {
        if (!self.disposed) self.saving = false
        return saved
      })
    },
    confirmLeave: function () {
      if (this.disposed) return Promise.resolve(false)
      if (this.saving) {
        vant.Toast('请等待保存完成')
        return Promise.resolve(false)
      }
      if (this.diagnosticBusy) this.cancelDiagnostic()
      if (!this.dirty) {
        return Promise.resolve(true)
      }
      if (this.leaveResolve) {
        return Promise.resolve(false)
      }
      let self = this
      this.leaveDialog = true
      return new Promise(function (resolve) {
        self.leaveResolve = resolve
      })
    },
    finishLeave: function (allow) {
      this.leaveDialog = false
      let aiResolveLeave = this.leaveResolve
      this.leaveResolve = null
      if (aiResolveLeave) {
        aiResolveLeave(allow)
      }
    },
    saveAndLeave: function () {
      // 快速重复点击不能用第二次 save(false) 结束仍在保存的离开事务。
      if (this.saving || this.diagnosticBusy || this.disposed) return Promise.resolve(false)
      let self = this
      return this.save().then(function (ok) {
        self.finishLeave(ok && !self.dirty)
      })
    },
    discardAndLeave: function () {
      if (this.saving || this.disposed) return
      // 重置前也复用此入口；先恢复已保存基线，避免原生重置取消后留下伪状态。
      let aiSavedDraft = JSON.parse(this.baseline)
      this.draft = aiSavedDraft.config
      this.secretAction = aiSavedDraft.action
      this.secretInput = aiSavedDraft.key
      this.revealedKey = ''
      this.showSecret = false
      this.finishLeave(true)
    },
    cancelLeave: function () {
      if (this.saving) return
      this.finishLeave(false)
    },
    handleNativeBack: function () {
      // 根页面统一返回真实来源，不 push 首页制造反向历史。
      if (this.$root.requestConfigBack) this.$root.requestConfigBack(this)
      return true
    }
  },
  mounted: function () {
    this.$store.commit('setCurrentFields', ['ai_request_config'])
    this.$store.commit('setConfigChangedCallback', this.load)
    this.$root.aiConfigPage = this
    this.load()
  },
  beforeRouteLeave: function (to, from, next) {
    this.confirmLeave().then(function (ok) {
      next(ok)
    })
  },
  beforeDestroy: function () {
    this.cancelDiagnostic()
    if (this.diagnosticOperation && this.diagnosticOperation.abortWait) this.diagnosticOperation.abortWait()
    this.diagnosticEpoch++
    this.models = []
    this.modelsSignature = ''
    this.diagnosticSnapshot = ''
    this.disposed = true
    this.loadToken++
    this.revealToken++
    this.secretInput = ''
    this.revealedKey = ''
    this.showSecret = false
    this.finishLeave(false)
    if (this.$root.aiConfigPage === this) {
      this.$root.aiConfigPage = null
    }
    this.$store.commit('clearConfig')
  },
  template: `
  <div data-config-anchor="cfg-ai-service-page">
    <tip-block>
      仅支持 OpenAI-compatible Chat Completions 非流式。答题与 Agent 大脑/视觉配置独立；
      旧免费服务已停用，不会自动切换第三方。请求可能计费，题目会发送到所填服务。
    </tip-block>
    <tip-block>
      {{ready ? '当前配置就绪' : '当前答题未就绪，请配置服务'}}。
      旧答题渠道、Key 和模型不会自动继承，请重新配置。
    </tip-block>
    <tip-block v-if="error">{{error}}</tip-block>
    <div v-if="metadata" data-config-anchor="cfg-ai-service-form">
      <section class="ai-config-group">
      <h3>服务目标</h3>
      <van-field
        data-config-anchor="cfg-ai-service-provider"
        v-model="draft.provider"
        @input="onProviderInput"
        label="提供商标识"
        placeholder="DeepSeek / Kimi / ChatGLM / custom"
        :error-message="fieldErrors.provider"
      />
      <van-button data-config-anchor="cfg-ai-service-preset" :disabled="diagnosticBusy || saving || loading" @click="choosePreset">应用同名预设</van-button>
      <van-field
        data-config-anchor="cfg-ai-service-protocol"
        v-model="draft.protocol"
        label="协议类型"
        readonly
      />
      <van-field
        data-config-anchor="cfg-ai-service-baseurl"
        v-model="draft.baseUrl"
        label="API根地址"
        placeholder="https://example.com/v1"
        :error-message="fieldErrors.baseUrl"
      />
      <tip-block>最终请求地址：{{endpoint}}；保留网关前缀和版本路径，不自动添加 /v1。HTTP 保存时需确认明文风险。</tip-block>
      </section>
      <section class="ai-config-group">
      <h3>认证与 Key</h3>
      <van-radio-group
        data-config-anchor="cfg-ai-service-authmode"
        data-config-search-label="认证方式"
        v-model="draft.authMode"
        direction="horizontal"
      >
        <van-radio name="bearer">Bearer认证</van-radio>
        <van-radio name="none">明确无认证</van-radio>
      </van-radio-group>
      <van-radio-group
        data-config-anchor="cfg-ai-service-secret-action"
        data-config-search-label="API Key 保留、更换或清除"
        v-model="secretAction"
        direction="horizontal"
      >
        <van-radio name="keep">保留Key</van-radio>
        <van-radio name="replace">更换Key</van-radio>
        <van-radio name="clear">清除Key并停用</van-radio>
      </van-radio-group>
      <div data-config-anchor="cfg-ai-service-secret" data-config-search-label="API Key 密钥与显隐">
        <tip-block>{{hasApiKey ? '已保存 Key（默认隐藏）' : '尚未保存 Key'}}</tip-block>
        <van-field
          v-if="secretAction === 'replace'"
          data-config-anchor="cfg-ai-service-apikey"
          v-model="secretInput"
          :type="showSecret ? 'text' : 'password'"
          label="新API Key"
          :error-message="fieldErrors.apiKey"
          autocomplete="off"
        />
        <van-button data-config-anchor="cfg-ai-service-reveal" :disabled="diagnosticBusy || saving || loading" @click="reveal">显示/隐藏Key</van-button>
        <div v-if="showSecret && secretAction === 'keep'" style="word-break:break-all">{{revealedKey}}</div>
      </div>
      </section>
      <section class="ai-config-group">
      <h3>模型与连通验证</h3>
      <van-field data-config-anchor="cfg-ai-service-model" v-model="draft.model"
        label="模型ID" placeholder="手填 ID 或从加载列表选择" :error-message="fieldErrors.model" />
      <tip-block>诊断仅使用当前草稿，不会保存。加载模型不代表推理可用；验证会按当前参数和重试设置发送简短输入，可能计费，短输入不保证短输出。</tip-block>
      <div class="ai-config-actions">
        <van-button data-config-anchor="cfg-ai-service-models" data-config-search-label="加载模型列表" :disabled="diagnosticBusy || saving || loading || uncertain" @click="diagnose('models')">加载模型</van-button>
        <van-button data-config-anchor="cfg-ai-service-test" data-config-search-label="简短推理连通验证" :disabled="diagnosticBusy || saving || loading || uncertain" @click="diagnose('test')">简短推理验证</van-button>
        <van-button data-config-anchor="cfg-ai-service-diagnostic-cancel" v-if="diagnosticBusy" :disabled="diagnosticOperation && diagnosticOperation.cancelled" @click="cancelDiagnostic">取消诊断</van-button>
      </div>
      <p role="status" class="ai-config-status">{{diagnosticStatus}}</p>
      <van-button v-if="modelsCurrent && models.length" @click="modelsExpanded = !modelsExpanded">{{modelsExpanded ? '收起模型列表' : '展开模型列表'}}</van-button>
      <ul v-if="modelsCurrent && modelsExpanded && models.length" class="ai-config-model-list" aria-label="可选模型">
        <li v-for="id in models" :key="id"><span>{{id}}</span><van-button :disabled="diagnosticBusy || saving || loading" @click="selectModel(id)">选择此模型</van-button></li>
      </ul>
      </section>
      <section class="ai-config-group">
      <h3>请求参数</h3>
      <van-field
        data-config-anchor="cfg-ai-service-timeout"
        v-model="draft.timeoutSeconds"
        label="总超时(秒)"
        type="number"
        :placeholder="metadata.limits.timeoutSeconds.join('–')"
        :error-message="fieldErrors.timeoutSeconds"
      />
      <van-field
        data-config-anchor="cfg-ai-service-retry"
        v-model="draft.retryCount"
        label="重试次数"
        type="number"
        :placeholder="metadata.limits.retryCount.join('–')"
        :error-message="fieldErrors.retryCount"
      />
      <tip-block>重试次数不含首次请求；总超时包含所有尝试与等待。</tip-block>
      <van-field
        data-config-anchor="cfg-ai-service-temperature"
        v-model="draft.temperature"
        label="temperature"
        type="number"
        placeholder="可选，留空不发送"
        :error-message="fieldErrors.temperature"
      />
      <van-field
        data-config-anchor="cfg-ai-service-max-tokens"
        v-model="draft.maxTokens"
        label="max tokens"
        type="number"
        placeholder="可选，留空不发送"
        :error-message="fieldErrors.maxTokens"
      />
      </section>
    </div>
    <section class="ai-config-group" data-config-anchor="cfg-ai-service-reload">
      <h3>保存操作</h3>
      <div class="ai-config-actions">
      <van-button v-if="metadata"
        data-config-anchor="cfg-ai-service-save"
        type="primary"
        :loading="saving"
        :disabled="uncertain || loading || diagnosticBusy"
        @click="save"
      >保存AI配置</van-button>
      <van-button :disabled="saving || loading || diagnosticBusy" @click="reload">重新加载配置</van-button>
      </div>
    </section>
    <van-dialog v-model="leaveDialog" class="ai-config-leave-dialog" title="存在未保存修改"
      :show-confirm-button="false" :close-on-click-overlay="false" :close-on-popstate="false">
      <van-button
        data-config-anchor="cfg-ai-service-save-leave"
        :loading="saving"
        :disabled="diagnosticBusy"
        @click="saveAndLeave"
      >保存并离开</van-button>
      <van-button
        data-config-anchor="cfg-ai-service-discard"
        :disabled="saving"
        @click="discardAndLeave"
      >放弃修改</van-button>
      <van-button
        data-config-anchor="cfg-ai-service-cancel"
        :disabled="saving"
        @click="cancelLeave"
      >取消离开</van-button>
    </van-dialog>
  </div>`
}
