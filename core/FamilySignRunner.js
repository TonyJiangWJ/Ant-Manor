
let { config } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let FileUtils = singletonRequire('FileUtils')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
// 代理图片资源回收
let resourceMonitor = require('../lib/ResourceMonitor.js')(runtime, this)
let manorRunner = require('../core/AntManorRunner.js')
let familyEggDonation = require('../lib/EggDonation.js')
let collector = require('../core/FodderCollector.js')
let unlocker = require('../lib/Unlock.js')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let yoloTrainHelper = singletonRequire('YoloTrainHelper')
let YoloDetection = singletonRequire('YoloDetectionUtil')
let automator = singletonRequire('Automator')
let LogFloaty = singletonRequire('LogFloaty')
let WarningFloaty = singletonRequire('WarningFloaty')
let FloatyInstance = singletonRequire('FloatyUtil')
let NotificationHelper = singletonRequire('Notification')
FloatyInstance.enableLog()
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog, debugForDev, clearLogFile, flushAllLogs } = singletonRequire('LogUtils')

function FamilySinger () {

  this.enterFamily = function () {
    LogFloaty.pushLog('等待打开蚂蚁庄园页面')
    let retryCount = 0
    let launched = false
    while (!(launched = manorRunner.launchApp(false, true)) && retryCount++ < 3) {
      // 等待打开
      LogFloaty.pushErrorLog('打开蚂蚁庄园界面失败，等待重试' + retryCount)
    }
    if (!launched) {
      LogFloaty.pushErrorLog('校验失败，进入家庭页面失败')
      return false
    }
    // 等待界面加载完毕
    sleep(1000)
    return enterFamily()
  }

  this.haveNotBeenEnteredAnyFamily = function () {
    let ocrRegion = [0, config.device_height * 0.8, config.device_width, config.device_height * 0.2]
    if (manorRunner.checkByOcr(ocrRegion, '(创建|加入)家庭')) {
      LogFloaty.pushErrorLog('未加入任何家庭')
      return true
    }
    return false
  }

  function isDrawerOpened () {
    return widgetUtils.widgetCheck('每日捐蛋.*|每日24点更新任务哦', 1000) && widgetUtils.widgetCheck('关闭', 500)
  }

  function getFamilyBottomOcrRegion () {
    return [0, config.device_height * 0.8, config.device_width, config.device_height * 0.2]
  }

  function isInFamilyHome () {
    return !!manorRunner.checkByOcr(getFamilyBottomOcrRegion(), '家庭管理|立即签到|.*亲密度')
  }

  function tryBackToFamily (closeDrawer) {
    for (let backRetry = 0; backRetry < 3; backRetry++) {
      automator.back()
      sleep(1000)
      if (isDrawerOpened()) {
        if (closeDrawer) {
          automator.click(config.device_width / 2, config.device_height * 0.25)
          sleep(1000)
        }
        return true
      }
      if (isInFamilyHome()) {
        return true
      }
    }
    return false
  }

  /**
   * 打开抽屉
   */
  this.openDrawer = function () {
    if (isDrawerOpened()) {
      LogFloaty.pushLog('当前抽屉已打开')
      return true
    }
    let ocrRegion = getFamilyBottomOcrRegion()
    LogFloaty.pushLog('查找 攒亲密度')
    if (clickByOcr('.*亲密度', ocrRegion)) {
      LogFloaty.pushLog('找到了 攒亲密度')
      sleep(1000)
      let opened = widgetUtils.widgetGetOne('关闭', 1000)
      if (!opened) {
        LogFloaty.pushErrorLog('未能打开抽屉')
        return false
      }
      return true
    }
    // 打开失败
    LogFloaty.pushErrorLog('打开抽屉失败 ocr无法找到 攒亲密度')
    return false
  }

  /**
   * 确保处于家庭任务抽屉；若已离开家庭页面则自动重进一次家庭后再打开抽屉
   */
  this.ensureDrawerOpened = function () {
    if (this.openDrawer()) {
      return true
    }
    LogFloaty.pushWarningLog('打开抽屉失败，尝试重新进入家庭页面')
    if (!this.enterFamily()) {
      LogFloaty.pushErrorLog('重新进入家庭页面失败')
      return false
    }
    return this.openDrawer()
  }

  function getNodeText (node) {
    if (!node) return ''
    let t = (typeof node.text === 'function' ? node.text() : '') || ''
    let d = (typeof node.desc === 'function' ? node.desc() : '') || ''
    return (t || d || '') + ''
  }

  function isCompletedTitleText (titleText) {
    if (!titleText) return false
    if (/已完成/.test(titleText)) return true
    let progress = /\((\d+)\/(\d+)\)/.exec(titleText)
    if (progress) {
      let done = parseInt(progress[1], 10)
      let total = parseInt(progress[2], 10)
      if (total > 0 && done >= total) {
        return true
      }
    }
    return false
  }

  function isCompletedActionText (actionText) {
    return /^(明天再来|已完成)$/.test((actionText || '').trim())
  }

  function isButtonLikeNode (node) {
    if (!node) return false
    let cls = (typeof node.className === 'function' ? node.className() : '') || ''
    let clickable = typeof node.clickable === 'function' ? !!node.clickable() : false
    return /Button$/i.test(cls) || clickable
  }

  function findRowActionButton (taskNode) {
    if (!taskNode) return null
    let taskBounds = typeof taskNode.bounds === 'function' ? taskNode.bounds() : null
    let taskCenterY = taskBounds ? taskBounds.centerY() : null
    let rowContainer = typeof taskNode.parent === 'function' ? taskNode.parent() : null
    if (!rowContainer) return null

    // 1. 优先适配抽屉扁平两两成对结构：listContainer 下紧邻 rowContainer 的右侧 Button 兄弟节点
    let listContainer = typeof rowContainer.parent === 'function' ? rowContainer.parent() : null
    if (listContainer && typeof listContainer.children === 'function') {
      let siblings = listContainer.children() || []
      let rowIndex = -1
      for (let i = 0; i < siblings.length; i++) {
        let sib = siblings[i]
        if (!sib) continue
        if (sib === rowContainer || (typeof sib.equals === 'function' && sib.equals(rowContainer))) {
          rowIndex = i
          break
        }
        if (rowIndex < 0 && taskBounds && typeof sib.bounds === 'function') {
          let sbd = sib.bounds()
          if (sbd && sbd.left <= taskBounds.left && sbd.right >= taskBounds.right &&
              sbd.top <= taskBounds.top && sbd.bottom >= taskBounds.bottom) {
            rowIndex = i
          }
        }
      }
      if (rowIndex >= 0 && rowIndex + 1 < siblings.length) {
        let nextSibling = siblings[rowIndex + 1]
        let nextText = getNodeText(nextSibling).trim()
        if (nextSibling && isButtonLikeNode(nextSibling) && nextText) {
          let nbd = typeof nextSibling.bounds === 'function' ? nextSibling.bounds() : null
          if (taskCenterY === null || !nbd || Math.abs(nbd.centerY() - taskCenterY) < 180) {
            return nextSibling
          }
        }
      }
      // 兜底：在 listContainer 中按同 Y 轴查找右侧可点击按钮
      for (let j = 0; j < siblings.length; j++) {
        let cand = siblings[j]
        if (!cand || cand === rowContainer || (typeof cand.equals === 'function' && cand.equals(rowContainer))) continue
        let candText = getNodeText(cand).trim()
        if (!candText || !isButtonLikeNode(cand)) continue
        let cbd = typeof cand.bounds === 'function' ? cand.bounds() : null
        if (taskCenterY !== null && cbd && Math.abs(cbd.centerY() - taskCenterY) < 150) {
          return cand
        }
      }
    }

    // 2. 兼容按钮直接位于 taskNode.parent() 下的结构
    if (typeof rowContainer.children === 'function') {
      let children = rowContainer.children() || []
      for (let k = 0; k < children.length; k++) {
        let child = children[k]
        if (!child || child === taskNode || (typeof child.equals === 'function' && child.equals(taskNode))) continue
        let childText = getNodeText(child).trim()
        if (!childText || !isButtonLikeNode(child)) continue
        let bd = typeof child.bounds === 'function' ? child.bounds() : null
        if (taskCenterY === null || !bd || Math.abs(bd.centerY() - taskCenterY) < 150) {
          return child
        }
      }
    }
    return null
  }

  function findTaskItem (titleRegex, timeout) {
    let titleNode = widgetUtils.widgetGetOne(titleRegex, typeof timeout === 'number' ? timeout : 1000)
    if (!titleNode) {
      return null
    }
    let titleText = getNodeText(titleNode).trim()
    let actionBtn = findRowActionButton(titleNode)
    let actionText = getNodeText(actionBtn).trim()
    let completed = isCompletedTitleText(titleText) || isCompletedActionText(actionText)
    return {
      titleNode: titleNode,
      titleText: titleText,
      actionBtn: actionBtn,
      actionText: actionText,
      completed: completed
    }
  }

  /**
   * 检查每日任务是否完成
   */
  this.checkSuccess = function () {
    let eggTask = findTaskItem('每日捐蛋.*', 3000)
    if (!eggTask) {
      LogFloaty.pushErrorLog('打开抽屉失败')
      return false
    }
    if (!eggTask.completed || /去捐蛋/.test(eggTask.actionText)) {
      LogFloaty.pushWarningLog('每日捐蛋任务未完成：' + eggTask.titleText + (eggTask.actionText ? ' [' + eggTask.actionText + ']' : ''))
      return false
    }
    let sportTask = findTaskItem('一起运动.*', 1000)
    if (!sportTask) {
      if (widgetUtils.widgetCheck('.*去捐步.*', 500)) {
        LogFloaty.pushWarningLog('一起运动任务未完成')
        return false
      }
      LogFloaty.pushWarningLog('未能找到一起运动任务项，判定未完成')
      return false
    }
    if (/暂不满足捐步条件/.test(sportTask.actionText)) {
      LogFloaty.pushLog('一起运动步数不足，暂不满足捐步条件，跳过校验')
    } else if (!sportTask.completed || /去捐步/.test(sportTask.actionText)) {
      LogFloaty.pushWarningLog('一起运动任务未完成：' + sportTask.titleText + (sportTask.actionText ? ' [' + sportTask.actionText + ']' : ''))
      return false
    }
    let takeoutTask = findTaskItem('.*外卖红包.*', 500)
    if (takeoutTask && !takeoutTask.completed) {
      LogFloaty.pushWarningLog('外卖红包任务未完成：' + takeoutTask.titleText + (takeoutTask.actionText ? ' [' + takeoutTask.actionText + ']' : ''))
      return false
    }
    return true
  }

  /**
   * 投喂美食
   */
  this.feedFamily = function () {
    let feedBtn = widgetUtils.widgetGetOne('去请客', 1000)
    if (feedBtn) {
      feedBtn.click()
      LogFloaty.pushLog('找到了 去请客')
      // 等待
      sleep(1000)
      let confirm = widgetUtils.widgetGetOne('确认.*', 1000)
      if (confirm) {
        confirm.click()
        LogFloaty.pushLog('等待喂食动画结束')
        sleep(5000)
      }
      return true
    } else {
      LogFloaty.pushWarningLog('未找到 去请客 按钮，投喂失败')
      return false
    }
  }

  /**
   * 投喂一个
   * @returns 
   */
  this.feedOne = function () {
    let feedBtn = widgetUtils.widgetGetOne('去喂食', 1000)
    if (feedBtn) {
      feedBtn.click()
      LogFloaty.pushLog('找到了 去喂食')
      // 等待
      sleep(1000)
      let confirm = widgetUtils.widgetGetOne('确认.*', 1000)
      if (confirm) {
        confirm.click()
        sleep(500)
      }
      return true
    } else {
      LogFloaty.pushWarningLog('未找到 去喂食 按钮，投喂失败')
      return false
    }
  }


  /**
   * 指派
   * @returns 
   */
  this.assignDuties = function () {
    let feedBtn = widgetUtils.widgetGetOne('去指派', 1000)
    if (feedBtn) {
      feedBtn.click()
      LogFloaty.pushLog('找到了 去指派')
      // 等待
      sleep(2000)
      let confirm = widgetUtils.widgetGetOne('确认.*', 1000)
      if (confirm) {
        confirm.click()
        LogFloaty.pushLog('点击确认按钮')
        sleep(500)
      } else {
        LogFloaty.pushErrorLog('未能找到 确认 按钮')
      }
      return true
    } else {
      LogFloaty.pushWarningLog('未找到 去指派 按钮，指派失败')
      return false
    }
  }

  /**
   * 执行签到 1贡献点
   * @returns 
   */
  this.execSign = function () {
    if (clickByOcr('立即签到')) {
      sleep(1000)
      let confirmBtn = widgetUtils.widgetGetOne('开心收下', 1000)
      if (confirmBtn) {
        LogFloaty.pushLog('找到了开心收下')
        automator.clickCenter(confirmBtn)
        sleep(1000)
      }
      if (isDrawerOpened()) {
        LogFloaty.pushLog('签到完成（任务抽屉已打开）')
        return true
      }
      if (widgetUtils.widgetCheck('去指派|去分享|去喂食', 3000)) {
        LogFloaty.pushLog('签到完成')
        // 关闭抽屉并等待动画完成
        automator.click(config.device_width / 2, config.device_height * 0.25)
        sleep(1000)
        return true
      } else {
        LogFloaty.pushErrorLog('未能找到签到完成控件，可能签到失败了')
        return false
      }
    } else {
      let ocrRegion = getFamilyBottomOcrRegion()
      if (manorRunner.checkByOcr(ocrRegion, '.*亲密度')) {
        LogFloaty.pushLog('今日签到已完成')
        return true
      }
      LogFloaty.pushErrorLog('无法找到立即签到')
    }
  }

  function ensureVisible (getter, visibleRange, tryTime) {
    tryTime = tryTime || 1
    if (tryTime > 3) {
      warnInfo(['查找目标多次，直接返回'])
      return getter()
    }
    let target = getter()
    if (target) {
      let boundsInfo = target.bounds()
      if (boundsInfo.top > visibleRange.top && boundsInfo.bottom <= visibleRange.bottom) {
        return target
      }
      if (boundsInfo.top < visibleRange.top) {
        let startY = visibleRange.top + 100, endY = startY + visibleRange.top - boundsInfo.top
        debugInfo(['控件在可见范围顶部，向下滑动 {} => {}', startY, endY])
        automator.gestureUp(startY, endY, 500)
      } else if (boundsInfo.bottom > visibleRange.bottom) {
        let startY = visibleRange.bottom - 200, endY = startY - (visibleRange.bottom - boundsInfo.bottom)
        debugInfo(['控件在可见范围底部，向上滑动 {} => {}', startY, endY])
        automator.gestureDown(startY, endY, 500)
      }
      return ensureVisible(getter, visibleRange, tryTime + 1)
    } else {
      errorInfo('未能找到目标控件')
    }
  }

  /**
   * 执行捐蛋 10贡献点
   * @returns {boolean} 是否需要重新进入家庭页面
   */
  this.donateEgg = function () {
    let eggTask = findTaskItem('每日捐蛋.*', 1000)
    if (eggTask && eggTask.completed && !/去捐蛋/.test(eggTask.actionText)) {
      LogFloaty.pushLog('每日捐蛋任务已完成，跳过')
      return false
    }
    LogFloaty.pushLog('查找去捐蛋')
    let donateEggEntry = ensureVisible(() => widgetUtils.widgetGetOne('.*去捐蛋.*'), { top: config.device_height * 0.35, bottom: config.device_height - config.scaleRate * 300 })
    if (donateEggEntry) {
      LogFloaty.pushLog('找到了去捐蛋')
      automator.clickCenter(donateEggEntry)
      sleep(1000)
      donateEggEntry = widgetUtils.widgetGetOne('.*去捐蛋.*')
      if (donateEggEntry) {
        LogFloaty.pushLog('找到了去捐蛋')
        automator.clickCenter(donateEggEntry)
        sleep(2500)
        // 执行捐蛋操作
        familyEggDonation(widgetUtils, automator, findByWidgetAndRecheckByOcr,
          message => LogFloaty.pushLog(message), () => {
            LogFloaty.pushErrorLog('未找到立即捐蛋 可能没有捐蛋次数')
            let confirmBtn = findByWidgetAndRecheckByOcr("立即参与|去参与")
            if (confirmBtn) {
              automator.clickCenter(confirmBtn)
              LogFloaty.pushLog('点击了活动确认按钮')
              sleep(1000)
            }
          })
        // 执行返回，已回到家庭页/抽屉则免重进
        if (tryBackToFamily(false)) {
          LogFloaty.pushLog('捐蛋后已返回家庭页面，无需重新进入')
          return false
        }
        return true
      }
    } else {
      LogFloaty.pushErrorLog('未找到去捐蛋 可能已经捐过了')
    }
    return false
  }

  // 每日捐步，2贡献点
  this.donateSport = function () {
    let sportTask = findTaskItem('一起运动.*', 1000)
    if (sportTask && /暂不满足捐步条件/.test(sportTask.actionText)) {
      LogFloaty.pushLog('一起运动步数不足，暂不满足捐步条件，跳过')
      return true
    }
    if (sportTask && sportTask.completed && !/去捐步/.test(sportTask.actionText)) {
      LogFloaty.pushLog('一起运动捐步任务已完成，跳过')
      return true
    }
    let donateSportEntry = widgetUtils.widgetGetOne('去捐步')
    // TODO 使控件可见
    if (donateSportEntry) {
      LogFloaty.pushLog('找到了去捐步')
      automator.clickCenter(donateSportEntry)
      // 执行捐步操作
      let donateSport = widgetUtils.widgetGetOne('去捐步数')
      if (donateSport) {
        LogFloaty.pushLog('找到了去捐步数')
        automator.clickCenter(donateSport)
        sleep(3000)
        let donateBtn = widgetUtils.widgetGetOne('立即捐步.*')
        if (donateBtn) {
          LogFloaty.pushLog('找到了立即捐步')
          automator.clickCenter(donateBtn)
          sleep(3000)
        }
        // 执行返回，确保回到家庭主页或抽屉
        if (!tryBackToFamily(false)) {
          LogFloaty.pushWarningLog('捐步后未能通过返回键回到家庭页面')
          return false
        }
        return true
      }
      return false
    } else {
      LogFloaty.pushErrorLog('未找到 去捐步 可能已经捐过了')
      return true
    }
  }

  /**
   * 动态任务：一起领外卖红包福利（存在则纳入完成校验）
   */
  this.browseTakeoutRedPacket = function () {
    let takeoutTask = findTaskItem('.*外卖红包.*', 1500)
    if (!takeoutTask) {
      LogFloaty.pushLog('未找到外卖红包任务，跳过')
      return false
    }
    if (takeoutTask.completed) {
      LogFloaty.pushLog('外卖红包任务已完成，跳过')
      return false
    }
    let actionBtn = takeoutTask.actionBtn
    let actionText = takeoutTask.actionText
    if (!actionBtn || isCompletedActionText(actionText) || !/^(去完成|去逛逛|去逛一逛|去领取)$/.test(actionText)) {
      LogFloaty.pushLog('未找到外卖红包可执行按钮，跳过' + (actionText ? ' [' + actionText + ']' : ''))
      return false
    }
    let visibleBtn = ensureVisible(() => {
      let latest = findTaskItem('.*外卖红包.*', 1000)
      return latest ? latest.actionBtn : null
    }, { top: config.device_height * 0.35, bottom: config.device_height - config.scaleRate * 150 })
    if (visibleBtn) {
      actionBtn = visibleBtn
    }
    LogFloaty.pushLog('找到了外卖红包任务，进入浏览')
    automator.clickCenter(actionBtn)
    sleep(6500)
    if (!tryBackToFamily(false)) {
      LogFloaty.pushWarningLog('浏览外卖红包后未能通过返回键回到家庭页面')
      return false
    }
    return true
  }

  function clickByOcr (targetContent, region) {
    LogFloaty.hide()
    FloatyInstance.setFloatyInfo(null, '')
    // 等待隐藏
    sleep(100)
    try {
      let screen = commonFunctions.captureScreen()
      if (screen) {
        let result = localOcrUtil.recognizeWithBounds(screen, region, targetContent)
        if (result && result.length > 0) {
          let collectBounds = result[0].bounds
          FloatyInstance.setFloatyInfo({ x: collectBounds.left, y: collectBounds.top }, targetContent)
          automator.click(collectBounds.centerX(), collectBounds.centerY())
          sleep(1000)
          return true
        } else {
          LogFloaty.pushErrorLog('未能找到[' + targetContent + ']')
        }
      } else {
        LogFloaty.pushErrorLog('截图失败')
      }
      return false
    } finally {
      LogFloaty.show()
    }
  }

  function enterFamily () {
    LogFloaty.pushLog('查找家庭入口')
    let findTarget = manorRunner.yoloCheck('家庭入口', { labelRegex: 'family' })
    if (findTarget) {
      automator.click(findTarget.x, findTarget.y)
      return waitForFamily()
    }
    if (clickByOcr('家庭', [config.device_width * 0.3, config.device_height * 0.8, config.device_width * 0.5, config.device_height * 0.2])) {
      return waitForFamily()
    } else {
      LogFloaty.pushErrorLog('查找家庭入口失败，请确认正确开启OCR')
    }
    return false
  }

  function waitForFamily () {
    let ocrRegion = getFamilyBottomOcrRegion()
    // 等待页面加载完毕
    let limit = 3
    LogFloaty.pushLog('等待校验是否进入了家庭界面')
    sleep(1800)
    if (manorRunner.checkByOcr(ocrRegion, '家庭管理|立即签到|.*亲密度')) {
      LogFloaty.pushLog('找到了 家庭管理|立即签到|.*亲密度')
      return true
    }
    sleep(1000)
    if (manorRunner.checkByOcr(ocrRegion, '家庭管理|立即签到|.*亲密度')) {
      LogFloaty.pushLog('找到了 家庭管理|立即签到|.*亲密度')
      return true
    }
    manorRunner.closeDialogIfExist()
    do {
      sleep(1000 * (4 - limit) * 1.5)
      if (manorRunner.checkByOcr(ocrRegion, '家庭管理|立即签到|.*亲密度')) {
        LogFloaty.pushLog('找到了 家庭管理|立即签到|.*亲密度')
        return true
      }
      LogFloaty.pushLog('检查是否存在弹窗')
      let closeBtn = selector().clickable().filter(node => {
        let bd = node.bounds()
        let rate = bd.width() / bd.height()
        let centerX = bd.centerX()
        let centerY = bd.centerY()
        if (centerY < config.device_height / 2) {
          return false
        }
        return rate > 0.95 && rate < 1.05 && centerX > config.device_width * 0.49 && centerX < config.device_width * 0.51
      }).findOne(1000)
      if (closeBtn) {
        LogFloaty.pushLog('找到了关闭弹窗按钮')
        yoloTrainHelper.saveImage(commonFunctions.captureScreen(), '关闭弹窗', 'close_icon')
        closeBtn.click()
      }
    } while (--limit > 0)
    LogFloaty.pushErrorLog('无法校验当前是否成功进入家庭页面')
    return false
  }


  function findByWidgetAndRecheckByOcr (findText) {
    let target = widgetUtils.widgetGetOne(findText)
    let recheckTimes = 3
    while (target && recheckTimes-- > 0 && !manorRunner.checkByOcr(widgetUtils.boundsToRegion(target.bounds()), findText)) {
      target = widgetUtils.widgetGetOne(findText)
      sleep(500)
    }
    if (target && !widgetUtils.boundsInScreen(target.bounds())) {
      target = null
    }
    return target
  }
}


module.exports = new FamilySinger()
