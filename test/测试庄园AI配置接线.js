const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const rules = require('../lib/AIRequestConfig.js')
const settings = require('../lib/agent/Settings.js')
const root = path.resolve(__dirname, '..')
const configSource = fs.readFileSync(path.join(root, 'config.js'), 'utf8')
assert.match(configSource, /ai_request_config: require\('\.\/lib\/AIRequestConfig\.js'\)\.getDefaults\(\)/)
assert.match(configSource, /securityFields: \['ai_request_config', 'agent_settings'\]/)
assert.strictEqual(settings.resolve().enabled, false)
assert.strictEqual(settings.resolve().brain.apiKey, '')
assert.strictEqual(settings.resolve().vision.apiKey, '')
assert.match(configSource, /chick_config_version/)
assert.match(configSource, /manor_lite\.onnx/)

let record = Object.assign(rules.getDefaults(), {
  revision: 1,
  baseUrl: 'https://example.test/v1',
  credentialBaseUrl: 'https://example.test/v1',
  model: 'synthetic-model',
  apiKey: 'synthetic-secret'
})
let failLoad = false
let failNotify = false
const replies = []
const notifications = []
const warnings = []
const config = {
  loadAIRequestConfig: () => {
    if (failLoad) throw new Error('synthetic-private-error')
    return record
  },
  saveAIRequestConfig: input => {
    record = rules.prepareSave(record, input)
    return record
  }
}
const bridgeSource = fs.readFileSync(path.join(root, 'lib/ProjectBridgeHandler.js'), 'utf8')
const sandbox = {
  module: { exports: {} }, runtime: {}, global: {},
  require: name => {
    if (name.includes('AIRequestConfig')) return rules
    if (name.includes('SingletonRequirer')) return () => key => key === 'ProcessShare' ? sandbox.processShare : {}
    if (name.includes('AlipayAccountManage')) return {}
    return () => ({ config })
  },
  processShare: {
    setBufferSize: function () { return this },
    postInfo: message => {
      if (failNotify) throw new Error('synthetic-private-error')
      notifications.push(JSON.parse(message))
    }
  },
  console: { warn: message => warnings.push(message) },
  postMessageToWebView: reply => replies.push(reply)
}
vm.runInNewContext(bridgeSource, sandbox)
const bridge = sandbox.module.exports({}, sandbox.postMessageToWebView)
assert.match(fs.readFileSync(path.join(root, 'lib/BridgeHandler.js'), 'utf8'), /ProjectBridgeHandler\(bridgeHandler, postMessageToWebView\)/)
const response = () => replies.pop().data
bridge.loadAIRequestConfig({}, 1)
const publicView = response()
assert.strictEqual(publicView.success, true)
assert.strictEqual(publicView.data.hasApiKey, true)
assert.ok(!JSON.stringify(publicView).includes('synthetic-secret'))
bridge.saveAIRequestConfig({ expectedRevision: 0 }, 2)
assert.strictEqual(response().error.code, 'AI_CONFIG_CONFLICT')
bridge.saveAIRequestConfig({ expectedRevision: 1, config: { baseUrl: 'https://other.test/v1' } }, 3)
assert.strictEqual(response().success, false)
bridge.saveAIRequestConfig({ expectedRevision: 1, apiKeyAction: 'replace', apiKey: 'synthetic-replacement', credentialConfirmed: true }, 4)
assert.strictEqual(response().success, true)
assert.deepStrictEqual(Object.keys(notifications[0]), ['ai_request_config'])
assert.strictEqual(notifications[0].ai_request_config, 2)
bridge.revealAIRequestApiKey({ expectedRevision: 1 }, 5)
assert.strictEqual(response().error.code, 'AI_CONFIG_CONFLICT')
bridge.revealAIRequestApiKey({ expectedRevision: 2 }, 6)
assert.strictEqual(response().data.apiKey, 'synthetic-replacement')
failNotify = true
bridge.saveAIRequestConfig({ expectedRevision: 2, apiKeyAction: 'keep' }, 7)
assert.strictEqual(response().success, true)
assert.strictEqual(record.revision, 3)
assert.ok(warnings.length > 0)
bridge.saveAIRequestConfig({ expectedRevision: 3, apiKeyAction: 'clear' }, 8)
assert.strictEqual(response().data.ready, false)
assert.strictEqual(record.apiKey, '')
failLoad = true
bridge.loadAIRequestConfig({}, 9)
const failed = response()
assert.strictEqual(failed.success, false)
assert.ok(!JSON.stringify(failed).includes('synthetic-private-error'))
assert.ok(!JSON.stringify(notifications).includes('synthetic-secret'))
assert.ok(!JSON.stringify(warnings).includes('synthetic-private-error'))
for (const file of ['core/FodderCollector.js', 'core/VillageRunner.js', '独立工具/AI答题辅助.js']) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  assert.match(text, /AiUtil\.getQuestionInfo\(\)/)
  assert.ok(!/getQuestionInfo\(ai_type/.test(text))
}
console.log('Manor AI defaults/Bridge/revision/key-actions/safe-errors/call-sites passed (host persistence not tested)')
