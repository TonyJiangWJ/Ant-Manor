let { config } = require('../../config.js')(runtime, this)
let singletonRequire = require('../../lib/SingletonRequirer.js')(runtime, this)
let localOcrUtil = require('../../lib/LocalOcrUtil.js')
let automator = singletonRequire('Automator')
let LogFloaty = singletonRequire('LogFloaty')
let luckyDrawFloaty = singletonRequire('FloatyUtil')
let luckyDrawWarningFloaty = singletonRequire('WarningFloaty')
let widgetUtils = singletonRequire('WidgetUtils')
let manorRunner = require('../../core/AntManorRunner.js')
let luckyDrawPageFeature = /^装[扮粉][抽地]抽乐|^做任务得机会|^立即抽奖$|^返回[庄压]园$|^活动[剩利]余时间|还[剩利]\d+次机会|^\d+次机会即将失效/
let luckyDrawKnownTask = /^(每日签到|消耗饲料[换換]机会|看一[看香]杂货[铺鋪]|去杂货[铺鋪]逛一逛|每日金豆签到|看看金豆夺宝攻略)/
let luckyDrawResult = /^(恭喜|抽奖结果)|\d+件奖品|获得.*(装扮|碎片|蛋卡|加速卡|饲料|好礼|道具)|^(我知道了|知道了|知道啦|开心收下|收下|继续抽奖|再抽一次)$/
let luckyDrawChance = /(?:还[剩利]|^)(\d+)次机会(?:即将失效)?/
let luckyDrawAction = /^(去完成|领取|已完成)$/
let luckyDrawBlocked = /玩游戏|游戏达标|我的花园世界|三国冰河|打个螺丝|分离吧小鸡|伸出援手|捐赠|捐款|订单|招募|[1１一]元/
let luckyDrawContainer = 'com\\.alipay\\.multiplatform\\.phone\\.xriver_integration:id/frameLayout_customContainer'

module.exports = LuckyDrawRunner

function readLuckyDrawOcr () {
  // 不使用截图失败即重启的入口，交由上层处理业务失败和主账号恢复。
  let items
  luckyDrawFloaty.hide()
  if (typeof LogFloaty.hide === 'function') LogFloaty.hide()
  try {
    luckyDrawWarningFloaty.disableTip()
    sleep(180)
    let screen = captureScreen()
    if (!screen) return null
    items = localOcrUtil.recognizeWithBounds(screen, null) || []
  } finally {
    luckyDrawWarningFloaty.enableTip()
    if (typeof LogFloaty.show === 'function') LogFloaty.show()
    luckyDrawFloaty.restore()
  }
  return items.filter(item => item && item.bounds && item.label).map(item => ({
    text: String(item.label).replace(/\s/g, '').replace(/^[|｜丨]+/, ''),
    x: item.bounds.centerX(),
    y: item.bounds.centerY(),
    bounds: item.bounds
  })).filter(item => item.text && item.x >= 0 && item.x < config.device_width && item.y >= 0 && item.y < config.device_height)
}

function clickLuckyDrawText (pattern, items, inRegion) {
  inRegion = inRegion || ((x, y) => x > 0 && x < config.device_width && y > 0 && y < config.device_height)
  let matches = (items || []).filter(item => pattern.test(item.text) && inRegion(item.x, item.y))
  if (matches.length > 1) return false
  let widget = widgetUtils.widgetGetOne(pattern, {
    timeout: 500, suspendWarning: true,
    appendFilter: s => s.filter(node => {
      let bounds = node.bounds()
      return inRegion(bounds.centerX(), bounds.centerY())
    })
  })
  if (widget) {
    let bounds = widget.bounds()
    let x = bounds.centerX(), y = bounds.centerY()
    if (inRegion(x, y) && (!matches.length || (Math.abs(x - matches[0].x) < config.device_width * 0.12 &&
      Math.abs(y - matches[0].y) < config.device_height * 0.04))) return automator.click(x, y) !== false
  }
  let item = matches[0]
  return !!item && automator.click(item.x, item.y) !== false
}

function luckyDrawResultRegion (x, y) {
  return Math.abs(x - config.device_width / 2) < config.device_width * 0.28 &&
    y > config.device_height * 0.15 && y < config.device_height * 0.95
}

function luckyDrawDialogRegion (x, y) {
  return Math.abs(x - config.device_width / 2) < config.device_width * 0.26 &&
    y > config.device_height * 0.35 && y < config.device_height * 0.95
}

function hasLuckyDrawResult (items) {
  return items.some(item => luckyDrawResultRegion(item.x, item.y) &&
    (luckyDrawResult.test(item.text) || /^(知道啦|我知道了|知道了|开心收下|收下)$/.test(item.text)))
}

function readLuckyDrawPanel (items) {
  let chances = items.filter(item => luckyDrawChance.test(item.text) && item.y < config.device_height * 0.8 &&
    Math.abs(item.x - config.device_width / 2) < config.device_width * 0.34)
  if (chances.length !== 1) return null
  let chance = chances[0]
  let buttons = items.filter(item => item.text === '立即抽奖' &&
    Math.abs(item.y - chance.y) < config.device_height * 0.10 &&
    Math.abs(item.x - chance.x) < config.device_width * 0.28)
  let remaining = Number(chance.text.match(luckyDrawChance)[1])
  let button = buttons.length === 1 ? buttons[0] : null
  if (!button && (remaining !== 0 || buttons.length || !items.some(item => /^装[扮粉][抽地]抽乐|^做任务得机会|^返回[庄压]园$/.test(item.text)))) return null
  return { remaining: remaining, button: button }
}

function normalizeTaskText (text) {
  return String(text || '').replace(/[\s\-·•_—–]+/g, '')
}

function classifyTask (row) {
  if (row.action === '领取') return 'collect'
  if (row.action !== '去完成' || !row.title || luckyDrawBlocked.test(row.fullText)) return 'skip'
  let cleanTitle = normalizeTaskText(row.title)
  let cleanFull = normalizeTaskText(row.fullText)
  if (/看一[看香]杂货[铺鋪]|去杂货[铺鋪]逛一逛/.test(cleanTitle)) {
    return /看一[看香]杂货[铺鋪]|(?:^|\D)3[sS秒]/.test(cleanFull) ? 'grocery_short' : 'grocery_long'
  }
  if (/^消耗饲料[换換]机会(?:[（(]\d+\/\d+[）)])?$/.test(cleanTitle)) return 'exchange_food'
  if (/去看看|去生活号|攻略|金豆签到|每日访问|逛一逛|浏览|新玩法|新蛋卡/.test(cleanFull)) return 'light_browse'
  return 'skip'
}

function LuckyDrawRunner () {
  let downScrolls = 0
  let collected = 0

  this.execute = function () {
    downScrolls = 0
    this.executionFailedWithException = false
    this._activeTab = null
    this._taskPageVerified = false
    try {
      if (!this.enterLuckDraw()) return false
      if (this.checkIsEvent() === null) return false
      if (this._has_event_tab) {
        this._attemptedByTab = [Object.create(null), Object.create(null)]
        if (!this.changeToDaily() || !this.runTab()) return false
        this._attemptedByTab[0] = this._lastAttemptedLight || Object.create(null)
        if (!this.changeToEvent() || !this.runTab()) return false
        this._attemptedByTab[1] = this._lastAttemptedLight || Object.create(null)
        return this.confirmAllTabsCompleted()
      }
      return this.runTab()
    } catch (e) {
      this.executionFailedWithException = true
      LogFloaty.pushErrorLog('抽抽乐执行异常')
      return false
    }
  }

  this.confirmAllTabsCompleted = function () {
    let byTab = this._attemptedByTab || [null, null]
    if (!this.changeToDaily() || !this.verifyTabCompleted(byTab[0])) {
      LogFloaty.pushWarningLog('最终复核：日常标签仍有未完成项')
      return false
    }
    if (!this.changeToEvent() || !this.verifyTabCompleted(byTab[1])) {
      LogFloaty.pushWarningLog('最终复核：限定标签仍有未完成项')
      return false
    }
    return true
  }

  this.runTab = function () {
    collected = 0
    this._lastAttemptedLight = Object.create(null)
    return this.doTasks() && this.doCollectAll() && this.doDraw() && this.verifyTabCompleted(this._lastAttemptedLight)
  }

  this.verifyTabCompleted = function (attemptedLight) {
    this.scrollToTop()
    let items = readLuckyDrawOcr()
    if (!this.checkIsEntered(items)) return false
    let panel = readLuckyDrawPanel(items)
    if (panel && panel.remaining > 0) {
      LogFloaty.pushWarningLog('复核发现仍有剩余抽奖机会：' + panel.remaining)
      return false
    }
    for (let screen = 0; screen < 4; screen++) {
      let rows = this.scanVisibleTaskRows(false)
      if (!rows) return false
      let pending = rows.find(row => {
        if (row.action === '领取' && row.title) return true
        let type = classifyTask(row)
        if (type === 'skip') return false
        if ((type === 'grocery_short' || type === 'grocery_long') && /[（(]3\/3[）)]/.test(row.title)) return false
        if (type === 'light_browse' && attemptedLight) {
          let key = row.title.replace(/[（(]\d+\/\d+[）)]$/, '')
          if (attemptedLight[key]) return false
        }
        return true
      })
      if (pending) {
        LogFloaty.pushWarningLog('复核发现仍有未完成的可执行任务：' + pending.title + ' [' + pending.action + ']')
        return false
      }
      if (screen < 3) this.scrollTaskListDown()
    }
    return true
  }

  this.scrollToTop = function (times) {
    let count = Math.max(times || 2, downScrolls + 1)
    for (let i = 0; i < count; i++) {
      let x = Math.round(config.device_width * 0.5)
      automator.swipe(x, Math.round(config.device_height * 0.35), x, Math.round(config.device_height * 0.8), 400)
      sleep(350)
    }
    downScrolls = 0
  }

  this.scrollTaskListDown = function () {
    let x = Math.round(config.device_width * 0.5)
    automator.swipe(x, Math.round(config.device_height * 0.78), x, Math.round(config.device_height * 0.35), 400)
    downScrolls = Math.min(downScrolls + 1, 8)
    sleep(500)
  }

  this.checkIsEntered = function (items) {
    if (typeof items === 'undefined') items = readLuckyDrawOcr()
    if (!items || items.some(item => /^(去抽装扮|确认兑换)$/.test(item.text)) || hasLuckyDrawResult(items)) return false
    let top = items.filter(item => item.y < config.device_height * 0.85)
    if (findTabOcr(items).length === 2 || top.some(item => /^做任务得机会/.test(item.text)) || readLuckyDrawPanel(top)) return true
    // 活动容器会复用；普通领取按钮、签到文案或单独标题都不证明已返回。
    if (top.some(item => /^返回[庄压]园$/.test(item.text)) && top.some(item => /^装[扮粉][抽地]抽乐/.test(item.text))) return true
    let buttons = items.filter(item => item.x > config.device_width * 0.72 && luckyDrawAction.test(item.text))
    let knownRow = items.some(label => label.x < config.device_width * 0.72 && luckyDrawKnownTask.test(label.text) &&
      buttons.some(button => Math.abs(label.y - button.y) < config.device_height * 0.035))
    return (knownRow || (buttons.length > 0 && top.some(item => /^返回[庄压]园$/.test(item.text)))) &&
      !!widgetUtils.widgetGetById(luckyDrawContainer, 350)
  }

  function dismissBrowsePopup (items) {
    items = items || readLuckyDrawOcr()
    if (!items || !items.length) return false
    let giveUp = items.filter(item => /^放弃奖励$/.test(item.text) && luckyDrawDialogRegion(item.x, item.y))
    if (giveUp.length === 1) {
      LogFloaty.pushLog('关闭逛一逛弹窗：放弃奖励')
      if (clickLuckyDrawText(/^放弃奖励$/, items, luckyDrawDialogRegion)) {
        sleep(800)
        return true
      }
    }
    return false
  }

  this.returnToLuckyDraw = function () {
    let items = readLuckyDrawOcr()
    if (this.checkIsEntered(items)) return true
    if (dismissBrowsePopup(items)) {
      if (this.checkIsEntered()) return true
    }
    for (let i = 0; i < 3; i++) {
      automator.back()
      sleep(1200)
      items = readLuckyDrawOcr()
      if (dismissBrowsePopup(items)) {
        items = readLuckyDrawOcr()
      }
      if (this.checkIsEntered(items)) {
        if (this._activeTab == null) return true
        this.scrollToTop()
        items = readLuckyDrawOcr()
        if (!this.checkIsEntered(items)) return false
        return isExpectedTab(this._activeTab, items) || this.changeTab(this._activeTab)
      }
    }
    LogFloaty.pushWarningLog('返回键未能直接回到抽抽乐，先返回桌面再重新进入')
    if (typeof home === 'function') {
      home()
      sleep(1000)
    }
    if (this.enterLuckDraw()) {
      if (this._activeTab == null) return true
      return this.changeTab(this._activeTab)
    }
    LogFloaty.pushErrorLog('未能返回抽抽乐页面')
    return false
  }

  function findTabWidgets () {
    let app = widgetUtils.widgetGetById('^app$', 350)
    let tabBar = app && app.childCount() > 0 ? app.child(0) : null
    tabBar = tabBar && tabBar.childCount() > 0 ? tabBar.child(0) : null
    if (!tabBar || tabBar.childCount() < 2) return []
    let tabs = [tabBar.child(0), tabBar.child(1)]
    return tabs.every((tab, index) => {
      if (!tab || !tab.clickable() || tab.depth() !== 15 || tab.indexInParent() !== index) return false
      let bounds = tab.bounds(), x = bounds.centerX(), y = bounds.centerY()
      return x > 0 && x < config.device_width && y > 0 && y < config.device_height * 0.30 &&
        (index === 0 ? x < config.device_width / 2 : x > config.device_width / 2)
    }) ? tabs : []
  }

  function findTabOcr (items) {
    let top = (items || []).filter(item => item.y > config.device_height * 0.08 && item.y < config.device_height * 0.24)
    let daily = top.find(item => /^日常系列$/.test(item.text) && item.x < config.device_width / 2)
    let event = top.find(item => /^限定活动$/.test(item.text) && item.x > config.device_width / 2)
    if (daily && event && Math.abs(daily.y - event.y) < config.device_height * 0.035) return [daily, event]
    let hasPageAnchor = (items || []).some(item => /^装[扮粉][抽地]抽乐|^返回[庄压]园$|^做任务得机会|^立即抽奖$/.test(item.text))
    if (!hasPageAnchor) return []
    let candidates = top.filter(item => item.y > config.device_height * 0.095 && item.y < config.device_height * 0.145 &&
      !/^装[扮粉][抽地]抽乐|^规则$|^规$|^则$|^限定/.test(item.text) && item.text.length >= 3)
    let left = candidates.find(item => item.x > config.device_width * 0.15 && item.x < config.device_width * 0.48)
    let right = candidates.find(item => item.x > config.device_width * 0.52 && item.x < config.device_width * 0.88)
    if (left && right && Math.abs(left.y - right.y) < config.device_height * 0.025) return [left, right]
    let merged = candidates.filter(item => {
      let b = item.bounds
      if (!b) return false
      let span = b.right - b.left
      return b.left < config.device_width * 0.35 && b.right > config.device_width * 0.65 && span > config.device_width * 0.42
    })
    if (merged.length === 1) {
      let m = merged[0], b = m.bounds, span = b.right - b.left
      return [
        { text: m.text, x: Math.round(b.left + span * 0.25), y: m.y, bounds: b },
        { text: m.text, x: Math.round(b.left + span * 0.75), y: m.y, bounds: b }
      ]
    }
    return []
  }

  function hasEventTabFeature (items) {
    return (items || []).some(item => /^兑换装扮$|^兌换装扮$|^看看金豆夺宝攻略|^每日金豆签到/.test(item.text))
  }

  function hasDailyTabFeature (items) {
    return (items || []).some(item => /^看一[看香]杂货[铺鋪]|^小鸡厨房|^抽抽乐可以抽新蛋卡|^普通$|^高级$|^稀有$|^亲情卡$|^新蛋卡$/.test(item.text))
  }

  function tabFingerprint (items) {
    return (items || []).filter(item => item.y > config.device_height * 0.35 && item.y < config.device_height * 0.72 &&
      !luckyDrawAction.test(item.text) && !luckyDrawChance.test(item.text)).map(item => item.text).sort().join('|')
  }

  this.checkIsEvent = function () {
    sleep(1500)
    this.scrollToTop()
    let items = readLuckyDrawOcr()
    if (!this.checkIsEntered(items)) return null
    this._has_event_tab = findTabWidgets().length === 2 || findTabOcr(items).length === 2
    if (!this._has_event_tab && items.some(item => /^(日常系列|限定活动)/.test(item.text))) {
      LogFloaty.pushErrorLog('未能完整识别抽抽乐标签')
      return null
    }
    return this._has_event_tab
  }

  this.changeTab = function (index) {
    this.scrollToTop()
    let beforeItems = readLuckyDrawOcr()
    if (!this.checkIsEntered(beforeItems)) return false
    let widgets = findTabWidgets()
    let ocrTabs = widgets.length ? [] : findTabOcr(beforeItems)
    let clicked
    if (widgets.length) {
      clicked = automator.clickCenter(widgets[index])
    } else if (ocrTabs.length) {
      clicked = automator.click(ocrTabs[index].x, ocrTabs[index].y)
    } else {
      LogFloaty.pushErrorLog('未找到可切换的抽抽乐标签')
      return false
    }
    if (clicked === false) return false
    sleep(1500)
    let items = readLuckyDrawOcr()
    if (!this.checkIsEntered(items)) return false
    if (!isExpectedTab(index, items, beforeItems, this._activeTab)) {
      let sample = (items || []).slice(0, 12).map(item => item.text).join(',')
      LogFloaty.pushWarningLog('切换抽抽乐标签未确认生效: target=' + index + ' sample=' + sample)
      return false
    }
    this._activeTab = index
    this._taskPageVerified = false
    return true
  }

  function isExpectedTab (index, items, beforeItems, previousTab) {
    let hasEventOnly = hasEventTabFeature(items)
    let hasDailyOnly = hasDailyTabFeature(items)
    if (hasEventOnly && !hasDailyOnly) return index === 1
    if (hasDailyOnly && !hasEventOnly) return index === 0
    let tabs = findTabWidgets()
    if (tabs.length && tabs.every(tab => typeof tab.selected === 'function')) {
      let selected = tabs.map(tab => tab.selected())
      if (selected[0] !== selected[1]) return selected[index]
    }
    if (items.some(item => /^日常系列$/.test(item.text)) && items.some(item => /^限定活动$/.test(item.text))) {
      let eventVisible = items.some(item => /^活动[剩利]余时间/.test(item.text))
      return index === 1 ? eventVisible : !eventVisible
    }
    if (previousTab !== null && previousTab !== index && beforeItems) {
      return tabFingerprint(items) !== tabFingerprint(beforeItems)
    }
    return index === 1 ? hasEventOnly : !hasEventOnly
  }

  this.changeToDaily = function () { return this.changeTab(0) }
  this.changeToEvent = function () { return this.changeTab(1) }

  this.enterLuckDraw = function () {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (manorRunner.launchApp(false, true)) {
        sleep(1000)
        return this.doOpenLuckyDraw()
      }
      LogFloaty.pushWarningLog('打开蚂蚁庄园界面失败，第' + (attempt + 1) + '次')
    }
    return false
  }

  this.confirmLuckyDrawEntry = function () {
    let clicked = false, maxPolls = 4
    let isGuideBtn = (x, y) => x > config.device_width * 0.25 && x < config.device_width * 0.75 &&
      y > config.device_height * 0.45 && y < config.device_height * 0.80
    for (let wait = 0; wait < maxPolls; wait++) {
      sleep(wait === 0 ? 1000 : 1500)
      let items = readLuckyDrawOcr()
      if (!items) continue
      if (this.checkIsEntered(items)) return true
      if (!clicked && items.some(item => item.text === '去抽装扮')) {
        clicked = clickLuckyDrawText(/^去抽装扮$/, items)
        if (clicked) maxPolls = Math.max(maxPolls, wait + 4)
      } else if (!clicked && items.some(item => item.text === '去看看' && isGuideBtn(item.x, item.y))) {
        clicked = clickLuckyDrawText(/^去看看$/, items, isGuideBtn)
        if (clicked) maxPolls = Math.max(maxPolls, wait + 4)
      }
    }
    LogFloaty.pushWarningLog('点击入口后未确认进入抽抽乐页面')
    return false
  }

  this.doOpenLuckyDraw = function () {
    let items = readLuckyDrawOcr()
    if (!items) return false
    if (this.checkIsEntered(items)) return true
    if (items.some(item => item.text === '饲料任务')) return this.openLuckyDrawFromFodder()
    let pattern = /^[（(「【]?(?:[I1l|]?P|装扮?)?[抽独地]抽乐[）)」】]?$/
    let entries = items.filter(item => pattern.test(item.text))
    if (entries.length > 1) {
      let sideEntries = entries.filter(item => item.x < config.device_width * 0.35 &&
        item.y > config.device_height * 0.15 && item.y < config.device_height * 0.45)
      if (sideEntries.length === 1) entries = sideEntries
    }
    if (entries.length === 1) {
      if (automator.click(entries[0].x, entries[0].y) !== false && this.confirmLuckyDrawEntry()) {
        return true
      }
    }
    let food = manorRunner.yoloCheck('领饲料入口', { labelRegex: 'collect_food' })
    if (!food || automator.click(food.x, food.y) === false) return false
    return this.openLuckyDrawFromFodder()
  }

  this.openLuckyDrawFromFodder = function () {
    let width = config.device_width, height = config.device_height
    let dailyTitle = /^(?:[（(「【]抽抽乐[）)」】].*|装扮抽抽乐|抽抽乐)$/
    let fallbackTitle = /抽抽乐/
    let findRowButton = function (items, header, title) {
      let buttons = items.filter(item => item.x > width * 0.72 && item.y > header.y &&
        /^(去完成|去看看|领取|已领取)$/.test(item.text.replace(/^[（(]+/, '')) &&
        item.y >= title.y - height * 0.01 && item.y <= title.y + height * 0.035)
      if (buttons.length > 1) return { ambiguous: true }
      return { button: buttons.length === 1 ? buttons[0] : null }
    }
    let clickRow = (title, btn) => {
      let btnText = btn.text.replace(/^[（(]+/, '')
      if (btnText === '已领取') {
        return automator.click(title.x, title.y) !== false && this.confirmLuckyDrawEntry()
      }
      if (btnText === '领取') {
        // 饲料任务中日常抽抽乐已完成待领90g饲料，点击「领取」只领饲料不跳页
        automator.click(btn.x, btn.y)
        sleep(1000)
        return null
      }
      return automator.click(btn.x, btn.y) !== false && this.confirmLuckyDrawEntry()
    }
    let fallbackSeen = false
    for (let page = 0; page < 5; page++) {
      let items = null, header = null
      for (let attempt = 0; attempt < 3; attempt++) {
        sleep(attempt === 0 ? 700 : 500)
        items = readLuckyDrawOcr()
        header = items && items.find(item => item.text === '饲料任务')
        if (header) break
      }
      if (!header) {
        LogFloaty.pushWarningLog('抽抽乐入口：未确认饲料任务列表')
        return false
      }
      let titles = items.filter(item => item.y > header.y && item.x >= width * 0.20 && item.x < width * 0.72 &&
        dailyTitle.test(item.text) && !/金豆|限定装扮/.test(item.text))
      if (titles.length > 1) {
        LogFloaty.pushWarningLog('抽抽乐入口：日常任务标题不唯一')
        return false
      }
      if (titles.length === 1) {
        let res = findRowButton(items, header, titles[0])
        if (res.ambiguous) {
          LogFloaty.pushWarningLog('抽抽乐入口：同行按钮不唯一')
          return false
        }
        if (res.button) {
          let opened = clickRow(titles[0], res.button)
          if (opened !== null) return opened
          // 刚领完饲料，不翻页直接重扫当前屏（可能变为已领取或下沉，露出限定入口）
          continue
        }
      }
      let fbTitles = items.filter(item => item.y > header.y && item.x >= width * 0.20 && item.x < width * 0.72 &&
        fallbackTitle.test(item.text) && /金豆|限定/.test(item.text))
      if (fbTitles.length === 1 && titles.length === 0) {
        let fbRes = findRowButton(items, header, fbTitles[0])
        if (fbRes.button) {
          let fbBtnText = fbRes.button.text.replace(/^[（(]+/, '')
          if (fbBtnText === '去完成' || fbBtnText === '去看看') {
            return clickRow(fbTitles[0], fbRes.button)
          }
          if (fbBtnText === '领取') {
            automator.click(fbRes.button.x, fbRes.button.y)
            sleep(1000)
            continue
          }
          fallbackSeen = true
        }
      }
      if (page < 4) {
        let x = Math.round(width * 0.5)
        let top = Math.max(Math.round(height * 0.66), Math.round(header.y + height * 0.08))
        let bottom = Math.round(height * 0.91)
        if (top >= bottom || automator.swipe(x, bottom, x, top, 500) === false) return false
      }
    }
    LogFloaty.pushWarningLog(fallbackSeen ? '抽抽乐入口：仅见限定入口但未命中按钮' : '抽抽乐入口：未找到日常任务同行按钮')
    return false
  }

  this.scanVisibleTaskRows = function (includeWidgetRewards) {
    let items = readLuckyDrawOcr()
    if (!items || !items.length) return null
    let splitX = config.device_width * 0.72
    let minY = config.device_height * 0.08
    let height = config.device_height
    let radius = height * 0.035
    let actions = items.filter(item => item.x > splitX && item.y > minY && luckyDrawAction.test(item.text))
    // 滚动只能延续已核验的页面；外跳和弹窗后必须重新确认，不能沿用旧坐标。
    if (!this.checkIsEntered(items) && !(downScrolls > 0 && this._taskPageVerified &&
      !hasLuckyDrawResult(items) && !items.some(item => /^(确认兑换|去抽装扮|关闭)$/.test(item.text) &&
        luckyDrawDialogRegion(item.x, item.y)) && widgetUtils.widgetGetById(luckyDrawContainer, 350))) return null
    this._taskPageVerified = true
    if (includeWidgetRewards && !actions.some(item => item.text === '领取')) {
      let reward = widgetUtils.widgetGetOne(/^领取$/, {
        timeout: 350, suspendWarning: true,
        appendFilter: s => s.filter(node => node.bounds().centerX() > splitX && node.bounds().centerY() > minY)
      })
      if (reward) {
        let bounds = reward.bounds()
        if (bounds.centerX() < config.device_width && bounds.centerY() < config.device_height) {
          actions.push({ text: '领取', bounds: bounds, x: bounds.centerX(), y: bounds.centerY() })
        }
      }
    }
    actions.sort((a, b) => a.y - b.y)
    let labels = items.filter(item => item.x < splitX && item.y > minY && !luckyDrawAction.test(item.text) &&
      !luckyDrawPageFeature.test(item.text) && !/^(日常系列|限定活动)$/.test(item.text))
    return actions.map((button, index) => {
      // 同一文本只归到最近的一行，避免相邻任务的副标题为未知任务解锁。
      let top = index === 0 ? button.y - radius : Math.max(button.y - radius, (actions[index - 1].y + button.y) / 2)
      let bottom = index === actions.length - 1 ? button.y + radius : Math.min(button.y + radius, (button.y + actions[index + 1].y) / 2)
      let fragments = labels.filter(item => item.y >= top && item.y < bottom).sort((a, b) => a.y - b.y)
      // 标题必须锚定在按钮中心同高或略上方，不能把只露出的副标题当成标题。
      let heading = fragments.find(item => item.y >= button.y - height * 0.028 && item.y <= button.y + height * 0.004)
      let title = heading ? fragments.filter(item => Math.abs(item.y - heading.y) < height * 0.008)
        .sort((a, b) => a.x - b.x).map(item => item.text).join('') : ''
      let fullText = fragments.filter(item => heading && item.y >= heading.y && item.y <= button.y + height * 0.028)
        .map(item => item.text).join('')
      // 若黑名单文本位于两行交界，也不将它附近的去完成按钮视作安全任务。
      let blocked = labels.find(item => Math.abs(item.y - button.y) <= radius && luckyDrawBlocked.test(item.text))
      return { action: button.text, btnBounds: button.bounds, title: title, fullText: blocked ? fullText + blocked.text : fullText }
    })
  }

  this.collectTaskReward = function (row) {
    collected++
    if (!row.title || automator.click(row.btnBounds.centerX(), row.btnBounds.centerY()) === false) return false
    sleep(1000)
    return true
  }

  this.confirmFoodExchange = function () {
    let items = readLuckyDrawOcr()
    let confirm = items && items.filter(item => item.text === '确认兑换' && luckyDrawDialogRegion(item.x, item.y))
    let foodContext = confirm && confirm.length === 1 && items.some(item => item.x > config.device_width * 0.28 &&
      item.x < config.device_width * 0.72 && item.y < confirm[0].y && confirm[0].y - item.y < config.device_height * 0.24 &&
      /饲料/.test(item.text) && /[兑兌][换換]|[换換]取|消耗/.test(item.text) && !luckyDrawKnownTask.test(item.text))
    if (!foodContext || hasLuckyDrawResult(items)) {
      LogFloaty.pushErrorLog('未识别到饲料兑换确认弹窗')
      return false
    }
    // 兑换是消耗操作，不接受只有背景任务文字或同名控件的页面。
    if (!clickLuckyDrawText(/^确认兑换$/, items, luckyDrawDialogRegion)) return false
    sleep(1500)
    items = readLuckyDrawOcr()
    if (!this.checkIsEntered(items)) {
      LogFloaty.pushErrorLog('未确认饲料兑换弹窗已关闭')
      this.returnToLuckyDraw()
      return false
    }
    return true
  }

  function taskRowsFingerprint (rows) {
    if (!rows || !rows.length) return ''
    return rows.map(row => row.title + ':' + row.action).join('|')
  }

  function scanRowsWithRetry (runner, includeWidgetRewards) {
    let rows = runner.scanVisibleTaskRows(includeWidgetRewards)
    if (rows) return rows
    let items = readLuckyDrawOcr()
    if (items && hasLuckyDrawResult(items)) {
      runner.closeDrawResultDialog(items)
    }
    sleep(1200)
    return runner.scanVisibleTaskRows(includeWidgetRewards)
  }

  this.doTasks = function () {
    let attemptedLight = Object.create(null)
    this._lastAttemptedLight = attemptedLight
    let groceries = 0, exchanges = 0
    this.scrollToTop()
    let maxScreens = 6
    let screen = 0, moves = 0, sameBottomCount = 0, lastFingerprint = ''
    for (; screen < maxScreens && moves < 80; moves++) {
      let rows = scanRowsWithRetry(this, false)
      if (!rows) {
        LogFloaty.pushWarningLog('扫描抽抽乐任务列表失败，退出本标签任务')
        return false
      }
      let reward = rows.find(row => row.action === '领取' && row.title)
      if (reward && collected < 15) {
        if (!this.collectTaskReward(reward)) return false
        lastFingerprint = ''
        sameBottomCount = 0
        continue
      }
      let acted = false
      for (let i = 0; i < rows.length; i++) {
        let row = rows[i], type = classifyTask(row)
        let key = normalizeTaskText(row.title).replace(/[（(]\d+\/\d+[）)]$/, '')
        let grocery = type === 'grocery_short' || type === 'grocery_long'
        if (grocery && groceries < 5 && !/[（(]3\/3[）)]/.test(row.title)) {
          groceries++
        } else if (type === 'exchange_food' && exchanges < 4) {
          exchanges++
        } else if (type === 'light_browse' && !attemptedLight[key]) {
          attemptedLight[key] = true
        } else {
          continue
        }
        LogFloaty.pushLog('执行任务：' + row.title + ' [' + type + ']')
        if (automator.click(row.btnBounds.centerX(), row.btnBounds.centerY()) === false) return false
        if (type === 'exchange_food') {
          sleep(1000)
          if (!this.confirmFoodExchange()) return false
        } else {
          if (grocery) {
            if (type === 'grocery_short') {
              sleep(5000)
              if (!this.checkIsEntered()) automator.randomScrollDown()
            } else {
              this.doBrowseAds()
            }
          } else {
            sleep(2500)
            if (/金豆签到/.test(row.fullText) && !this.checkIsEntered()) {
              clickLuckyDrawText(/^(签到|立即签到)$/, readLuckyDrawOcr())
            }
            sleep(3000)
          }
          if (!this.returnToLuckyDraw()) return false
        }
        // 返回后列表可能重置，重新扫描当前视口，不能用上一次的坐标。
        screen = 0
        lastFingerprint = ''
        sameBottomCount = 0
        acted = true
        break
      }
      if (!acted) {
        let fp = taskRowsFingerprint(rows)
        if (screen > 0 && fp && fp === lastFingerprint) {
          if (++sameBottomCount >= 2) return true
        } else {
          lastFingerprint = fp
          sameBottomCount = 0
        }
        if (++screen < maxScreens) this.scrollTaskListDown()
      }
    }
    return screen === maxScreens
  }

  this.doCollectAll = function () {
    this.scrollToTop()
    let maxScreens = 6
    let lastFingerprint = '', sameBottomCount = 0
    for (let screen = 0; screen < maxScreens;) {
      let rows = scanRowsWithRetry(this, true)
      if (!rows) {
        LogFloaty.pushWarningLog('扫描抽抽乐领取列表失败')
        return false
      }
      let reward = rows.find(row => row.action === '领取' && row.title)
      if (reward) {
        if (collected >= 15 || !this.collectTaskReward(reward)) return false
        lastFingerprint = ''
        sameBottomCount = 0
      } else {
        let fp = taskRowsFingerprint(rows)
        if (screen > 0 && fp && fp === lastFingerprint) {
          if (++sameBottomCount >= 2) return true
        } else {
          lastFingerprint = fp
          sameBottomCount = 0
        }
        if (++screen < maxScreens) this.scrollTaskListDown()
      }
    }
    return true
  }

  this.doBrowseAds = function () {
    sleep(1000)
    let items = readLuckyDrawOcr()
    if (this.checkIsEntered(items)) return
    dismissBrowsePopup(items)
    for (let second = 0; second < 16; second++) {
      if (second === 4 || second === 10) {
        dismissBrowsePopup()
      }
      if (second % 2 === 0) automator.randomScrollDown()
      else automator.randomScrollUp()
      sleep(1000)
    }
  }

  this.closeDrawResultDialog = function (items) {
    if (!items || !hasLuckyDrawResult(items)) return false
    let pattern = /^(知道啦|我知道了|知道了|开心收下|收下|关闭)$/
    if (items.some(item => pattern.test(item.text) && luckyDrawDialogRegion(item.x, item.y))) {
      return clickLuckyDrawText(pattern, items, luckyDrawDialogRegion)
    }
    let widget = widgetUtils.widgetGetOne(/^(知道啦|我知道了|知道了|开心收下|收下)$/, { timeout: 500, suspendWarning: true })
    if (widget && luckyDrawDialogRegion(widget.bounds().centerX(), widget.bounds().centerY())) {
      return automator.clickCenter(widget) !== false
    }
    // 只有识别到结果弹窗才允许寻找底部居中的关闭控件。
    let matches = selector().clickable().filter(node => {
      let bounds = node.bounds(), width = bounds.width(), height = bounds.height()
      return height > 0 && width >= config.device_width * 0.025 && width <= config.device_width * 0.12 &&
        width / height > 0.9 && width / height < 1.1 &&
        bounds.centerY() > config.device_height * 0.55 && bounds.centerY() < config.device_height * 0.95 &&
        Math.abs(bounds.centerX() - config.device_width / 2) < config.device_width * 0.06
    }).find()
    if (matches) {
      let count = typeof matches.size === 'function' ? matches.size() : matches.length
      if (count === 1) {
        let close = typeof matches.get === 'function' ? matches.get(0) : matches[0]
        if (close && automator.clickCenter(close) !== false) return true
      }
    }
    // 抽中装扮弹窗仅显示「穿上装扮」主按钮、无「我知道了」且关闭×无无障碍节点时，点击主按钮正下方居中关闭图标。
    let wearBtn = items.find(item => /^(穿上装扮|去穿戴|立即装扮|立即使用)$/.test(item.text) && luckyDrawDialogRegion(item.x, item.y))
    if (wearBtn) {
      let closeY = Math.round(wearBtn.y + config.device_height * 0.085)
      if (closeY < config.device_height * 0.95) {
        return automator.click(Math.round(config.device_width / 2), closeY) !== false
      }
    }
    return false
  }

  this.doDraw = function () {
    this.scrollToTop()
    let previous = null
    let lastItems = []
    for (let drawn = 0; drawn <= 25; drawn++) {
      let items = readLuckyDrawOcr() || []
      if (drawn > 0) {
        for (let wait = 0; wait < 3 && !hasLuckyDrawResult(items); wait++) {
          let currentPanel = readLuckyDrawPanel(items)
          if (currentPanel && previous !== null && currentPanel.remaining < previous) break
          sleep(2000)
          items = readLuckyDrawOcr() || []
        }
      }
      lastItems = items
      if (drawn > 0 && hasLuckyDrawResult(items)) {
        if (!this.closeDrawResultDialog(items)) break
        sleep(1000)
        items = readLuckyDrawOcr() || []
        lastItems = items
      }
      if (hasLuckyDrawResult(items) || items.some(item => /^(确认兑换|去抽装扮|关闭)$/.test(item.text) &&
        luckyDrawDialogRegion(item.x, item.y))) break
      let panel = readLuckyDrawPanel(items)
      // 不复用坐标；次数没有下降时，不重复点击可能仍被弹层覆盖的按钮。
      if (!panel || (previous !== null && panel.remaining >= previous)) break
      if (panel.remaining === 0) return true
      if (drawn === 25 || automator.click(panel.button.x, panel.button.y) === false) break
      previous = panel.remaining
      sleep(3000)
    }
    let sample = lastItems.slice(0, 10).map(item => item.text).join(',')
    LogFloaty.pushErrorLog('未确认抽奖机会用完，或已达到单页抽奖上限 sample=' + sample)
    return false
  }
}
