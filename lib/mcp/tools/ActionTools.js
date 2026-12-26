function getAutomator() {
  return require('../../prototype/Automator.js')
}

function randomOffset(value, offset) {
  offset = offset || 0
  if (!offset) return value
  return value + Math.floor(Math.random() * (offset * 2 + 1)) - offset
}

function now() {
  return new Date().getTime()
}

function safeSleep(duration) {
  duration = Math.floor(duration || 0)
  if (duration <= 0) return
  if (typeof sleep === 'function') {
    sleep(duration)
  } else {
    var actionToolSleepStartMs = now()
    while (now() - actionToolSleepStartMs < duration) { }
  }
}

function safeCurrentPackage() {
  try {
    return typeof currentPackage === 'function' ? currentPackage() : ''
  } catch (e) {
    return ''
  }
}

function findText(content, timeout) {
  if (!content) return false
  let registry = require('../ToolRegistry.js')
  let result = registry.invoke('accessibility.find', { text: content, timeout: timeout || 300 })
  return result.success && result.data && result.data.widgets && result.data.widgets.length > 0
}

function checkMatch(args) {
  let packageName = safeCurrentPackage()
  if (args.packageName && packageName === args.packageName) {
    return { matched: true, reason: 'packageName:' + args.packageName, packageName: packageName }
  }
  let textAny = args.textAny || []
  for (let i = 0; i < textAny.length; i++) {
    if (findText(textAny[i], args.timeoutPerCheck || 300)) {
      return { matched: true, reason: 'text:' + textAny[i], packageName: packageName }
    }
  }
  return { matched: false, reason: '', packageName: packageName }
}

function waitUntilMatch(args) {
  let timeout = Math.floor(args.timeout || 10000)
  let interval = Math.floor(args.interval || 500)
  if (timeout < 0) throw new Error('等待超时时长不能小于 0')
  if (timeout > 60000) throw new Error('超过最大等待时长：60000ms')
  if (interval < 1) interval = 1
  var actionToolWaitStartMs = now()
  let match = checkMatch(args)
  while (!match.matched && now() - actionToolWaitStartMs < timeout) {
    safeSleep(Math.min(interval, timeout - (now() - actionToolWaitStartMs)))
    match = checkMatch(args)
  }
  return {
    matched: match.matched,
    reason: match.reason,
    packageName: match.packageName,
    elapsed: now() - actionToolWaitStartMs
  }
}

function scrollBrowse(args) {
  let duration = typeof args.duration === 'number' ? Math.floor(args.duration) : 15000
  let interval = typeof args.interval === 'number' ? Math.floor(args.interval) : 1000
  let directionPattern = args.directionPattern || 'alternating'
  if (!isFinite(duration)) throw new Error('滑动浏览时长必须是有限数字')
  if (!isFinite(interval)) throw new Error('滑动浏览间隔必须是有限数字')
  if (duration < 0) throw new Error('滑动浏览时长不能小于 0')
  if (duration > 60000) throw new Error('超过最大滑动浏览时长：60000ms')
  if (interval < 1) interval = 1
  if (interval > 60000) throw new Error('超过最大滑动浏览间隔：60000ms')
  if (directionPattern !== 'alternating') throw new Error('不支持的滑动浏览模式：' + directionPattern)
  let actionToolScrollStartMs = now()
  let scrollCount = duration === 0 ? 0 : Math.max(1, Math.ceil(duration / interval))
  let automator = getAutomator()
  for (let i = 0; i < scrollCount; i++) {
    if (i % 2 === 0) {
      automator.randomScrollDown()
    } else {
      automator.randomScrollUp()
    }
    let elapsed = now() - actionToolScrollStartMs
    let remaining = duration - elapsed
    if (remaining > 0 && i < scrollCount - 1) safeSleep(Math.min(interval, remaining))
  }
  return {
    duration: duration,
    interval: interval,
    directionPattern: directionPattern,
    scrollCount: scrollCount,
    elapsed: now() - actionToolScrollStartMs,
    reason: args.reason || ''
  }
}

module.exports = [{
  name: 'action.tap',
  description: '点击屏幕坐标。',
  schema: {
    type: 'object',
    required: ['x', 'y'],
    properties: {
      x: { type: 'number' },
      y: { type: 'number' },
      randomOffset: { type: 'number' }
    }
  },
  executor: function (args) {
    let x = randomOffset(args.x, args.randomOffset)
    let y = randomOffset(args.y, args.randomOffset)
    return { clicked: getAutomator().click(x, y), x: x, y: y }
  }
}, {
  name: 'action.swipe',
  description: '执行滑动手势。',
  schema: {
    type: 'object',
    required: ['start', 'end'],
    properties: {
      start: { type: 'array', items: { type: 'number' } },
      end: { type: 'array', items: { type: 'number' } },
      duration: { type: 'number' }
    }
  },
  executor: function (args) {
    let duration = args.duration || 500
    return { swiped: getAutomator().swipe(args.start[0], args.start[1], args.end[0], args.end[1], duration), duration: duration }
  }
}, {
  name: 'action.back',
  description: '执行返回。',
  schema: { type: 'object' },
  executor: function () {
    return { back: getAutomator().back() }
  }
}, {
  name: 'action.scroll_browse',
  description: '执行通用滑动浏览动作，按指定时长上下交替滑动。最大 60000ms。',
  schema: {
    type: 'object',
    properties: {
      duration: { type: 'number' },
      interval: { type: 'number' },
      directionPattern: { type: 'string' },
      reason: { type: 'string' }
    }
  },
  executor: function (args) {
    return scrollBrowse(args)
  }
}, {
  name: 'action.sleep',
  description: '等待指定毫秒数，用于页面加载或浏览任务停留计时。最大等待 60000ms。',
  schema: {
    type: 'object',
    required: ['duration'],
    properties: {
      duration: { type: 'number' },
      reason: { type: 'string' }
    }
  },
  executor: function (args) {
    let duration = Math.floor(args.duration || 0)
    if (duration < 0) {
      throw new Error('等待时长不能小于 0')
    }
    if (duration > 60000) {
      throw new Error('超过最大等待时长：60000ms')
    }
    safeSleep(duration)
    return { duration: duration, reason: args.reason || '' }
  }
}, {
  name: 'action.wait_until',
  description: '等待页面出现指定文本或包名，超时后返回未命中。最大等待 60000ms。',
  schema: {
    type: 'object',
    properties: {
      textAny: { type: 'array', items: { type: 'string' } },
      packageName: { type: 'string' },
      timeout: { type: 'number' },
      interval: { type: 'number' }
    }
  },
  executor: function (args) {
    return waitUntilMatch(args)
  }
}, {
  name: 'action.back_until',
  description: '连续返回直到当前页面匹配指定文本或包名，达到最大次数后返回未命中。',
  schema: {
    type: 'object',
    properties: {
      textAny: { type: 'array', items: { type: 'string' } },
      packageName: { type: 'string' },
      maxBack: { type: 'number' },
      interval: { type: 'number' },
      timeoutPerCheck: { type: 'number' }
    }
  },
  executor: function (args) {
    let maxBack = Math.floor(typeof args.maxBack === 'number' ? args.maxBack : 5)
    let interval = Math.floor(args.interval || 1000)
    if (maxBack < 0) throw new Error('最大返回次数不能小于 0')
    if (maxBack > 10) throw new Error('超过最大返回次数：10')
    if (interval < 1) interval = 1
    let attempts = 0
    let match = checkMatch(args)
    while (!match.matched && attempts < maxBack) {
      getAutomator().back()
      attempts++
      safeSleep(interval)
      match = checkMatch(args)
    }
    return {
      matched: match.matched,
      reason: match.reason,
      attempts: attempts,
      packageName: match.packageName
    }
  }
}, {
  name: 'action.home',
  description: '回到桌面。',
  schema: { type: 'object' },
  executor: function () {
    if (typeof home === 'function') {
      return { home: home() }
    }
    throw new Error('当前环境不支持 home()')
  }
}]
