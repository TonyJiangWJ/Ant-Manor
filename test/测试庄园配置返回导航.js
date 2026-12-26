// 离线根导航 + 真实 AI/QA Options API fixture，不运行设备、网络或 DOM。
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const rules = require('../lib/AIRequestConfig.js')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve() }
let options
const timers = new Map()
let serial = 0
const bridge = { invoke: () => {} }
const context = { mixin_methods: {}, mixin_common: {}, window: {}, console: { log: () => {} }, Promise,
  router: {}, store: {}, Vue: function (value) { options = value }, $app: bridge,
  vant: { Toast: () => {}, Dialog: { confirm: () => Promise.resolve() } },
  setTimeout: fn => { timers.set(++serial, fn); return serial }, clearTimeout: id => timers.delete(id) }
context.Vue.use = () => {}
vm.createContext(context)
vm.runInContext(read('vue_configs/js/components/configuration/AIServiceConfig.js'), context)
vm.runInContext(read('vue_configs/js/components/configuration/QuestionAnswer.js'), context)
vm.runInContext(read('vue_configs/js/app.js'), context)
const ai = vm.runInContext('AIServiceConfig', context)
const qa = vm.runInContext('QuestionAnswer', context)
const data = () => rules.toPublicView(Object.assign(rules.getDefaults(), { revision: 1, baseUrl: 'https://synthetic.test/v1', model: 'one' }))
function route (fullPath) {
  return { fullPath, path: fullPath.split('?')[0], query: Object.fromEntries(new URLSearchParams(fullPath.split('?')[1])), matched: [{}], meta: { index: fullPath === '/' ? 0 : 1 } }
}
function fixture (initial = '/') {
  const calls = []
  const r = { $route: route(initial), $refs: {}, $store: { commit: () => {}, getters: { getTitleByPath: () => '' } } }
  Object.assign(r, options.data.call(r), options.methods)
  const history = [r.$route]
  let p
  const pendingBack = []
  const pendingTransition = []
  r.$router = { history: { confirmTransition: (to, complete, abort) => {
    const from = r.$route
    if (r.failNavigation) return abort(new Error('synthetic failure'))
    if (r.holdTransition) { pendingTransition.push(() => complete(to)); return }
    const next = ok => ok ? complete(to) : abort(new Error('NavigationAborted'))
    if (p && from.path !== to.path) ai.beforeRouteLeave.call(p, to, from, next)
    else next(true)
  } } }
  function update (to, kind, onComplete, onAbort) {
    const from = r.$route
    const commit = ok => {
      if (!ok) return
      if (kind === 'push') history.push(to)
      else if (kind === 'replace') history[history.length - 1] = to
      else history.pop()
      if (p && from.path !== to.path) { ai.beforeDestroy.call(p); p = null }
      r.$route = to
      options.watch.$route.call(r, to, from)
    }
    const transition = (complete, abort) => r.$router.history.confirmTransition(to, () => {
      commit(true)
      if (complete) complete(to)
    }, abort)
    // Vue Router 3：提供任一回调时不创建 Promise；无回调时才 resolve/reject。
    if (onComplete || onAbort) { transition(onComplete, onAbort || (() => {})); return }
    return new Promise((resolve, reject) => transition(resolve, reject))
  }
  r.$router = {
    history: r.$router.history,
    push: (target, complete, abort) => { calls.push('push'); return update(route(typeof target === 'string' ? target : target.path + '?focus=' + target.query.focus), 'push', complete, abort) },
    replace: (target, complete, abort) => { calls.push('replace'); return update(route(typeof target === 'string' ? target : target.path + '?focus=' + target.query.focus), 'replace', complete, abort) },
    back: () => {
      calls.push('back')
      if (history.length > 1) {
        const run = () => update(history[history.length - 2], 'back', () => {}, () => {})
        if (r.holdBack) pendingBack.push(run)
        else Promise.resolve().then(run)
      }
    }
  }
  if (options.beforeCreate) options.beforeCreate.call(r)
  function mountAI () {
    p = Object.assign({ $root: r, $store: r.$store, $router: r.$router }, ai.data(), ai.methods)
    Object.keys(ai.computed).forEach(key => Object.defineProperty(p, key, { get: ai.computed[key].bind(p) }))
    p.accept(data()); r.aiConfigPage = p
    return p
  }
  return { r, calls, mountAI, commitBack: () => pendingBack.shift()(), completeTransition: () => pendingTransition.shift()() }
}
async function main () {
  assert.ok(qa.template.includes("$router.push('/advance/ai')"), 'QA 快捷入口保持庄园路径')
  for (const source of ['/', '/QA', '/basic/lock']) {
    const f = fixture(); const r = f.r
    if (source !== '/') await r.$router.push(source)
    if (source === '/basic/lock') {
      r.selectConfigSearchResult({ route: '/advance/ai', id: 'cfg-ai-service-model' })
      await r.onConfigSearchClosed()
    } else await r.$router.push('/advance/ai')
    const p = f.mountAI()
    p.draft.model = 'dirty'
    r.onClickBack(); r.handleAndroidBack(); await flush()
    assert.equal(p.leaveDialog, true)
    p.cancelLeave(); await flush()
    assert.equal(p.dirty, true)
    assert.equal(r.configBackPending, false)
    r.onClickBack(); await flush()
    const before = f.calls.length
    p.discardAndLeave(); await flush()
    assert.equal(r.$route.path, source, '返回真实来源，不 push 首页')
    assert.equal(f.calls.length, before + 1, '连续返回只导航一次')
    r.onClickBack(); await flush()
    assert.notEqual(r.$route.path, '/advance/ai', '第二次返回不能复活 AI')
  }
  let f = fixture('/advance/ai'); let r = f.r; let p = f.mountAI()
  r.onClickBack(); await flush()
  assert.equal(r.$route.path, '/')
  assert.deepEqual(f.calls, ['replace'], '深链只替换首页')
  r.onClickBack(); assert.equal(f.calls.length, 1)
  f = fixture(); r = f.r
  await r.$router.push('/advance/ai'); p = f.mountAI()
  await r.$router.replace('/advance/ai?focus=cfg-ai-service-model')
  r.onClickBack(); await flush(); assert.equal(r.$route.path, '/')

  f = fixture('/advance/ai'); r = f.r; p = f.mountAI(); p.draft.model = 'dirty'
  let callback
  bridge.invoke = (name, payload, cb) => { callback = cb }
  r.onClickBack(); await flush()
  const saving = p.saveAndLeave(); await flush()
  assert.equal(p.saving, true)
  assert.equal(await p.saveAndLeave(), false, '重复保存不能结束进行中的事务')
  p.cancelLeave(); p.discardAndLeave()
  assert.equal(p.leaveDialog, true, '保存中不能取消或放弃离开事务')
  r.onClickBack(); await flush()
  p.draft.model = 'newer'
  const saved = data(); saved.config.model = 'dirty'; saved.revision = 2
  callback({ success: true, data: saved }); await saving; await flush()
  assert.equal(r.$route.path, '/advance/ai', '保存期间编辑不得误离开')
  assert.equal(p.dirty, true); assert.equal(r.configBackPending, false)
  r.onClickBack(); await flush()
  const failed = p.saveAndLeave(); await flush()
  callback({ success: false, error: { code: 'AI_STORAGE_ERROR' } }); await failed; await flush()
  assert.equal(p.leaveDialog, false); assert.equal(r.configBackPending, false)
  r.onClickBack(); await flush()
  const unknown = p.saveAndLeave(); await flush()
  const late = callback
  Array.from(timers.values()).pop()(); await unknown; await flush()
  assert.equal(p.uncertain, true); assert.equal(r.configBackPending, false)
  late({ success: true, data: saved }); await flush(); assert.equal(p.uncertain, true)
  assert.equal(await p.save(), false)
  r.onClickBack(); await flush(); ai.beforeDestroy.call(p); await flush()
  assert.equal(r.configBackPending, false, '销毁释放等待事务')
  assert.equal(await p.confirmLeave(), false, '销毁后不再开启确认')
  for (const terminal of ['cancel', 'failure']) {
    f = fixture(); r = f.r
    await r.$router.push('/advance/ai'); p = f.mountAI(); r.holdBack = true
    r.onClickBack(); await flush()
    assert.equal(r.configBackPending, true, '等待异步 back 时持有事务')
    p.draft.model = 'edit-between-permission-and-guard'
    if (terminal === 'failure') {
      r.failNavigation = true
    }
    f.commitBack(); await flush()
    if (terminal === 'cancel') {
      assert.equal(p.leaveDialog, true, '守卫必须重新保护许可后的新编辑')
      p.cancelLeave(); await flush()
    }
    assert.equal(r.$route.path, '/advance/ai')
    assert.equal(p.dirty, true)
    assert.equal(r.configBackPending, false, terminal + ' 必须释放根返回锁')
    assert.equal(!!r._configBackNavigating, false, terminal + ' 必须释放导航锁')
    r.onClickBack(); await flush()
    assert.equal(p.leaveDialog, true, '终态后允许重新返回')
    p.cancelLeave(); await flush()
  }
  for (const phase of ['before-back-transition', 'during-back-transition']) {
    for (const method of ['push', 'replace']) {
      f = fixture(); r = f.r
      await r.$router.push('/QA')
      await r.$router.push('/advance/ai'); f.mountAI()
      r.holdBack = true
      r.onClickBack(); await flush()
      const transaction = r._configBackTransaction
      if (phase === 'during-back-transition') {
        r.holdTransition = true
        f.commitBack()
      }
      r.failNavigation = true
      // 即使目标恰为 back 的来源，也不是这个返回事务的过渡。
      await r.$router[method]('/QA').catch(() => {})
      assert.strictEqual(r._configBackTransaction, transaction, method + ' abort 不得结束 ' + phase)
      assert.equal(r.configBackPending, true)
      r.onClickBack(); await flush()
      assert.equal(f.calls.filter(call => call === 'back').length, 1, '交错 abort 不得造成重复 back')
      r.failNavigation = false; r.holdTransition = false
      if (phase === 'during-back-transition') f.completeTransition()
      else f.commitBack()
      await flush()
      assert.equal(r.$route.path, '/QA')
      assert.deepEqual(Array.from(r.routeTrail), ['/'])
      assert.equal(r.configBackPending, false)
    }
  }
  for (const method of ['push', 'replace']) {
    for (const mode of ['complete-only', 'abort-only', 'both']) {
      f = fixture(); r = f.r
      await r.$router.push('/QA'); await r.$router.push('/advance/ai'); f.mountAI()
      r.failNavigation = true
      let completed = 0; let aborted = 0
      const result = r.$router[method]('/basic/lock',
        mode === 'abort-only' ? undefined : () => { completed++ },
        mode === 'complete-only' ? undefined : error => { assert.equal(error.message, 'synthetic failure'); aborted++ })
      assert.strictEqual(result, undefined, '回调式导航保持无 Promise 返回')
      assert.equal(completed, 0)
      assert.equal(aborted, mode === 'complete-only' ? 0 : 1)
      assert.equal(r._configNavigation, null, method + ' callback abort 必须清理导航身份')
      assert.equal(r._configNavigationCall, null, '调用结束必须清理同步导航身份')
      r.failNavigation = false
      r.onClickBack(); await flush()
      assert.equal(r.$route.path, '/QA')
      assert.deepEqual(Array.from(r.routeTrail), ['/'], 'callback abort 后 AI→QA 不污染来源栈')
      r.onClickBack(); await flush()
      assert.equal(r.$route.path, '/')
      assert.deepEqual(Array.from(r.routeTrail), [])
    }
  }
  for (const method of ['push', 'replace']) {
    f = fixture(); r = f.r; r.holdTransition = true
    let completed = 0
    const result = r.$router[method]('/QA', to => {
      assert.equal(to.fullPath, '/QA'); completed++
    })
    assert.strictEqual(result, undefined)
    assert.equal(r._configNavigationCall, null, '异步守卫等待期间不保留调用身份')
    assert.equal(r._configNavigation.method, method)
    f.completeTransition()
    assert.equal(completed, 1)
    assert.equal(r._configNavigation, null, '回调式完成必须清理导航身份')
  }
  f = fixture('/advance/ai'); r = f.r; f.mountAI(); r.failNavigation = true
  r.onClickBack(); await flush()
  assert.equal(r.configBackPending, false, 'fallback replace 失败释放根返回锁')
  assert.equal(r._configBackFallbackTransaction, null, 'fallback 调用身份必须清理')
  assert.equal(r._configNavigationCall, null)
  r.failNavigation = false; r.onClickBack(); await flush()
  assert.equal(r.$route.path, '/', 'fallback 失败后允许重试')
  assert.ok(ai.template.includes(':close-on-popstate="false"'))
  console.log('庄园 AI/QA 来源、搜索 focus、连续返回、深链、保存失败/编辑/超时/销毁回归通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
