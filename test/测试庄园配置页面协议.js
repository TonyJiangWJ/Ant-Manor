// 离线 Options API/Bridge 协议测试，不加载 DOM、设备或网络。
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const rules = require('../lib/AIRequestConfig.js')
const agentRules = require('../lib/agent/Settings.js')
const root = path.resolve(__dirname, '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')
const clone = value => JSON.parse(JSON.stringify(value))
const pending = []
const timers = new Map()
let timerId = 0
const confirms = []
let cancelConfirm = false
const sandbox = {
  mixin_methods: {}, mixin_common: {},
  $app: { invoke: (name, payload, callback) => pending.push({ name, payload, callback }) },
  vant: { Toast: () => {}, Dialog: { confirm: options => {
    confirms.push(options.title)
    return cancelConfirm ? Promise.reject() : Promise.resolve()
  } } },
  setTimeout: callback => { timers.set(++timerId, callback); return timerId },
  clearTimeout: id => timers.delete(id)
}
function component(name) {
  vm.runInNewContext(read('vue_configs/js/components/configuration/' + name + '.js') + '\nthis.options = ' + name, sandbox)
  const options = sandbox.options
  const page = options.data()
  Object.keys(options.methods).forEach(key => { page[key] = options.methods[key].bind(page) })
  Object.keys(options.computed || {}).forEach(key => Object.defineProperty(page, key, { get: options.computed[key].bind(page) }))
  page.$store = { commit: () => {} }
  page.$root = {}
  page.$router = { push: () => {} }
  return { page, options }
}
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
function take(name) {
  const index = pending.findIndex(request => request.name === name)
  assert.ok(index >= 0, 'Missing request: ' + name)
  return pending.splice(index, 1)[0]
}
let record = Object.assign(rules.getDefaults(), {
  revision: 1, baseUrl: 'https://example.test/v1', credentialBaseUrl: 'https://example.test/v1',
  model: 'synthetic-model', apiKey: 'synthetic-ai-key'
})
function saveReply(request) {
  try {
    record = rules.prepareSave(record, clone(request.payload))
    request.callback({ success: true, data: rules.toPublicView(record) })
  } catch (error) {
    request.callback({ success: false, error: { code: error.code, message: '安全保存失败', fieldErrors: error.fieldErrors } })
  }
}
async function testAiNumericFieldSemantics(ai, options) {
  const values = { timeoutSeconds: 30, retryCount: 0, temperature: 0.5, maxTokens: 1024 }
  const data = rules.toPublicView(Object.assign({}, record, values))
  ai.accept(data)
  assert.strictEqual(ai.dirty, false)
  Object.keys(values).forEach(field => { ai.draft[field] = String(values[field]) })
  assert.strictEqual(ai.dirty, false, 'Vant mount emits equivalent numeric strings without edits')
  assert.strictEqual(await ai.confirmLeave(), true)
  assert.strictEqual(ai.leaveDialog, false)
  Object.keys(values).forEach(field => { ai.draft[field] = values[field].toFixed(2) })
  assert.strictEqual(ai.dirty, false, 'Equivalent numeric formatting stays clean')
  assert.strictEqual(data.config.timeoutSeconds, 30, 'Snapshot must not mutate loaded config')

  for (const field of Object.keys(values)) {
    for (const value of [values[field] + 1, '', ' ', 'invalid', 'NaN', 'Infinity', null, NaN, Infinity]) {
      ai.accept(data)
      ai.draft[field] = value
      assert.strictEqual(ai.dirty, true, field + ': different or invalid input stays dirty')
      const leaving = ai.confirmLeave()
      assert.strictEqual(ai.leaveDialog, true)
      ai.discardAndLeave()
      Object.keys(values).forEach(key => { ai.draft[key] = String(values[key]) })
      assert.strictEqual(await leaving, true)
      assert.strictEqual(ai.dirty, false, field + ': Vant re-emits after discard without a new edit')
      let allowed
      options.beforeRouteLeave.call(ai, {}, {}, value => { allowed = value })
      await tick()
      assert.strictEqual(allowed, true, 'Route guard must not start a second pending confirmation')
      assert.strictEqual(ai.leaveDialog, false)
      assert.strictEqual(ai.leaveResolve, null)
    }
  }

  for (const field of ['temperature', 'maxTokens']) {
    ai.accept(rules.toPublicView(Object.assign({}, record, { [field]: null })))
    ai.draft[field] = ''
    assert.strictEqual(ai.dirty, false, field + ': optional unset value remains unset in Vant')
    ai.draft[field] = 'invalid'
    assert.strictEqual(ai.dirty, true, field + ': invalid optional input must not become unset')
  }
}
async function testAiProviderAutofill(ai, options) {
  const services = [
    { names: ['DeepSeek', ' deepSEEK '], url: 'https://api.deepseek.com' },
    { names: ['Kimi', ' kimi ', 'Moonshot', ' MOONSHOT '], url: 'https://api.moonshot.cn/v1' },
    { names: ['mimo', 'MiMo', ' MIMO '], url: 'https://api.xiaomimimo.com/v1' },
    { names: ['ChatGLM', ' chatGLM ', 'GLM', ' glm ', 'Zhipu', ' ZHIPU ', '智谱', ' 智谱 ', 'chatgml', ' CHATGML '], url: 'https://open.bigmodel.cn/api/paas/v4' }
  ]
  assert.deepStrictEqual(rules.getMetadata().presets.filter(preset => preset.provider === 'mimo'), [
    { provider: 'mimo', baseUrl: 'https://api.xiaomimimo.com/v1', model: '' }
  ], 'MiMo metadata has exactly one preset, no aliases and no default model')
  const data = rules.toPublicView(Object.assign({}, record, { provider: 'Kimi', baseUrl: '' }))
  const providerField = options.template.match(/<van-field\s[^>]*v-model="draft.provider"[^>]*\/>/)[0]
  const handler = providerField.match(/@input="([^"]+)"/)[1]
  const input = name => {
    ai.draft.provider = name // Vue v-model updates before the input listener.
    ai[handler](name)
  }
  assert.ok(!options.watch['draft.provider'] && !options.watch.draft, 'No provider/draft watcher may fill during load')
  const pendingCount = pending.length
  const confirmCount = confirms.length
  for (const service of services) {
    for (const name of service.names) {
      for (const emptyUrl of ['', ' \t\n ']) {
        ai.accept(data)
        ai.draft.baseUrl = emptyUrl
        ai.secretAction = 'replace'
        ai.secretInput = 'synthetic-autofill-key'
        ai.revealedKey = 'synthetic-shown-key'
        ai.showSecret = true
        const before = clone(ai.draft)
        const original = JSON.stringify(ai.original)
        const baseline = ai.baseline
        input(name)
        assert.strictEqual(ai.draft.baseUrl, service.url, name)
        assert.deepStrictEqual(clone(ai.draft), Object.assign(before, { provider: name, baseUrl: service.url }))
        assert.strictEqual(ai.secretAction, 'replace')
        assert.strictEqual(ai.secretInput, 'synthetic-autofill-key')
        assert.strictEqual(ai.revealedKey, 'synthetic-shown-key')
        assert.strictEqual(ai.showSecret, true)
        assert.strictEqual(ai.hasApiKey, true)
        assert.strictEqual(JSON.stringify(ai.original), original)
        assert.strictEqual(ai.baseline, baseline)
        assert.strictEqual(ai.dirty, true)
      }
      for (const url of [' https://custom.test/prefix/v2/ ', service.url, 'invalid-url', '0']) {
        ai.accept(data)
        ai.draft.baseUrl = url
        input(name)
        assert.strictEqual(ai.draft.baseUrl, url, 'Preserve every nonblank address verbatim')
      }
    }
  }
  for (const name of ['custom', '', ' ', 'DeepSeek proxy', 'my-kimi', 'chatglm-extra', 'moonshot.cn', '智谱AI',
    'my-mimo', 'mimo-proxy', 'mimosa', 'xiaomimimo', 'Mi Mo', '小米']) {
    ai.accept(data)
    input(name)
    assert.strictEqual(ai.draft.baseUrl, '', 'Only exact aliases match: ' + name)
  }
  for (const service of services) {
    const name = service.names[0]
    ai.accept(data)
    ai[handler](name) // Input may arrive before v-model updates the provider.
    assert.strictEqual(ai.draft.provider, data.config.provider)
    assert.strictEqual(ai.draft.baseUrl, service.url)
    input('Kimi')
    assert.strictEqual(ai.draft.baseUrl, service.url, 'A previous autofill is also a nonblank address')
    input(name)
    ai.draft.baseUrl = ''
    await tick()
    assert.strictEqual(ai.draft.baseUrl, '', 'Clearing only the URL must not fill it back')
    input(name)
    assert.strictEqual(ai.draft.baseUrl, service.url)
  }
  assert.strictEqual(pending.length, pendingCount, 'Autofill makes no Bridge request or save')
  assert.strictEqual(confirms.length, confirmCount, 'Autofill requires no overwrite confirmation')
  for (const service of services) {
    const name = service.names[0]
    for (const flag of ['loading', 'saving', 'diagnosticBusy', 'disposed']) {
      ai.accept(data)
      ai[flag] = true
      input(name)
      assert.strictEqual(ai.draft.baseUrl, '', flag + ': ignore input while unavailable')
      ai[flag] = false
    }
    ai.accept(data)
    ai.metadata = null
    input(name)
    assert.strictEqual(ai.draft.baseUrl, '', 'Ignore input before metadata is loaded')

    const saved = rules.toPublicView(Object.assign({}, record, { provider: name, baseUrl: '' }))
    ai.accept(saved)
    assert.strictEqual(ai.draft.baseUrl, '')
    assert.strictEqual(ai.dirty, false, 'Accepting a known provider with an empty URL stays clean')
    let loading = ai.load()
    take('loadAIRequestConfig').callback({ success: true, data: saved })
    assert.strictEqual(await loading, true)
    assert.strictEqual(ai.draft.baseUrl, '')
    assert.strictEqual(ai.dirty, false)
    input(name)
    const leaving = ai.confirmLeave()
    ai.discardAndLeave()
    assert.strictEqual(await leaving, true)
    await tick()
    assert.strictEqual(ai.draft.provider, name)
    assert.strictEqual(ai.draft.baseUrl, '')
    assert.strictEqual(ai.dirty, false, 'Discard restores the empty baseline without filling')
    input(name)
    loading = ai.reload()
    await tick()
    take('loadAIRequestConfig').callback({ success: true, data: saved })
    await loading
    assert.strictEqual(ai.draft.baseUrl, '')
    assert.strictEqual(ai.dirty, false, 'Reload does not autofill a saved empty URL')
  }

  // Manual presets still require confirmation and explicitly overwrite URL/model.
  for (const service of services) {
    for (const name of service.names) {
      ai.accept(rules.toPublicView(record))
      ai.draft.provider = name
      const before = ai.snapshot()
      const count = confirms.length
      ai.choosePreset()
      assert.strictEqual(ai.snapshot(), before, 'No overwrite before confirmation resolves')
      await tick()
      assert.strictEqual(confirms[count], '应用预设')
      assert.strictEqual(ai.draft.provider, name)
      assert.strictEqual(ai.draft.baseUrl, service.url)
      assert.strictEqual(ai.draft.model, '')
      assert.strictEqual(ai.secretAction, 'keep')
      assert.strictEqual(ai.secretInput, '')
    }
  }
  for (const service of services) {
    for (const name of service.names) {
      ai.accept(rules.toPublicView(record))
      ai.draft.provider = name
      ai.secretAction = 'replace'
      ai.secretInput = 'synthetic-cancel-key'
      const beforeCancel = ai.snapshot()
      const baseline = ai.baseline
      cancelConfirm = true
      ai.choosePreset()
      await tick()
      cancelConfirm = false
      assert.strictEqual(ai.snapshot(), beforeCancel, 'Cancelled preset must preserve the draft')
      assert.strictEqual(ai.baseline, baseline)
      assert.strictEqual(ai.secretAction, 'replace')
      assert.strictEqual(ai.secretInput, 'synthetic-cancel-key')
    }
  }

  // An autofilled destination still goes through the existing credential confirmation.
  for (const service of services) {
    for (const action of ['keep', 'replace']) {
      ai.accept(data)
      ai.secretAction = action
      if (action === 'replace') ai.secretInput = 'synthetic-autofill-key'
      input(service.names[0])
      const count = confirms.length
      cancelConfirm = true
      assert.strictEqual(await ai.save(), false)
      cancelConfirm = false
      assert.strictEqual(confirms[count], '确认凭据归属')
      assert.strictEqual(pending.length, pendingCount, 'Cancelled credential confirmation must not save')
      const saving = ai.save()
      await tick()
      const request = take('saveAIRequestConfig')
      assert.strictEqual(request.payload.config.baseUrl, service.url)
      assert.strictEqual(request.payload.config.model, record.model)
      assert.strictEqual(request.payload.config.provider, service.names[0])
      assert.strictEqual(request.payload.apiKeyAction, action)
      assert.strictEqual(request.payload.apiKey, action === 'replace' ? 'synthetic-autofill-key' : undefined)
      assert.strictEqual(request.payload.credentialConfirmed, true)
      request.callback({ success: false, error: { code: 'SYNTHETIC_OFFLINE_FAILURE' } })
      assert.strictEqual(await saving, false)
    }
  }
  assert.strictEqual(pending.length, pendingCount)
}
async function run() {
  const { page: ai, options: aiOptions } = component('AIServiceConfig')
  await testAiProviderAutofill(ai, aiOptions)
  await testAiNumericFieldSemantics(ai, aiOptions)
  ai.accept(rules.toPublicView(record))
  assert.ok(!JSON.stringify(ai.draft).includes('synthetic-ai-key'))
  assert.deepStrictEqual(Object.keys(ai.draft).sort(), rules.getMetadata().editableFields.slice().sort())
  assert.strictEqual(aiOptions.mixins[0], sandbox.mixin_methods)
  let saving = ai.save()
  assert.strictEqual(await ai.save(), false)
  await tick()
  let request = take('saveAIRequestConfig')
  assert.strictEqual(request.payload.apiKeyAction, 'keep')
  assert.strictEqual(request.payload.expectedRevision, 1)
  saveReply(request)
  assert.strictEqual(await saving, true)
  ai.secretAction = 'replace'
  ai.secretInput = 'synthetic-new-ai'
  ai.draft.baseUrl = 'http://local.test/v1'
  confirms.length = 0
  saving = ai.save()
  await tick()
  request = take('saveAIRequestConfig')
  assert.deepStrictEqual(confirms, ['确认凭据归属', 'HTTP 明文风险'])
  assert.strictEqual(request.payload.credentialConfirmed, true)
  assert.strictEqual(request.payload.config.allowHttp, true)
  saveReply(request)
  assert.strictEqual(await saving, true)
  ai.reveal()
  const reveal = take('revealAIRequestApiKey')
  ai.secretAction = 'clear'
  aiOptions.watch.secretAction.call(ai)
  reveal.callback({ success: true, data: { apiKey: 'synthetic-new-ai' } })
  await tick()
  assert.strictEqual(ai.showSecret, false)
  saving = ai.save()
  await tick()
  request = take('saveAIRequestConfig')
  assert.strictEqual(request.payload.apiKeyAction, 'clear')
  saveReply(request)
  await saving
  assert.strictEqual(ai.hasApiKey, false)
  ai.draft.model = 'changed-model'
  ai.secretAction = 'replace'
  ai.secretInput = 'synthetic-cancelled-key'
  cancelConfirm = true
  saving = ai.save()
  await saving
  cancelConfirm = false
  assert.ok(!pending.some(item => item.name === 'saveAIRequestConfig'))
  assert.strictEqual(ai.draft.model, 'changed-model')
  saving = ai.save()
  await tick()
  request = take('saveAIRequestConfig')
  record.revision++
  saveReply(request)
  assert.strictEqual(await saving, false)
  assert.ok(ai.error.includes('重新加载'))
  const loading = ai.load()
  request = take('loadAIRequestConfig')
  ai.draft.model = 'newer-edit'
  request.callback({ success: true, data: rules.toPublicView(record) })
  await loading
  assert.strictEqual(ai.draft.model, 'newer-edit')
  saving = ai.save()
  await tick()
  request = take('saveAIRequestConfig')
  ai.draft.model = 'latest-edit'
  record.revision = ai.revision
  saveReply(request)
  await saving
  assert.strictEqual(ai.draft.model, 'latest-edit')
  assert.strictEqual(ai.dirty, true)
  let leaving = ai.confirmLeave()
  ai.cancelLeave()
  assert.strictEqual(await leaving, false)
  leaving = ai.confirmLeave()
  ai.discardAndLeave()
  assert.strictEqual(await leaving, true)
  saving = ai.save()
  await tick()
  request = take('saveAIRequestConfig')
  const timeout = Array.from(timers.values()).pop()
  timeout()
  assert.strictEqual(await saving, false)
  assert.strictEqual(ai.uncertain, true)
  assert.strictEqual(await ai.save(), false)
  request.callback({ success: true, data: rules.toPublicView(record) })
  await tick()
  assert.strictEqual(ai.uncertain, true)
  aiOptions.beforeDestroy.call(ai)
  assert.strictEqual(ai.secretInput, '')
  assert.strictEqual(await ai.save(), false)

  const { page: agent, options: agentOptions } = component('AgentConfig')
  agent.onConfigLoad({ agent_settings: agentRules.resolve() })
  assert.strictEqual(agentOptions.mixins[0], sandbox.mixin_common)
  let settings = agent.buildSettings()
  assert.ok(!Object.hasOwn(settings.brain, 'apiKey'))
  assert.ok(!Object.hasOwn(settings.vision, 'apiKey'))
  agent.brainKey = 'synthetic-brain'
  agent.visionKey = 'synthetic-vision'
  assert.strictEqual(agent.doSaveConfigs(), true)
  assert.strictEqual(agent.doSaveConfigs(), false)
  request = take('saveConfigs')
  assert.deepStrictEqual(Object.keys(request.payload), ['agent_settings'])
  assert.strictEqual(request.payload.agent_settings.brain.apiKey, 'synthetic-brain')
  assert.strictEqual(request.payload.agent_settings.vision.apiKey, 'synthetic-vision')
  agent.brainKey = 'newer-brain'
  request.callback({ success: true })
  assert.strictEqual(agent.brainKey, 'newer-brain')
  assert.strictEqual(agent.visionKey, '')
  agent.clearBrainKey = agent.clearVisionKey = true
  settings = agent.buildSettings()
  assert.strictEqual(settings.brain.apiKey, '')
  assert.strictEqual(settings.vision.apiKey, '')
  agent.doSaveConfigs()
  request = take('saveConfigs')
  agent.onConfigLoad({ agent_settings: agentRules.resolve() })
  agent.brainKey = 'after-reset'
  request.callback({ success: true })
  assert.strictEqual(agent.brainKey, 'after-reset')
  agent.loadConfigs()
  request = take('loadConfigs')
  agent.visionKey = 'newer-vision'
  request.callback({ agent_settings: agentRules.resolve() })
  assert.strictEqual(agent.visionKey, 'newer-vision')
  agent.doSaveConfigs()
  request = take('saveConfigs')
  request.callback({ success: false, message: 'synthetic-private-error' })
  assert.ok(!agent.saveError.includes('synthetic-private-error'))
  agent.doSaveConfigs()
  request = take('saveConfigs')
  Array.from(timers.values()).pop()()
  assert.strictEqual(agent.uncertain, true)
  assert.strictEqual(agent.doSaveConfigs(), false)
  request.callback({ success: true })
  assert.strictEqual(agent.uncertain, true)
  agent.loadConfigs()
  request = take('loadConfigs')
  request.callback({ agent_settings: agentRules.resolve() })
  assert.strictEqual(agent.uncertain, false)
  agentOptions.beforeDestroy.call(agent)
  assert.strictEqual(agent.doSaveConfigs(), true, 'Existing mixin destroyed save remains available')
  request = take('saveConfigs')
  agentOptions.destroyed.call(agent)
  request.callback({ success: true })
  assert.strictEqual(agent.brainKey, '')
  assert.strictEqual(agent.visionKey, '')
  const agentText = read('vue_configs/js/components/configuration/AgentConfig.js')
  assert.ok(!/openWorkflowConfig|openAgentHistory|openAgentExperiences|\/agent\/(workflow|history|experiences)/.test(agentText))
  const router = read('vue_configs/js/routerIndex.js')
  const loader = read('vue_configs/js/jsLoader.js')
  for (const name of ['AIServiceConfig', 'AgentConfig']) {
    assert.ok(router.includes('component: ' + name))
    assert.ok(loader.includes('/' + name + '.js'))
  }
  assert.ok(read('vue_configs/js/components/configuration/QuestionAnswer.js').includes("$router.push('/advance/ai')"))
  assert.ok(read('vue_configs/js/components/common.js').includes('this.saveConfigs()'))
  console.log('Manor settings UI protocols passed: AI actions/revision/confirmation/late replies; Agent lifecycle/independent keys; no DOM or host persistence tested')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
