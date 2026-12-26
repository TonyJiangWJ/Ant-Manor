/* 离线回归：只加载页面定义和搜索模块，不运行 mounted/Bridge/设备/网络。 */
let assert = require('assert')
let fs = require('fs')
let path = require('path')
let vm = require('vm')
let root = path.resolve(__dirname, '..', 'vue_configs/js')
let search = require(path.join(root, 'configSearchIndex.js'))
let context = vm.createContext({ mixin_common: {}, mixin_methods: {}, window: {}, VALIDATOR: { COLOR: {} } })
let components = {}
let files = [...new Set(search.CONFIG_SEARCH_PAGES.map(page => page.file))]
files.forEach(file => vm.runInContext(fs.readFileSync(path.join(root, 'components/configuration', file), 'utf8'), context))
search.CONFIG_SEARCH_PAGES.forEach(page => {
  let component = vm.runInContext(page.component, context)
  components[page.id] = component
  search.buildConfigSearchPage(page, component)
})
let index = search.getIndex()
assert(index.length > 100, '庄园索引不能为空或仅包含少量显式条目')
assert.strictEqual(new Set(index.map(item => item.id)).size, index.length, 'id 唯一')
let router = fs.readFileSync(path.join(root, 'routerIndex.js'), 'utf8')
let routes = [...router.matchAll(/path: '([^']+)'/g)].map(match => match[1])

// 模板结构审计，不依赖真实 DOM；子组件黑名单的锚点也纳入页面。
function tags (template) {
  let stack = []
  let nodes = []
  let re = /<!--[\s\S]*?-->|<\/?([\w-]+)\b[^>]*>/g
  let match
  while ((match = re.exec(template))) {
    let tag = match[0]
    let name = match[1]
    if (!name) continue
    if (/^<\//.test(tag)) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) { stack.length = i; break }
      }
      continue
    }
    let node = { name, tag, parents: stack.slice() }
    nodes.push(node)
    if (!/\/\s*>$/.test(tag) && !/^(input|img|br|hr)$/.test(name)) stack.push(node)
  }
  return nodes
}
function attribute (node, name) {
  let match = node.tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]+)"'))
  return match && match[1]
}
let pageNodes = {}
search.CONFIG_SEARCH_PAGES.forEach(page => {
  let component = components[page.id]
  let nodes = tags(component.template)
  if (page.id === 'village') nodes = nodes.concat(tags(component.components.BoothBlackConfig.template))
  pageNodes[page.id] = nodes
  let anchors = nodes.map(node => attribute(node, 'data-config-anchor')).filter(Boolean)
  assert.strictEqual(new Set(anchors).size, anchors.length, page.id + ' 锚点不能重复')
  index.filter(item => item.pageId === page.id).forEach(item => {
    assert(routes.includes(item.route), item.id + ' 路由必须真实可达')
    assert(anchors.includes(item.anchor), item.id + ' 目标锚点必须真实存在')
    let fallback = nodes.find(node => attribute(node, 'data-config-anchor') === item.fallbackAnchor)
    assert(fallback && fallback.parents.length > 0, item.id + ' 降级目标不能是根节点')
    assert(![fallback, ...fallback.parents].some(node => /\bv-if=|\bv-for=|\bv-else/.test(node.tag)), item.id + ' 降级目标必须始终存在')
    let target = nodes.find(node => attribute(node, 'data-config-anchor') === item.anchor)
    assert(![target, ...target.parents].some(node => /\bv-for=/.test(node.tag) || node.name === 'van-dialog'), item.id + ' 不索引动态成员或弹窗草稿')
    item.reveal.forEach(action => {
      assert.strictEqual(action.type, 'collapse')
      assert(!/^configs\.|^draft\./.test(action.state), 'reveal 不修改业务开关')
      assert(Object.prototype.hasOwnProperty.call(component.data(), action.state))
      assert(nodes.some(node => node.name === 'van-collapse' && attribute(node, 'v-model') === action.state))
      assert(nodes.some(node => node.name === 'van-collapse-item' && attribute(node, 'name') === action.name))
    })
    ;['id', 'kind', 'key', 'path', 'label', 'pageId', 'pageTitle', 'route', 'anchor', 'fallbackAnchor', 'keywords', 'aliases', 'reveal', 'rank'].forEach(key => assert(key in item))
  })
})
search.CONFIG_SEARCH_DYNAMIC_TARGETS.forEach(target => {
  let node = pageNodes[target.pageId].find(node => attribute(node, 'data-config-anchor') === target.anchor)
  assert(node, target.key + ' 整体目标存在')
  assert(![node, ...node.parents].some(node => /\bv-for=/.test(node.tag)), target.key + ' 空列表也有锚点')
  assert(index.some(item => item.pageId === target.pageId && item.key === target.key && item.anchor === target.anchor))
})
assert(!JSON.stringify(index).match(/森林|AntForest|forest|排行榜|能量统计|工作流|会话分析|经验管理|历史管理/i))
assert.deepStrictEqual(search.searchConfigIndex('森林'), [])
assert.deepStrictEqual(search.searchConfigIndex('   '), [])
assert.deepStrictEqual(search.searchConfigIndex('不存在的配置xyz'), [])
assert(search.searchConfigIndex('喂鸡').some(item => item.pageId === 'execute'))
assert(search.searchConfigIndex('摆摊好友黑名单').some(item => item.anchor === 'cfg-village-booth-black-list'))
assert(search.searchConfigIndex('API KEY').some(item => item.pageId === 'ai-service'))
assert(search.searchConfigIndex('大脑密钥').some(item => item.anchor === 'cfg-agent-brain-apiKey'))
assert(search.searchConfigIndex('认证方式').some(item => item.anchor === 'cfg-ai-service-authmode'))
let oldIndex = JSON.stringify(index)
search.CONFIG_SEARCH_PAGES.forEach(page => search.buildConfigSearchPage(page, components[page.id]))
assert.strictEqual(JSON.stringify(search.getIndex()), oldIndex, '重复构建保持 id/锚点稳定')

// data getter 设置陷阱，证明索引只读取模板，不采集凭据与账号值。
let privatePage = { id: 'privacy', title: '隐私测试', route: '/privacy' }
let privateComponent = { template: '<div><van-field label="API Key" v-model="configs.apiKey" /></div>' }
Object.defineProperty(privateComponent, 'data', { get () { throw new Error('不得读取配置值') } })
search.buildConfigSearchPage(privatePage, privateComponent)
assert(search.findConfigSearchItem('privacy.apikey'))

// 使用真实全局定位 mixin，模拟跨页、隐藏项降级、折叠与重复定位/清理。
let mixin
let timers = new Map()
let frames = new Map()
let serial = 0
let warnings = []
let scrolls = []
let disconnected = 0
let observed = 0
let domContext = vm.createContext({
  Vue: { mixin (value) { mixin = value } },
  findConfigSearchItem: search.findConfigSearchItem,
  setTimeout (fn) { let id = ++serial; timers.set(id, fn); return id },
  clearTimeout (id) { timers.delete(id) },
  requestAnimationFrame (fn) { let id = ++serial; frames.set(id, fn); return id },
  cancelAnimationFrame (id) { frames.delete(id) },
  MutationObserver: function (fn) { this.observe = () => { observed++ }; this.disconnect = () => { disconnected++ }; this.fire = fn },
  document: { querySelector () { return { scrollTop: 0, scrollTo (value) { scrolls.push(value) } } } },
  window: {}
})
vm.runInContext(fs.readFileSync(path.join(root, 'components/configSearchTarget.js'), 'utf8'), domContext)
function element () {
  let classes = new Set()
  return { classes, classList: { add: value => classes.add(value), remove: value => classes.delete(value) }, getBoundingClientRect: () => ({ top: 120 }) }
}
function instance (item, available) {
  let data = { activeNames: [], configs: { untouched: false } }
  let page = Object.assign({
    $data: data, activeNames: data.activeNames, configs: data.configs,
    $route: { path: item.route, query: { focus: item.id } },
    $vnode: { data: { routerView: true } },
    $el: { nodeType: 1, querySelector (selector) { return available[selector] || null } },
    $nextTick (fn) { fn() }, $toast (message) { warnings.push(message) }
  }, mixin.methods)
  mixin.beforeCreate.call(page)
  return page
}
function flushFrames () {
  let pending = [...frames.values()]
  frames.clear()
  pending.forEach(fn => fn())
}
;['execute.feed_cycle_time', 'ai-service.model', 'agent.brainkey'].forEach(id => {
  let item = search.findConfigSearchItem(id)
  assert(item, id)
  let target = element()
  let page = instance(item, { ['[data-config-anchor="' + item.anchor + '"]']: target })
  page.locateConfigSearchTarget()
  flushFrames()
  assert(target.classes.has('config-search-highlight'), id + ' 跨页 focus=id 定位实际 anchor')
  page.relocateConfigSearchTarget()
  flushFrames()
  assert.strictEqual(timers.size, 1, '同目标重复定位不残留计时器')
  mixin.beforeDestroy.call(page)
  assert(!target.classes.size)
  assert.strictEqual(timers.size, 0)
})
let hidden = search.findConfigSearchItem('execute.employ_friend_chick')
let fallback = element()
let page = instance(hidden, { ['[data-config-anchor="' + hidden.fallbackAnchor + '"]']: fallback })
page.locateConfigSearchTarget()
flushFrames()
assert(fallback.classes.has('config-search-highlight'))
assert(warnings.pop().includes('开启相关配置'))
assert.strictEqual(page.configs.untouched, false)
mixin.beforeDestroy.call(page)
let services = search.findConfigSearchItem('common.list-other_accessisibility_services')
page = instance(services, {})
page.locateConfigSearchTarget()
assert.strictEqual(page.activeNames[0], '1', '只展开本地折叠')
assert.strictEqual(observed, 1)
;[...timers.values()].forEach(fn => fn())
assert(warnings.pop().includes('暂未找到配置项'))
assert.strictEqual(disconnected, 1)
assert.strictEqual(timers.size, 0)
assert.strictEqual(page.configs.untouched, false)
page.$route.path = '/advance/ai'
page.locateConfigSearchTarget()
assert.strictEqual(frames.size, 0, '不消费其他路由的 focus')
console.log('庄园配置搜索离线回归通过：' + index.length + ' 条目，' + search.CONFIG_SEARCH_PAGES.length + ' 页面，动态整体锚点/跨页定位/折叠/降级/清理均通过')
