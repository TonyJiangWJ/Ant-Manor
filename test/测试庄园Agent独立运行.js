// 仅 Node 离线测试：不启动 Auto.js、模型请求或设备动作。
let manorAgentAssert = require('assert')
let manorAgentFs = require('fs')
let manorAgentPath = require('path')
let manorAgentVm = require('vm')
let manorAgentProfiles = require('../lib/agent/profiles/AgentProfiles.js')
let manorAgentEntry = require('../独立工具/Agent自动化助手.js')
let manorAgentRoot = manorAgentPath.resolve(__dirname, '..')
// Auto.js 模块加载上下文也不得自动启动入口或读取配置。
manorAgentVm.runInNewContext(manorAgentFs.readFileSync(manorAgentPath.join(manorAgentRoot, '独立工具/Agent自动化助手.js'), 'utf8'), {
  module: { exports: {} }, runtime: {}, floaty: {},
  engines: { myEngine: function () { return { getSource: function () { return '/project/可视化配置.js' } } } },
  require: function () { throw new Error('模块加载不应访问宿主依赖') }
})
let manorAgentProfileDir = manorAgentPath.join(manorAgentRoot, 'config_data/agent_profiles')
let manorAgentRegistry = new manorAgentProfiles.TaskRegistry({ baseDir: manorAgentProfileDir })

;['default', 'manual_goal'].forEach(function (id) {
  let raw = JSON.parse(manorAgentFs.readFileSync(manorAgentPath.join(manorAgentProfileDir, id + '.json'), 'utf8'))
  let result = manorAgentProfiles.validate(raw, id)
  manorAgentAssert.deepStrictEqual(result.errors, [])
  manorAgentAssert.strictEqual(result.success, true)
  manorAgentAssert.strictEqual(result.warnings.length, 0)
  manorAgentAssert(!/apiKey|api_key|Ant-Forest|workflowV2/.test(JSON.stringify(raw)))
  manorAgentAssert(manorAgentRegistry.get(id))
})
manorAgentAssert.deepStrictEqual(manorAgentRegistry.listCandidates().map(function (p) { return p.taskId }).sort(), ['default', 'manual_goal'])
let manorAgentTools = require('../lib/mcp/ToolRegistry.js').list().map(function (tool) { return tool.name })
manorAgentRegistry.listCandidates().forEach(function (profile) {
  profile.tools.forEach(function (tool) { manorAgentAssert(manorAgentTools.indexOf(tool) >= 0) })
})
let manorAgentInvalid = manorAgentRegistry.get('manual_goal')
manorAgentInvalid.observe.includeOcr = false
manorAgentAssert.strictEqual(manorAgentProfiles.validate(manorAgentInvalid, 'manual_goal').success, false)
manorAgentAssert.strictEqual(manorAgentRegistry.get('manual_goal').observe.includeOcr, true)

function fixture (overrides) {
  let jobs = []
  let logs = []
  let stats = { add: 0, remove: 0, run: 0, shutdown: 0, interrupt: 0 }
  let options = Object.assign({
    execute: function (job) { jobs.push(job) },
    currentThread: function () { return {} },
    sleep: function () {},
    status: function (text) { logs.push(text) },
    updateButtons: function () {},
    loadSettings: function () { return { enabled: true } },
    selectProfile: function () { return manorAgentRegistry.get('manual_goal') },
    inputGoal: function () { return 'private-target-sentinel' },
    ensurePermissions: function () { return true },
    addQueue: function () { stats.add++ },
    removeQueue: function () { stats.remove++ },
    shutdownPool: function () { stats.shutdown++; jobs.length = 0 },
    interrupt: function () { stats.interrupt++ },
    run: function () { stats.run++; return { success: true, message: 'private-response-sentinel' } }
  }, overrides || {})
  let helper = manorAgentEntry.createHelper(options)
  manorAgentAssert.strictEqual(stats.run, 0)
  return { helper: helper, jobs: jobs, logs: logs, stats: stats }
}
let active
active = fixture({ run: function (settings, profile, goal, controller) {
  active.stats.run++
  manorAgentAssert.strictEqual(active.helper.start(), false)
  manorAgentAssert.strictEqual(active.helper.togglePause(), true)
  manorAgentAssert.strictEqual(controller.paused, true)
  manorAgentAssert.strictEqual(active.helper.togglePause(), true)
  manorAgentAssert.strictEqual(controller.paused, false)
  controller.onLlmResponse(1, 'private-response-sentinel')
  controller.onParseError(1, { raw: 'private-response-sentinel' })
  manorAgentAssert.strictEqual(active.helper.cancel(), true)
  manorAgentAssert.strictEqual(controller.isCancelled(), true)
  manorAgentAssert.strictEqual(active.helper.start(), false)
  return { cancelled: true, message: 'private-target-sentinel' }
} })
manorAgentAssert.strictEqual(active.helper.start(), true)
manorAgentAssert.strictEqual(active.helper.start(), false)
active.jobs.shift()()
manorAgentAssert.strictEqual(active.helper.getState(), 'IDLE')
manorAgentAssert.strictEqual(active.stats.remove, 1)
manorAgentAssert(!/private-/.test(active.logs.join(' ')))
active.helper.start()
active.helper.close()
active.helper.close()
manorAgentAssert.strictEqual(active.jobs.length, 0)
manorAgentAssert.strictEqual(active.stats.shutdown, 1)
manorAgentAssert.strictEqual(active.helper.start(), false)

;[
  { loadSettings: function () { return { enabled: false } } },
  { selectProfile: function () { return null } },
  { inputGoal: function () { return '' } },
  { ensurePermissions: function () { return false } }
].forEach(function (overrides) {
  let test = fixture(overrides)
  test.helper.start()
  test.jobs.shift()()
  manorAgentAssert.strictEqual(test.stats.add, 0)
  manorAgentAssert.strictEqual(test.stats.run, 0)
  manorAgentAssert.strictEqual(test.helper.getState(), 'IDLE')
})
let failed = fixture({ run: function () { throw new Error('private-response-sentinel') } })
failed.helper.start()
failed.jobs.shift()()
manorAgentAssert.strictEqual(failed.stats.remove, 1)
manorAgentAssert(!/private-/.test(failed.logs.join(' ')))
let rejected = fixture({ execute: function () { throw new Error('rejected') } })
manorAgentAssert.strictEqual(rejected.helper.start(), false)
manorAgentAssert.strictEqual(rejected.helper.getState(), 'IDLE')
let cancelled = fixture()
cancelled.helper.start()
cancelled.helper.cancel()
cancelled.jobs.shift()()
manorAgentAssert.strictEqual(cancelled.stats.run, 0)
let closing
closing = fixture({ run: function () { closing.helper.close(); return { cancelled: true } } })
closing.helper.start()
closing.jobs.shift()()
manorAgentAssert.strictEqual(closing.stats.interrupt, 1)
manorAgentAssert.strictEqual(closing.stats.remove, 1)
manorAgentAssert.strictEqual(closing.helper.getState(), 'CLOSED')

// 在沙盒提供配置/日志和 HTTP 假对象，只验证纯适配与回收，不访问网络。
let visionLogs = []
let visionSource = manorAgentFs.readFileSync(manorAgentPath.join(manorAgentRoot, 'lib/BigModelVisionUtil.js'), 'utf8')
manorAgentAssert(!/\bconst\b|debugForDev/.test(visionSource))
let sandbox = {
  module: { exports: {} }, runtime: {}, global: {},
  require: function (id) {
    if (id === '../config.js') return function () { return { config: { chatglm_api_key: 'legacy-test-only' } } }
    if (id === './SingletonRequirer.js') return function () {
      return function () { return {
        debugInfo: function (text) { visionLogs.push(text) },
        warnInfo: function (text) { visionLogs.push(text) },
        errorInfo: function (text) { visionLogs.push(text) }
      } }
    }
    if (id === './agent/model/VisionClient.js') return require('../lib/agent/model/VisionClient.js')
    throw new Error('Unexpected dependency')
  },
  images: { clip: function () { return { width: 100, height: 200, recycle: function () { recycled++ } } }, toBase64: function () { return 'test-image' } }
}
let recycled = 0
manorAgentVm.runInNewContext(visionSource, sandbox)
let vision = sandbox.module.exports
manorAgentAssert.strictEqual(vision.getApiKey({ apiKey: '' }), '')
manorAgentAssert.strictEqual(vision.getApiKey({ apiKey: undefined }), '')
manorAgentAssert.strictEqual(vision.getApiKey({ apiKeySource: 'vision.apiKey' }), '')
manorAgentAssert.strictEqual(vision.getApiKey({ baseUrl: 'https://example.invalid/v1' }), '')
manorAgentAssert.strictEqual(vision.getApiKey({ apiKey: 'agent-test-only' }), 'agent-test-only')
manorAgentAssert.strictEqual(vision.buildRequest('image', 'prompt', { apiKey: '' }), null)
manorAgentAssert.strictEqual(vision.inspectResponse('private-response-sentinel').success, false)
vision.inspectResponse(JSON.stringify({ choices: [{ message: { content: 'private-response-sentinel' } }] }))
vision.requestImageBase64 = function () { return { success: true, content: 'private-response-sentinel', coordinates: { x: 2, y: 3 } } }
let coordinate = vision.recognizeWithBounds({}, [10, 20, 100, 200], 'private-target-sentinel', { apiKey: 'agent-test-only' })
manorAgentAssert.strictEqual(coordinate.coordinate.x, 12)
manorAgentAssert.strictEqual(coordinate.coordinate.y, 23)
manorAgentAssert.strictEqual(recycled, 1)
vision.requestCoordinateBase64('image', 'prompt', {})
manorAgentAssert(!/private-|legacy-test-only|agent-test-only/.test(JSON.stringify(visionLogs)))

console.log('通过：Hybrid 模板/TaskRegistry 候选、工具授权、独立会话控制/清理、Vision 凭据隔离/安全日志/图像回收（离线）')
