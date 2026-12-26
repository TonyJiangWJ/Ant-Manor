// 只编译原生入口的返回协议片段，联接真实 Bridge 和 AI 页面，不加载 Auto.js。
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const rules = require('../lib/AIRequestConfig.js')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const nativeSource = read('可视化配置.js')
const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve() }
function fixture (initial = '/advance/ai') {
  let now = 1000; let id = 0; let onBack; let options
  const timers = new Map(); const outbound = []; const claims = []; const receipts = []
  const calls = { toast: 0, finish: 0, cleanup: 0, webBack: 0, navigation: 0, confirms: 0 }
  function Clock () { this.getTime = () => now }
  Clock.now = () => now
  const setTimer = (fn, delay) => { timers.set(++id, { fn, at: now + delay }); return id }
  const native = { Date: Clock, setTimeout: setTimer, clearTimeout: id => timers.delete(id),
    postMessageToWebView: message => (message.functionName ? outbound : receipts).push(message),
    ui: { run: fn => fn(), emitter: { on: (name, fn) => { onBack = fn } }, webview: { canGoBack: () => true, goBack: () => { calls.webBack++ } } },
    sensors: { unregisterAll: () => { calls.cleanup++ } }, activity: { finish: () => { calls.finish++ } }, toastLog: () => { calls.toast++ } }
  vm.createContext(native)
  assert.ok(nativeSource.includes('let androidBackSerial'), '必须配套实现原生 claim 协议')
  vm.runInContext(nativeSource.slice(nativeSource.indexOf('let androidBackSerial'), nativeSource.indexOf('/**/', nativeSource.indexOf('let androidBackSerial'))), native)
  vm.runInContext(nativeSource.slice(nativeSource.indexOf('let timeout = null'), nativeSource.indexOf('let gravitySensor')), native)
  const h5 = { window: {}, console: { log: () => {} }, Date: Clock, Promise, router: {}, store: {}, mixin_methods: {},
    vant: { Toast: () => {}, Dialog: { confirm: () => Promise.resolve() } }, Vue: function (value) { options = value },
    setTimeout: setTimer, clearTimeout: id => timers.delete(id), nativeWebviewBridge: { postMessage: json => claims.push(JSON.parse(json)) } }
  h5.Vue.use = () => {}
  vm.createContext(h5)
  vm.runInContext(read('lib/webview_bridge.js'), h5); h5.$app = h5.window.$app
  vm.runInContext(read('vue_configs/js/components/configuration/AIServiceConfig.js'), h5)
  vm.runInContext(read('vue_configs/js/app.js'), h5)
  const r = { $route: { path: initial }, $refs: {}, $store: { commit: () => {} }, $router: {
    replace: () => { calls.navigation++; r.$route = { path: '/' }; return Promise.resolve() }, back: () => { calls.navigation++ } } }
  Object.assign(r, options.data.call(r), options.methods)
  r.registerAndroidBackHandler()
  const component = vm.runInContext('AIServiceConfig', h5)
  function page () {
    const p = Object.assign({ $root: r, $store: r.$store }, component.data(), component.methods)
    Object.keys(component.computed).forEach(key => Object.defineProperty(p, key, { get: component.computed[key].bind(p) }))
    p.accept(rules.toPublicView(Object.assign(rules.getDefaults(), { baseUrl: 'https://synthetic.test/v1', model: 'one' })))
    const confirm = p.confirmLeave
    p.confirmLeave = function () { calls.confirms++; return confirm.call(p) }
    r.aiConfigPage = p
    return p
  }
  function tick (ms) { now += ms; for (const [id, timer] of Array.from(timers)) if (timer.at <= now) { timers.delete(id); timer.fn() } }
  return { r, calls, page, tick, claims, receipts, outbound,
    press: () => { const e = {}; onBack(e); assert.equal(e.consumed, true); return outbound[outbound.length - 1] },
    deliver: (message = outbound.shift()) => h5.$app.receiveMessage(message),
    claim: (message = claims.shift()) => native.claimAndroidBack(message.data, message.callbackId),
    receipt: (message = receipts.shift()) => h5.$app.receiveMessage(message) }
}
async function main () {
  let f = fixture(); let p = f.page(); p.draft.model = 'dirty'
  f.press(); assert.equal(f.deliver(), true); assert.equal(p.leaveDialog, false)
  f.claim(); const accepted = f.receipts[0]; f.receipt(); await flush()
  assert.equal(p.leaveDialog, true); assert.equal(f.calls.confirms, 1)
  f.press(); f.deliver(); f.claim(); f.receipt(); await flush()
  assert.equal(f.calls.confirms, 1, '连续原生返回共用一次页面事务')
  f.tick(400); assert.equal(f.calls.toast, 0)
  p.discardAndLeave(); await flush(); assert.equal(f.calls.navigation, 1)
  f.receipt(accepted); await flush(); assert.equal(f.calls.navigation, 1)
  // 两个 claim 已获所有权，第二个回执必须绑定第一次取消的旧事务。
  f = fixture(); p = f.page(); p.draft.model = 'dirty'
  f.press(); f.deliver(); f.claim()
  f.press(); f.deliver(); f.claim()
  f.receipt(); await flush(); p.cancelLeave(); await flush()
  assert.equal(f.r.configBackPending, false)
  f.tick(1000); f.receipt(); await flush()
  assert.equal(p.leaveDialog, false, '取消后迟到 accepted 不得重开离开弹窗')
  assert.equal(f.calls.confirms, 1, 'claim 前必须共用事务身份')
  f.press(); f.deliver(); f.claim(); f.receipt(); await flush()
  assert.equal(p.leaveDialog, true, '新事务仍可重试')

  for (const ordinary of ['/QA', '/basic/lock']) {
    f = fixture(ordinary); f.r.routeTrail = ['/']
    f.press(); f.deliver(); f.claim()
    f.press(); f.deliver(); f.claim()
    f.receipt(); f.receipt(); await flush()
    assert.equal(f.calls.navigation, 1, '普通页异步 back 提交前不得重入：' + ordinary)
  }
  f = fixture('/QA'); f.r.routeTrail = ['/']; f.r.showConfigSearch = true
  f.press(); f.deliver(); f.claim()
  f.press(); f.deliver(); f.claim()
  f.receipt(); f.receipt(); await flush()
  assert.equal(f.r.showConfigSearch, false)
  assert.equal(f.calls.navigation, 0, '关闭搜索的旧回执不能穿透导航')
  f.press(); f.deliver(); f.claim(); f.receipt(); await flush()
  assert.equal(f.calls.navigation, 1, '新按键可返回普通页')
  f = fixture('/'); f.press(); assert.equal(f.deliver(), false); f.claim(); f.receipt()
  f.press(); f.deliver(); f.claim(); f.receipt(); f.tick(300)
  assert.equal(f.calls.finish, 1); assert.equal(f.calls.cleanup, 1); assert.equal(f.calls.webBack, 0)
  for (const field of ['showConfigSearch', 'showMenuDialog']) {
    f = fixture(); f.r[field] = true; f.press(); f.deliver(); assert.equal(f.r[field], true)
    f.claim(); f.receipt(); assert.equal(f.r[field], false); f.tick(300); assert.equal(f.calls.toast, 0)
  }
  for (const layer of ['ai', 'search', 'menu', 'ordinary']) {
    f = fixture(layer === 'ordinary' ? '/QA' : '/advance/ai')
    if (layer === 'ai') { p = f.page(); p.draft.model = 'dirty' }
    if (layer === 'search') f.r.showConfigSearch = true
    if (layer === 'menu') f.r.showMenuDialog = true
    f.press(); f.tick(300); assert.equal(f.deliver(), false); await flush()
    assert.equal(f.claims.length, 0); assert.equal(f.calls.confirms + f.calls.navigation, 0); assert.equal(f.calls.toast, 1)
    if (layer === 'search') assert.equal(f.r.showConfigSearch, true)
    if (layer === 'menu') assert.equal(f.r.showMenuDialog, true)
  }
  f = fixture(); f.press(); f.deliver(); f.tick(300); f.claim(); f.receipt(); await flush()
  assert.equal(f.calls.navigation, 0); assert.equal(f.calls.toast, 1)
  f = fixture(); f.press(); f.deliver(); f.claim(); f.tick(1000)
  assert.equal(f.calls.toast, 0); f.receipt(); await flush(); assert.equal(f.calls.navigation, 1)
  f = fixture(); f.press(); f.deliver(); f.claim(); f.receipts.shift(); f.tick(1000)
  assert.equal(f.calls.navigation + f.calls.toast, 0)
  f.press(); f.deliver(); f.claim(); f.receipt(); await flush(); assert.equal(f.calls.navigation, 1)
  f = fixture('/'); f.press(); f.deliver(); const repeated = f.claims[0]
  f.claim(); f.claim(repeated); f.receipt(); f.receipt(); f.tick(300); assert.equal(f.calls.toast, 1)
  f = fixture(); const request = f.press(); f.deliver(request); assert.equal(f.deliver(request), false)
  const claim = f.claims.shift()
  f.claim({ data: Object.assign({}, claim.data, { deadline: claim.data.deadline + 1 }), callbackId: claim.callbackId })
  f.receipt(); f.tick(300); assert.equal(f.calls.navigation, 0); assert.equal(f.calls.toast, 1)
  f = fixture(); f.press(); f.deliver(); f.claim(); f.r.$route = { path: '/QA' }; f.receipt()
  assert.equal(f.calls.navigation, 0, '路由漂移不导航')
  f = fixture(); f.press(); f.press(); f.tick(300); assert.equal(f.calls.finish, 1); assert.equal(f.calls.webBack, 0)
  console.log('庄园原生 requestId/deadline/claim/accepted、AI 确认、过期/重复/迟到/丢回执回归通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
