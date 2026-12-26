/* 只分析静态模板标签；不读取配置值、凭据、账号或运行记录。 */
let CONFIG_SEARCH_PAGES = [
  { id: 'lock', title: '锁屏设置', route: '/basic/lock', component: 'LockConfig', file: 'CommonConfigs.js' },
  { id: 'execute', title: '庄园执行设置', route: '/basic/executeConfig', component: 'ExecuteConfig', file: 'ExecuteConfig.js' },
  { id: 'color-region', title: '庄园区域颜色设置', route: '/basic/colorRegion', component: 'ColorRegionConfigs', file: 'ColorRegionConfig.js' },
  { id: 'log', title: '日志设置', route: '/basic/log', component: 'LogConfig', file: 'CommonConfigs.js' },
  { id: 'skip-package', title: '前台应用白名单', route: '/advance/skipPackage', component: 'SkipPackageConfig', file: 'CommonConfigs.js' },
  { id: 'video-package', title: '视频应用设置', route: '/advance/videoPackage', component: 'VideoPackageConfig', file: 'CommonConfigs.js' },
  { id: 'common', title: '高级设置', route: '/advance/common', component: 'AdvanceCommonConfig', file: 'CommonConfigs.js' },
  { id: 'village', title: '新村设置', route: '/village/villageConfig', component: 'VillageConfig', file: 'VillageConfig.js' },
  { id: 'accounts', title: '账号与家庭设置', route: '/village/share', component: 'AccountManager', file: 'AccountManage.js' },
  { id: 'fodder', title: '饲料设置', route: '/fodder/fodderConfig', component: 'FodderConfig', file: 'FodderConfig.js' },
  { id: 'mutual-help', title: '扭蛋互助', route: '/mutual/help', component: 'MutualHelp', file: 'MutualHelp.js' },
  { id: 'ai-service', title: 'AI 服务配置', route: '/advance/ai', component: 'AIServiceConfig', file: 'AIServiceConfig.js' },
  { id: 'agent', title: 'Agent 配置', route: '/advance/agent', component: 'AgentConfig', file: 'AgentConfig.js' },
  { id: 'develop', title: '开发模式', route: '/about/develop', component: 'DevelopConfig', file: 'DevelopConfig.js' }
]

// 动态成员不索引；只提供真实存在、空列表时仍可定位的整体设置入口。
let CONFIG_SEARCH_DYNAMIC_TARGETS = [
  { pageId: 'skip-package', key: 'skip_running_packages', label: '前台应用白名单列表', anchor: 'cfg-skip-package-list' },
  { pageId: 'video-package', key: 'video_packages', label: '视频应用列表', anchor: 'cfg-video-package-list' },
  { pageId: 'common', key: 'other_accessisibility_services', label: '查看无障碍服务列表', anchor: 'cfg-common-services', reveal: [{ type: 'collapse', state: 'activeNames', name: '1' }] },
  { pageId: 'village', key: 'booth_black_list', label: '摆摊好友黑名单', anchor: 'cfg-village-booth-black-list' },
  { pageId: 'accounts', key: 'accounts', label: '账号管理与分享链接', anchor: 'cfg-accounts-list' },
  { pageId: 'accounts', key: 'main_account', label: '选择主账号', anchor: 'cfg-accounts-list' },
  { pageId: 'accounts', key: 'family_feed_account', label: '家庭投喂账号', anchor: 'cfg-accounts-family-feed' },
  { pageId: 'accounts', key: 'no_family_accounts', label: '无需家庭签到的账号', anchor: 'cfg-accounts-no-family' },
  { pageId: 'develop', key: 'yolo_save_list', label: '按子项目保存 YOLO 训练数据', anchor: 'cfg-develop-yolo-list' }
]
// 定位器在页面根节点内 querySelector，降级目标必须是始终存在的子节点。
let CONFIG_SEARCH_FALLBACK_ANCHORS = {
  lock: 'cfg-lock-password', execute: 'cfg-execute-usespeedcard',
  'color-region': 'cfg-color-region-auto_set_bang_offset', log: 'cfg-log-do_not_show_floaty_log',
  'skip-package': 'cfg-skip-package-list', 'video-package': 'cfg-video-package-list',
  common: 'cfg-common-show_summary_notice', village: 'cfg-village-checking_mail_box',
  accounts: 'cfg-accounts-list', fodder: 'cfg-fodder-fodder_btn',
  'mutual-help': 'cfg-mutual-help-text', 'ai-service': 'cfg-ai-service-reload',
  agent: 'cfg-agent-enabled', develop: 'cfg-develop-auto_check_update'
}
let CONFIG_SEARCH_INDEX = []
const CONFIG_SEARCH_TAG_RE = /<!--[\s\S]*?-->|<\/?([\w-]+)\b[^>]*>/g
const CONFIG_SEARCH_BINDING_RE = /\bv-model="((?:configs|draft)\.[\w.]+|[a-zA-Z_$][\w$]*)"/
const CONFIG_SEARCH_CONTROL_RE = /^(switch-cell|van-field|number-field|region-input-field|position-input-field|color-input-field|swipe-color-input-field|base64-image-viewer|van-switch|van-dropdown-item)$/
const CONFIG_SEARCH_ALIASES = {
  auto_lock: ['自动锁屏'], show_debug_log: ['调试日志'], useCustomScrollDown: ['模拟滑动'],
  apiKey: ['密钥', 'API Key'], secretInput: ['密钥', 'API Key'], brainKey: ['大脑密钥'], visionKey: ['视觉密钥'],
  baseUrl: ['API 根地址', '网关'], feed_cycle_time: ['喂鸡'], local_ocr_priority: ['OCR'],
  skip_running_packages: ['跳过应用'], accounts: ['多账号', '互助'], no_family_accounts: ['家庭签到']
}
function normalizeConfigSearchText (value) {
  return String(value == null ? '' : value).trim().toLowerCase()
}
function configSearchSlug (value) {
  return String(value).replace(/^configs\.|^draft\./, '').replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/\./g, '-').toLowerCase()
}
function configSearchAttribute (tag, name) {
  let match = tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]+)"'))
  return match ? match[1] : ''
}
function configSearchLabel (tag, binding) {
  let label = configSearchAttribute(tag, 'title') || configSearchAttribute(tag, 'label')
  let translated = tag.match(/:(?:title|label)="(?:\$t|getLabelByConfigKey)\('([^']+)'\)"/)
  if (!label && translated) label = getLabelByConfigKey(translated[1])
  return label || String(binding).replace(/^configs\.|^draft\./, '').replace(/[_.]/g, ' ')
}
function addConfigSearchItem (page, record) {
  let binding = record.path || record.key || record.anchor
  CONFIG_SEARCH_INDEX.push(Object.assign({
    id: page.id + '.' + configSearchSlug(binding), kind: record.key ? 'config' : 'field',
    key: null, path: null, label: '', pageId: page.id, pageTitle: page.title, route: page.route,
    anchor: null, fallbackAnchor: CONFIG_SEARCH_FALLBACK_ANCHORS[page.id], keywords: [],
    aliases: CONFIG_SEARCH_ALIASES[record.key || binding] || CONFIG_SEARCH_ALIASES[String(binding).split('.').pop()] || [],
    reveal: [], rank: 0
  }, record))
}
function buildConfigSearchPage (page, component) {
  if (!component || !component.template) return
  let stack = []
  let counts = Object.create(null)
  // 防止重复构建产生重复条目；本地数组不包含任何页面 data。
  CONFIG_SEARCH_INDEX = CONFIG_SEARCH_INDEX.filter(function (item) { return item.pageId !== page.id })
  component.template = component.template.replace(CONFIG_SEARCH_TAG_RE, function (tag, name, offset, template) {
    if (!name) return tag
    if (/^<\//.test(tag)) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) { stack.length = i; break }
      }
      return tag
    }
    let node = { name: name, tag: tag }
    let ancestors = stack.concat([node])
    let skipped = ancestors.some(function (parent) { return /\bv-for=/.test(parent.tag) || parent.name === 'van-dialog' })
    let bindingMatch = tag.match(CONFIG_SEARCH_BINDING_RE)
    let anchor = configSearchAttribute(tag, 'data-config-anchor')
    let sectionLabel = configSearchAttribute(tag, 'data-config-search-label')
    if (!skipped && ((bindingMatch && CONFIG_SEARCH_CONTROL_RE.test(name) && !/\breadonly\b/.test(tag)) || sectionLabel)) {
      let binding = bindingMatch ? bindingMatch[1] : anchor
      let semantic = configSearchSlug(binding)
      counts[semantic] = (counts[semantic] || 0) + 1
      let suffix = counts[semantic] > 1 ? '-' + counts[semantic] : ''
      anchor = anchor || 'cfg-' + page.id + '-' + semantic + suffix
      let parentLabel = ancestors.slice().reverse().find(function (parent) { return configSearchAttribute(parent.tag, 'title') })
      let key = binding.indexOf('configs.') === 0 ? binding.slice(8) : null
      let collapse = ancestors.find(function (parent) { return parent.name === 'van-collapse' })
      let collapseItem = ancestors.find(function (parent) { return parent.name === 'van-collapse-item' })
      let reveal = collapse && collapseItem ? [{ type: 'collapse', state: configSearchAttribute(collapse.tag, 'v-model'), name: configSearchAttribute(collapseItem.tag, 'name') }] : []
      addConfigSearchItem(page, {
        id: page.id + '.' + semantic + suffix, kind: sectionLabel ? 'section' : (key ? 'config' : 'field'),
        key: key, path: bindingMatch ? binding : null,
        label: sectionLabel || configSearchAttribute(tag, 'title') || configSearchAttribute(tag, 'label') || (parentLabel && configSearchAttribute(parentLabel.tag, 'title')) || configSearchLabel(tag, binding),
        anchor: anchor, reveal: reveal,
        fallbackAnchor: CONFIG_SEARCH_FALLBACK_ANCHORS[page.id]
      })
      if (!configSearchAttribute(tag, 'data-config-anchor')) tag = tag.replace(/^<([\w-]+)/, '<$1 data-config-anchor="' + anchor + '"')
    }
    if (stack.length === 0 && !/^<\//.test(tag) && !configSearchAttribute(tag, 'data-config-anchor')) {
      tag = tag.replace(/^<([\w-]+)/, '<$1 data-config-anchor="cfg-' + page.id + '-page"')
    }
    node.tag = tag
    if (!/\/\s*>$/.test(tag) && !/^(input|img|br|hr)$/.test(name)) stack.push(node)
    return tag
  })
  CONFIG_SEARCH_DYNAMIC_TARGETS.filter(function (item) { return item.pageId === page.id }).forEach(function (item) {
    addConfigSearchItem(page, { id: page.id + '.list-' + configSearchSlug(item.key), kind: 'section', key: item.key,
      path: 'configs.' + item.key, label: item.label, anchor: item.anchor, reveal: item.reveal || [] })
  })
}

// 检索排序与源公共算法一致：精确、前缀、别名/关键词、页面、字段子串。
function configSearchScore (item, normalizedQuery) {
  let label = normalizeConfigSearchText(item.label)
  let key = normalizeConfigSearchText(item.key)
  let aliases = (item.aliases || []).map(normalizeConfigSearchText)
  let keywords = (item.keywords || []).map(normalizeConfigSearchText)
  let page = normalizeConfigSearchText(item.pageTitle)
  if (label === normalizedQuery || key === normalizedQuery) return 0
  if (label.indexOf(normalizedQuery) === 0) return 1
  if (aliases.some(function (v) { return v.indexOf(normalizedQuery) >= 0 }) || keywords.some(function (v) { return v.indexOf(normalizedQuery) >= 0 })) return 2
  if (page.indexOf(normalizedQuery) >= 0) return 3
  if ([label, key, normalizeConfigSearchText(item.path)].some(function (v) { return v.indexOf(normalizedQuery) >= 0 })) return 4
  return -1
}
function searchConfigIndex (query, index) {
  let normalizedQuery = normalizeConfigSearchText(query)
  if (!normalizedQuery) return []
  return (index || CONFIG_SEARCH_INDEX).map(function (item, order) {
    return { item: item, score: configSearchScore(item, normalizedQuery), order: order }
  }).filter(function (result) { return result.score >= 0 }).sort(function (a, b) {
    return a.score - b.score || (a.item.rank || 0) - (b.item.rank || 0) || a.order - b.order
  }).map(function (result) { return result.item })
}
function findConfigSearchItem (id) {
  return CONFIG_SEARCH_INDEX.find(function (item) { return item.id === id })
}
// loader 已完成所有页面定义，再生成庄园索引。显式映射不访问 window 上的任意名称。
if (typeof module === 'undefined' || !module.exports) {
  let configSearchComponents = { LockConfig, ExecuteConfig, ColorRegionConfigs, LogConfig, SkipPackageConfig,
    VideoPackageConfig, AdvanceCommonConfig, VillageConfig, AccountManager, FodderConfig, MutualHelp,
    AIServiceConfig, AgentConfig, DevelopConfig }
  CONFIG_SEARCH_PAGES.forEach(function (page) { buildConfigSearchPage(page, configSearchComponents[page.component]) })
} else {
  module.exports = { CONFIG_SEARCH_PAGES, CONFIG_SEARCH_DYNAMIC_TARGETS, buildConfigSearchPage, searchConfigIndex,
    findConfigSearchItem, normalizeConfigSearchText, getIndex: function () { return CONFIG_SEARCH_INDEX } }
}
