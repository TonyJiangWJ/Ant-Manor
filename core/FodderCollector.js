
let { config, storage_name } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let fodderDefaultCommon = singletonRequire('CommonFunction')
let widgetUtils = singletonRequire('WidgetUtils')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let automator = singletonRequire('Automator')
let logUtils = singletonRequire('LogUtils')
let localOcr = require('../lib/LocalOcrUtil.js')
let LogFloaty = singletonRequire('LogFloaty')
let YoloDetection = singletonRequire('YoloDetectionUtil')
let NotificationHelper = singletonRequire('Notification')
let AiUtil = require('../lib/AIRequestUtil.js')
let yoloTrainHelper = singletonRequire('YoloTrainHelper')

function Collector (chickenCommon) {
  let commonFunctions = chickenCommon || fodderDefaultCommon
  let _this = this
  let collectBtnContetRegex = /.*领取\d+克饲料.*/
  let DEFAULT_FODDER_TASK_LIST = '看看你的钱|休闲小游戏|账单|信用卡|家庭|数字公仔|全员装修|支付有礼|芝麻|商家积分|生活号看看|信用卡账单|花呗|淘金币|百度地图|淘宝视频|淘宝特价版|闲鱼|菜鸟|支付宝运动|助农专场|淘宝芭芭农场|淘宝签到|专场|饿了么农场|快手|逛一逛得90克饲料|点击试玩|救灾|地震|外卖红包|IP抽抽乐'
  let DEFAULT_FODDER_TASK_ID_LIST = 'FAMILY_VIEW_TASK|baiduditu|CAINIAOGUOGUO|SQM2023jifen|TAOBAO_tab2gzy|xyhd|TAOTEapp|KUAISHOU|ShanGoupinpai|IPchouchoule|202612GSDZ|llrw_'
  let ocrFallbackWarned = false
  this.useSimpleForMatchCollect = true
  this.useSimpleForCloseCollect = true

  this.storage = storages.create(storage_name)

  this.imageConfig = config.fodder_config

  function isInFodderPopup (timeout) {
    let waitMs = timeout || 1000
    let deadline = Date.now() + waitMs
    do {
      if (descMatches('.*关闭饲料任务弹窗.*').exists() ||
        idMatches('.*-ALLPURPOSE-btn$').exists() ||
        textMatches('.*饲料任务.*').exists() ||
        textMatches('第\\d+天').exists()) {
        return true
      }
      if (Date.now() < deadline) {
        sleep(200)
      }
    } while (Date.now() < deadline)
    return false
  }

  /**
   * 
   * @param {number} taskLimit 任务数量限制
   * @param {boolean} skipMainAccountTask 是否跳过主账号任务 比如鲸探需要实名认证 未实名的小号无法执行
   */
  this.exec = function (taskLimit, skipMainAccountTask) {
    this.currentVolume = device.getMusicVolume()
    // 标记需要重置音量
    this.reseted = false
    LogFloaty.pushLog('当前音量：' + this.currentVolume)
    // 注册脚本退出时重置音量
    commonFunctions.registerOnEngineRemoved(resetMusicVolume, 'reset_volume')
    try {
      if (this.openCollectFood()) {
        sleep(1000)
        if (skipMainAccountTask) {
          // 小号执行 先执行领取饲料
          if (this.collectAllIfExists(true)) {
            LogFloaty.pushLog('当前饲料已满 不再执行任务')
            this.closeFoodCollection()
            return
          }
        }
        this.doDailyTasks(taskLimit, skipMainAccountTask)
        LogFloaty.pushLog('每日任务执行完毕，开始收集可收取饲料')
        this.collectAllIfExists()
        sleep(1000)
      } else {
        LogFloaty.pushWarningLog('未能找到领饲料入口')
        logUtils.warnInfo(['未能找到领饲料入口'], true)
      }
    } finally {
      resetMusicVolume()
    }
    function resetMusicVolume () {
      if (_this.reseted) {
        return
      }
      LogFloaty.pushLog('恢复音量：' + _this.currentVolume + ' 取消静音')
      device.setMusicVolume(_this.currentVolume)
      _this.reseted = true
    }

  }

  this.openCollectFood = function (recheck) {
    let screen = commonFunctions.captureScreen()
    if (screen) {
      LogFloaty.pushLog('查找领饲料入口')
      let matchResult = this.findCollectEntry(screen)
      if (matchResult) {
        LogFloaty.pushLog('已找到领饲料入口')
        logUtils.debugInfo('找到了领饲料位置' + JSON.stringify(matchResult))
        automator.click(matchResult.centerX(), matchResult.centerY())
        sleep(1000)
        if (!isInFodderPopup(2000)) {
          LogFloaty.pushLog('未能找到领饲料界面信息, 可能并没有打开领饲料界面')
          if (!recheck) {
            return this.openCollectFood(true)
          }
        }
        // 没找到关闭按钮的话也至少点击了两次 当做打开了吧
        return true
      }
    } else {
      LogFloaty.pushErrorLog('截图失败，无法校验领饲料按钮')
      return false
    }
  }

  /**
   * 查找领饲料入口
   */
  this.findCollectEntry = function (screen) {
    let originScreen = images.copy(screen)
    if (YoloDetection.enabled) {
      LogFloaty.pushLog('尝试YOLO查找领饲料入口')
      let result = YoloDetection.forward(screen, { confidence: 0.7, labelRegex: 'collect_food' })
      if (result && result.length > 0) {
        let { x, y, width, height } = result[0]
        LogFloaty.pushLog('Yolo找到：领饲料入口')
        return {
          x: x, y: y,
          centerX: () => x,
          centerY: () => y
        }
      }
    }
    if (localOcr.enabled) {
      LogFloaty.pushLog('尝试OCR查找领饲料入口')
      let result = localOcr.recognizeWithBounds(screen, null, '领饲料')
      if (result && result.length > 0) {
        return result[0].bounds
      }
    }
    LogFloaty.pushLog('ocr不支持或未找到，尝试图片查找领饲料位置')
    let matchResult = OpenCvUtil.findByGrayBase64(screen, this.imageConfig.fodder_btn)
    if (!matchResult) {
      // 尝试
      matchResult = OpenCvUtil.findBySIFTBase64(screen, this.imageConfig.fodder_btn)
      this.useSimpleForMatchCollect = false
      if (matchResult) {
        logUtils.debugInfo(['找到目标：「{},{}」[{},{}]', matchResult.roundX(), matchResult.roundY(), matchResult.width(), matchResult.height()])
        let template_img_for_collect = images.toBase64(images.clip(originScreen, matchResult.roundX(), matchResult.roundY(), matchResult.width(), matchResult.height()))
        config.overwrite('fodder.fodder_btn', template_img_for_collect)
        logUtils.debugInfo('自动更新图片配置 fodder.fodder_btn')
        logUtils.debugForDev(['自动保存匹配图片：{}', template_img_for_collect])
      }
    }
    if (matchResult) {
      toastLog('找到了领饲料位置' + JSON.stringify(matchResult))
      return matchResult
    }
  }

  /**
   * 
   * @param {number} taskLimit 任务数量限制
   * @param {boolean} skipMainAccountTask 是否跳过主账号任务 比如鲸探需要实名认证 未实名的小号无法执行
   */
  this.doDailyTasks = function (taskLimit, skipMainAccountTask) {
    let taskCount = 0;
    [
      // 答题
      () => this.answerQuestion(),
      // 小视频
      () => this.watchVideo(),
      // 逛一逛
      () => this.browseAds(),
      // 抽抽乐
      () => this.luckyDraw(),
      // 农场逛一逛
      () => this.farmHanging(),
      // 鲸探 小号需要实名认证 跳过
      () => !skipMainAccountTask && this.feedFish(),
      // 扭蛋
      () => this.openGashapon(),
      // 做饭领食材，消耗60领90 不是很必要，可以通过做饭领食材完成
      // 通用任务 通过正则表达式判断标题 正则由用户输入，可能导致任务失败
      () => this.doCommonTaskByTitle(taskCount, taskLimit),
    ].forEach(taskExecutor => {
      if (taskLimit && taskLimit > 0) {
        if (taskCount > taskLimit) {
          return
        }
      }
      if (taskExecutor()) {
        taskCount++
        LogFloaty.pushLog('当前执行成功的任务数量：' + taskCount)
      }
    })

  }

  function checkAndEnter (targetWidget, targetText) {
    if (!targetWidget) {
      return null
    }
    targetText = targetText || '去完成'
    let widgetText = targetWidget.text() || ''
    if (widgetText.indexOf(targetText) > -1) {
      targetWidget.click()
      return true
    }
    return false
  }

  function normalizeOcrItems (rawItems) {
    let result = []
    if (!rawItems || !rawItems.length) {
      return result
    }
    for (let i = 0; i < rawItems.length; i++) {
      let item = rawItems[i]
      if (!item) {
        continue
      }
      let txt = String(item.label || item.text || '').replace(/\s+/g, '').trim()
      let bd = item.bounds
      if (!txt || !bd) {
        continue
      }
      let left = typeof bd.left === 'number' ? bd.left : 0
      let top = typeof bd.top === 'number' ? bd.top : 0
      let right = typeof bd.right === 'number' ? bd.right : left
      let bottom = typeof bd.bottom === 'number' ? bd.bottom : top
      let cx = typeof bd.centerX === 'function' ? bd.centerX() : Math.round((left + right) / 2)
      let cy = typeof bd.centerY === 'function' ? bd.centerY() : Math.round((top + bottom) / 2)
      result.push({
        text: txt,
        x: cx,
        y: cy,
        bounds: { left: left, top: top, right: right, bottom: bottom }
      })
    }
    return result
  }

  function parseJingtanSnapshot (items, width, height) {
    let shannian = null
    let feedRemain = null
    let feedBtn = null
    let pondBtn = null
    let continueBtn = null
    let cancelBtn = null
    let hasSubscribeHint = false
    let rewardContinueBtn = null
    let signBtn = null
    let hasAdDialog = false
    let hasMeritSuccess = false

    for (let i = 0; i < items.length; i++) {
      let item = items[i]
      let t = item.text
      if (/继续喂鱼/.test(t)) {
        continueBtn = item
      }
      if (/^取消$/.test(t) && item.y > height * 0.55) {
        cancelBtn = item
      }
      if (/连续签到提醒|发送以下消息|不再询问|申请/.test(t)) {
        hasSubscribeHint = true
      }
      if (/点击任意位置继续|恭喜获得奖励/.test(t)) {
        rewardContinueBtn = item
      }
      if (/领取奖励并订阅|领取奖励/.test(t) && item.y > height * 0.55 && item.y < height * 0.85) {
        signBtn = item
      }
      if (/购得即种|即[刻刘]拥有|太阳神树/.test(t)) {
        hasAdDialog = true
      }
      if (/功德已收录/.test(t)) {
        hasMeritSuccess = true
      }
      let snMatch = /善念(\d+)/.exec(t)
      if (snMatch && shannian === null) {
        shannian = parseInt(snMatch[1], 10)
      }
      let remainMatch = /[喂最]鱼(\d+)\s*\/\s*(\d+)/.exec(t)
      if (remainMatch) {
        feedRemain = parseInt(remainMatch[1], 10)
      }
      if (!feedBtn && /[喂最]鱼/.test(t) &&
          item.x >= width * 0.45 && item.x <= width * 0.72 &&
          item.y >= height * 0.78 && item.y <= height * 0.92) {
        feedBtn = item
      }
      if (!pondBtn && /放生池/.test(t) &&
          item.x >= width * 0.60 && item.y >= height * 0.78 && item.y <= height * 0.92) {
        pondBtn = item
      }
    }
    return {
      shannian: shannian,
      feedRemain: feedRemain,
      feedBtn: feedBtn,
      pondBtn: pondBtn,
      continueBtn: continueBtn,
      cancelBtn: cancelBtn,
      hasSubscribeHint: hasSubscribeHint,
      rewardContinueBtn: rewardContinueBtn,
      signBtn: signBtn,
      hasAdDialog: hasAdDialog,
      hasMeritSuccess: hasMeritSuccess
    }
  }

  function exitJingtanPage () {
    let backBtn = idMatches('.*frameLayout_backButton').visibleToUser(true).findOne(1000) ||
      desc('返回').visibleToUser(true).findOne(800)
    if (backBtn && clickButtonNode(backBtn)) {
      LogFloaty.pushLog('通过顶部返回按钮退出鲸探')
      sleep(1200)
      if (isInFodderPopup(1000)) {
        return true
      }
    }
    return _this.checkAndBack()
  }

  this.runJingtanUnityFeedFlow = function (readItemsFn, clickFn, sleepFn, screenSize) {
    let width = (screenSize && screenSize.width) || config.device_width || device.width || 1080
    let height = (screenSize && screenSize.height) || config.device_height || device.height || 2340
    let readItems = readItemsFn || function () { return normalizeOcrItems(recognizePopupOcrItems()) }
    let doClick = clickFn || function (x, y) { return automator.click(x, y) }
    let doSleep = sleepFn || sleep

    let signClicked = false
    let feedClicked = false
    let beforeShannian = null
    let beforeRemain = null
    let maxRounds = 12
    let deadline = Date.now() + 28000

    for (let round = 0; round < maxRounds && Date.now() < deadline; round++) {
      let items = readItems()
      if (!items || items.length === 0) {
        doSleep(1200)
        continue
      }
      let snap = parseJingtanSnapshot(items, width, height)

      // 1. 喂鱼二次确认弹窗 -> 点击「继续喂鱼」
      if (snap.continueBtn) {
        LogFloaty.pushLog('鲸探喂鱼：点击继续喂鱼')
        doClick(snap.continueBtn.x, snap.continueBtn.y)
        doSleep(1800)
        return true
      }

      // 2. 原生/小程序订阅申请弹窗 -> 点击「取消」拒绝订阅
      if (snap.cancelBtn && snap.hasSubscribeHint) {
        LogFloaty.pushLog('鲸探喂鱼：取消签到订阅提醒')
        doClick(snap.cancelBtn.x, snap.cancelBtn.y)
        doSleep(800)
        continue
      }

      // 3. 恭喜获得奖励弹窗 -> 点击任意位置继续
      if (snap.rewardContinueBtn) {
        LogFloaty.pushLog('鲸探喂鱼：关闭奖励弹窗')
        doClick(snap.rewardContinueBtn.x, snap.rewardContinueBtn.y)
        doSleep(800)
        continue
      }

      // 4. 连续签到领礼弹窗 -> 首次点领取奖励，若仍停留则点外侧关闭
      if (snap.signBtn) {
        if (!signClicked) {
          LogFloaty.pushLog('鲸探喂鱼：点击签到领取奖励')
          signClicked = true
          doClick(snap.signBtn.x, snap.signBtn.y)
          doSleep(1000)
        } else {
          LogFloaty.pushLog('鲸探喂鱼：关闭签到弹窗')
          doClick(Math.round(width * 0.90), Math.round(height * 0.25))
          doSleep(800)
        }
        continue
      }

      // 5. 推广广告弹窗 -> 点击底部关闭区
      if (snap.hasAdDialog) {
        LogFloaty.pushLog('鲸探喂鱼：关闭推广弹窗')
        doClick(Math.round(width * 0.50), Math.round(height * 0.775))
        doSleep(1000)
        continue
      }

      // 6. 已点过喂鱼且无二次确认框（如已勾选下次不再提醒）-> 依据功德提示/善念增长/剩余次数减少判成功
      if (feedClicked) {
        let shannianIncreased = beforeShannian !== null && snap.shannian !== null && snap.shannian > beforeShannian
        let remainDecreased = beforeRemain !== null && snap.feedRemain !== null && snap.feedRemain < beforeRemain
        if (snap.hasMeritSuccess || shannianIncreased || remainDecreased) {
          LogFloaty.pushLog('鲸探喂鱼：检测到喂鱼成功')
          return true
        }
      }

      // 7. 主场景定位「喂鱼」按钮（OCR 直接命中或以「放生池」左侧相对坐标兜底）
      let target = snap.feedBtn
      if (!target && snap.pondBtn) {
        target = {
          x: Math.max(Math.round(width * 0.50), snap.pondBtn.bounds.left - Math.round(width * 0.13)),
          y: snap.pondBtn.y
        }
      }
      if (target) {
        if (beforeShannian === null && snap.shannian !== null) {
          beforeShannian = snap.shannian
        }
        if (beforeRemain === null && snap.feedRemain !== null) {
          beforeRemain = snap.feedRemain
        }
        LogFloaty.pushLog('鲸探喂鱼：点击主场景喂鱼按钮(' + target.x + ',' + target.y + ')')
        feedClicked = true
        doClick(target.x, target.y)
        doSleep(1500)
        continue
      }

      doSleep(1200)
    }
    return false
  }

  this.feedFish = function () {
    LogFloaty.pushLog('检查鲸探喂鱼任务')
    return findAndOpenTaskPage('.*鲸探喂鱼.*', '去喂鱼', (({ enter }) => {
      if (enter) {
        sleep(1500)
        // 等待进入新版 Unity Canvas 或旧版喂鱼页面
        let waitDeadline = Date.now() + 8000
        let isUnityPage = false
        while (Date.now() < waitDeadline) {
          if (idMatches('.*unity-canvas').exists()) {
            isUnityPage = true
            break
          }
          if (textMatches('.*(喂鱼按钮|鱼食).*').exists() || descMatches('.*(喂鱼按钮|鱼食).*').exists()) {
            break
          }
          sleep(500)
        }
        if (!isUnityPage) {
          // 兼容旧版控件界面
          let feedBtn = widgetUtils.widgetGetOne('.*(喂鱼按钮).*', 1000)
          if (feedBtn) {
            automator.clickCenter(feedBtn)
            LogFloaty.pushLog('点击喂食')
            sleep(1000)
            let confirm = widgetUtils.widgetGetOne('喂鱼', 2000)
            if (confirm) {
              LogFloaty.pushLog('点击喂鱼')
              automator.clickCenter(confirm)
              sleep(1000)
            }
            exitJingtanPage()
            return true
          }
        }
        // 新版「鲸探祈福」Unity 3D WebView 走 OCR 状态机
        if (localOcr.enabled) {
          // 等待 Unity 首帧渲染稳定
          sleep(1500)
          let ok = this.runJingtanUnityFeedFlow()
          if (!ok) {
            LogFloaty.pushWarningLog('鲸探喂鱼未能确认完成，准备返回')
          }
          exitJingtanPage()
          return ok
        } else {
          LogFloaty.pushWarningLog('本地OCR未启用，无法适配新版鲸探Unity界面')
        }
        exitJingtanPage()
        return false
      } else {
        LogFloaty.pushWarningLog('未能进入鲸探')
      }
    }), null, null, {
      idRegex: /^JINGTAN_FEED_FISH.*-btn$/,
      ocrRegex: /鲸探喂鱼/
    })
  }

  this.openGashapon = function () {
    LogFloaty.pushLog('检查开扭蛋任务')
    return findAndOpenTaskPage('.*开扭蛋.*', null, (({ enter }) => {
      if (enter) {
        let executeSuccess = false
        sleep(1000)
        widgetUtils.widgetCheck('每日签到', 5000)
        let signBtn = widgetUtils.widgetGetOne('领取', 1000)
        if (signBtn) {
          automator.clickCenter(signBtn)
          LogFloaty.pushLog('点击签到')
          sleep(1000)
        } else {
          LogFloaty.pushErrorLog('未能找到签到按钮')
        }
        let executeBtn = widgetUtils.widgetGetOne('还有[1-9]+个', 1000)
        if (executeBtn) {
          automator.clickCenter(executeBtn)
          LogFloaty.pushLog('执行抽扭蛋')
          executeSuccess = true
          sleep(1000)
        } else {
          LogFloaty.pushErrorLog('未找到抽扭蛋按钮')
        }
        this.checkAndBack()
        return executeSuccess
      }
    }), () => {
      logUtils.debugInfo(['未找到开扭蛋任务入口，跳过'])
    })
  }

  this.doCommonTaskByTitle = function (executedCount, executeLimit) {
    let taskListStr = config.fodder_config.fodder_task_list || DEFAULT_FODDER_TASK_LIST
    let taskIdListStr = config.fodder_config.fodder_task_id_list || DEFAULT_FODDER_TASK_ID_LIST
    let titleRegex = new RegExp('.*(' + taskListStr + ').*去完成.*')
    let ocrRegex = new RegExp('(' + taskListStr + ')')
    let idRegex = taskIdListStr ? new RegExp('.*(' + taskIdListStr + ').*-btn$') : null
    let executed = false
    let skipTitles = []
    do {
      if (executeLimit && executeLimit > 0 && executedCount >= executeLimit) {
        return
      }
      executed = false
      let taskSuccess = findAndOpenTaskPage(titleRegex, null, result => {
        if (result.enter) {
          // 真正执行任务时才静音
          device.setMusicVolume(0)
          let taskLabel = result.matchKey || (result.title ? (result.title.text() || result.title.desc() || result.title.id()) : '未知任务')
          LogFloaty.pushLog('等待进入通用任务界面(' + (result.matchSource || 'text') + '):' + taskLabel)
          if (taskLabel && skipTitles.indexOf(taskLabel) < 0) {
            skipTitles.push(taskLabel)
          }
          let limit = 20
          LogFloaty.pushLog('等待界面加载' + limit + 's')
          while (limit-- > 0) {
            LogFloaty.replaceLastLog('等待界面加载' + limit + 's')
            sleep(1000)
          }
          if (this.checkAndBack()) {
            executed = true
            return true
          } else {
            LogFloaty.pushErrorLog('执行任务后无法成功打开领饲料界面，退出执行')
          }
        } else {
          LogFloaty.pushLog('未能找到更多的通用任务')
        }
        return false
      }, e => {
        LogFloaty.pushWarningLog('未能找到通用任务入口: ' + e)
      }, skipTitles, {
        idRegex: idRegex,
        ocrRegex: ocrRegex,
        ocrMaxScrolls: 3
      })
      if (taskSuccess) {
        executedCount++
      }
    } while (executed)
  }

  this.checkAndBack = function () {

    LogFloaty.pushLog('返回领饲料界面')
    automator.back()
    sleep(1000)
    let retry = 3
    while (!isInFodderPopup(1000) && retry-- > 0) {
      LogFloaty.pushWarningLog('未能找到关键控件，尝试返回')
      automator.back()
      sleep(1000)
    }
    if (!isInFodderPopup(3000)) {
      LogFloaty.pushErrorLog('返回领饲料界面失败，先返回桌面再尝试重新打开')
      if (typeof home === 'function') {
        home()
        sleep(1000)
      }
      let manorRunner = require('../core/AntManorRunner.js')
      if (manorRunner && typeof manorRunner.launchApp === 'function') {
        manorRunner.launchApp()
      }
      if (this.openCollectFood()) {
        return true
      }
    } else {
      return true
    }
    return false
  }

  this.answerQuestion = function () {
    let executed = false
    LogFloaty.pushLog('查找答题')
    return findAndOpenTaskPage('.*去答题.*', '去答题', ({ enter }) => {
      if (enter) {
        sleep(1000)
        widgetUtils.widgetWaiting('题目来源.*')
        sleep(1000)
        let result = AiUtil.getQuestionInfo()
        if (result) {
          LogFloaty.pushLog('答案解释：' + result.describe)
          LogFloaty.pushLog('答案坐标：' + JSON.stringify(result.target))
          automator.click(result.target.x, result.target.y)
          executed = true
        } else {
          NotificationHelper.createNotification('蚂蚁庄园答题失败', '今日脚本自动答题失败，请手动处理')
        }
        sleep(1000)
        // TODO 随机答题
        this.checkAndBack()
        return executed
      } else {
        LogFloaty.pushLog('今日答题已完成')
      }
      return false
    }, () => {
      LogFloaty.pushWarningLog('未找到答题入口')
    }, null, {
      idRegex: /^ANSWER-.*-btn$/,
      ocrRegex: /庄园小课堂/
    })
  }

  this.watchVideo = function () {
    LogFloaty.pushLog('查找看视频')
    return findAndOpenTaskPage('.*庄园小视频.*', null, ({ enter }) => {
      if (enter) {
        // 真正执行任务时才静音
        device.setMusicVolume(0)
        sleep(1000)
        LogFloaty.pushLog('看视频 等待倒计时结束')
        let limit = 20
        while (limit-- > 0) {
          sleep(1000)
          LogFloaty.replaceLastLog('看视频 等待倒计时结束 剩余：' + limit + 's')
        }
        this.checkAndBack()
        return true
      } else {
        LogFloaty.pushLog('今日视频已观看')
      }
      return false
    }, () => {
      LogFloaty.pushErrorLog('未找到看视频入口')
    }, null, {
      idRegex: /^VIDEO_TASK-.*-btn$/,
      ocrRegex: /庄园小视频/
    })
  }


  this.browseAds = function () {
    LogFloaty.pushLog('准备逛杂货铺')
    return findAndOpenTaskPage('.*去杂货铺逛一逛.*', null, ({ enter }) => {
      if (enter) {
        sleep(1000)
        function checkAndCloseDialog(timeout) {
          LogFloaty.pushLog('检查是否有关闭弹窗按钮')
          let centerCloseBtn = selector().clickable().filter(node => {
            let bd = node.bounds()
            return bd.width() / bd.height() == 1 && bd.centerX() == config.device_width / 2 && bd.centerY() > config.device_height / 2
          }).findOne(timeout || 2000)
          if (centerCloseBtn) {
            LogFloaty.pushLog('找到关闭弹窗按钮')
            centerCloseBtn.click()
          }
        }
        checkAndCloseDialog()

        LogFloaty.pushLog('去杂货铺逛一逛 等待倒计时结束')
        let goodsDetailImg = widgetUtils.widgetGetOne('img', 1000)
        if (goodsDetailImg) {
          LogFloaty.pushLog('找到商品详情，点击进入')
          automator.clickCenter(goodsDetailImg)
          sleep(1000)

          let limit = 15
          while (limit-- > 0) {
            // checkAndCloseDialog(1000)
            sleep(1000)
            LogFloaty.replaceLastLog('去杂货铺逛一逛 等待倒计时结束 剩余：' + limit + 's')
          }
          automator.back()
        } else {
          LogFloaty.pushWarningLog('未能找到商品详情，使用滑动方式，可能被弹窗打断注意手动干预')
          let limit = 15
          while (limit-- > 0) {
            LogFloaty.replaceLastLog('去杂货铺逛一逛 等待倒计时结束 剩余：' + limit + 's')
            if (limit % 2 == 0) {
              automator.randomScrollUp()
            } else {
              automator.randomScrollDown()
            }
            checkAndCloseDialog(1000)
          }
        }
        if (!widgetUtils.widgetGetOne('已完成 可领饲料', 1000)) {
          LogFloaty.pushLog('去杂货铺逛一逛结束，但未找到完成控件，重新向上滑动')
          let limit = 11
          while (limit-- > 0) {
            LogFloaty.replaceLastLog('去杂货铺逛一逛 等待倒计时结束 剩余：' + limit + 's')
            if (limit % 2 == 0) {
              automator.randomScrollUp()
            } else {
              automator.randomScrollDown()
            }
            checkAndCloseDialog(1000)
            if (widgetUtils.widgetGetOne('已完成 可领饲料', 1000)) {
              break
            }
          }
        }
        this.checkAndBack()
        return true
      } else {
        LogFloaty.pushLog('今日广告逛完')
      }
    }, () => {
      LogFloaty.pushErrorLog('未找到杂货铺入口')
    }, null, {
      idRegex: /^SHANGYEHUA_.*-btn$/,
      ocrRegex: /去杂货铺逛一逛/
    })
  }

  this.luckyDraw = function () {
    LogFloaty.pushLog('准备抽奖')
    return findAndOpenTaskPage('.*抽抽乐.*', null, ({ enter }) => {
      if (enter) {
        sleep(1000)
        LogFloaty.pushLog('抽抽乐 查找领取')
        let collect = widgetUtils.widgetGetOne('领取')
        if (collect) {
          automator.clickCenter(collect)
          sleep(1000)
          let clickBtn = widgetUtils.widgetGetOne('还剩\\d次机会')
          if (clickBtn) {
            automator.clickCenter(clickBtn)
            LogFloaty.pushLog('抽抽乐 等待抽奖结束')
            sleep(3000)
          }
        }
        this.checkAndBack()
        return true
      } else {
        LogFloaty.pushLog('今日抽奖已完成')
      }
    }, () => {
      LogFloaty.pushErrorLog('未找到抽抽乐入口')
    }, null, {
      idRegex: /^chouchoule_.*-btn$/,
      ocrRegex: /抽抽乐/,
      excludeTextRegex: /IP抽抽乐|金豆限定/i
    })
  }


  this.farmHanging = function () {
    LogFloaty.pushLog('准备芭芭农场逛一逛')
    return findAndOpenTaskPage('.*去芭芭农场逛一逛.*', null, ({ enter }) => {
      if (enter) {
        sleep(1000)
        LogFloaty.pushLog('等待进入芭芭农场')
        widgetUtils.widgetWaiting('任务列表')
        sleep(1000)
        this.checkAndBack()
        return true
      } else {
        LogFloaty.pushLog('今日芭芭农场逛一逛已完成')
      }
    }, () => {
      LogFloaty.pushErrorLog('未找到芭芭农场逛一逛入口')
    }, null, {
      idRegex: /^BBNC_gyg.*-btn$/,
      ocrRegex: /去芭芭农场逛一逛/
    })
  }

  function warnOcrFallback (targetDesc) {
    let msg = '领饲料控件文本与ID均未命中，已降级OCR兜底'
    logUtils.warnInfo(['[FodderCollector] {} target: {}', msg, targetDesc], true)
    LogFloaty.pushWarningLog(msg)
    if (!ocrFallbackWarned) {
      ocrFallbackWarned = true
      try {
        toast(msg)
      } catch (e) {
        logUtils.warnInfo(['toast告警失败: {}', e])
      }
    }
  }

  function clickButtonNode (btnNode) {
    if (!btnNode) {
      return false
    }
    if (btnNode.click()) {
      return true
    }
    let b = btnNode.bounds()
    if (btnNode.visibleToUser() && b.height() >= 10 && b.width() >= 10) {
      automator.clickCenter(btnNode)
      return true
    }
    return false
  }

  function findTaskByButtonId (idRegex, btnText, skipTitles) {
    if (!idRegex) {
      return { foundAny: false, enter: false, node: null, matchKey: '' }
    }
    let nodes = idMatches(idRegex).find()
    if (!nodes || nodes.length === 0) {
      return { foundAny: false, enter: false, node: null, matchKey: '' }
    }
    let unskippedCount = 0
    for (let i = 0; i < nodes.length; i++) {
      let node = nodes[i]
      let nodeId = node.id() || ''
      if (skipTitles && skipTitles.length > 0 && nodeId && skipTitles.indexOf(nodeId) > -1) {
        continue
      }
      unskippedCount++
      let widgetText = node.text() || node.desc() || ''
      if (widgetText.indexOf(btnText) > -1) {
        if (clickButtonNode(node)) {
          return { foundAny: true, enter: true, node: node, matchKey: nodeId }
        }
      }
    }
    return { foundAny: nodes.length > 0, unskippedCount: unskippedCount, enter: false, node: null, matchKey: '' }
  }

  function recognizePopupOcrItems () {
    let screen = null
    try {
      if (typeof LogFloaty.hide === 'function') {
        LogFloaty.hide()
        sleep(180)
      }
      screen = commonFunctions.captureScreen()
      if (!screen) {
        return []
      }
      return localOcr.recognizeWithBounds(screen, null) || []
    } catch (e) {
      logUtils.warnInfo(['[FodderCollector] OCR兜底识别异常: {}', e])
      return []
    } finally {
      if (screen && typeof screen.recycle === 'function') {
        screen.recycle()
      }
      if (typeof LogFloaty.show === 'function') {
        LogFloaty.show()
      }
    }
  }

  function findTaskByOcrFallback (ocrRegex, btnText, skipTitles, options) {
    if (!localOcr.enabled || !ocrRegex || !isInFodderPopup(500)) {
      return { foundAny: false, enter: false, matchKey: '' }
    }
    warnOcrFallback(String(ocrRegex))
    let maxScrolls = (options && options.ocrMaxScrolls) ? options.ocrMaxScrolls : 0
    let excludeTextRegex = options && options.excludeTextRegex
    let width = config.device_width || device.width || 1080
    let height = config.device_height || device.height || 2340
    let listTop = Math.floor(height * 0.34)
    let listBottom = Math.floor(height * 0.97)
    let titleMaxX = Math.floor(width * 0.78)
    let yTolerance = Math.floor(height * 0.06)

    for (let page = 0; page <= maxScrolls; page++) {
      let items = recognizePopupOcrItems()
      if (items && items.length > 0) {
        let visibleBtns = text(btnText).visibleToUser(true).find() || []
        for (let i = 0; i < items.length; i++) {
          let item = items[i]
          let txt = (item.label || item.text || '').trim()
          let bd = item.bounds
          if (!txt || !bd) {
            continue
          }
          let cy = bd.centerY ? bd.centerY() : Math.floor((bd.top + bd.bottom) / 2)
          let cx = bd.centerX ? bd.centerX() : Math.floor((bd.left + bd.right) / 2)
          if (cy < listTop || cy > listBottom || cx > titleMaxX) {
            continue
          }
          if (!ocrRegex.test(txt)) {
            continue
          }
          if (excludeTextRegex && excludeTextRegex.test(txt)) {
            continue
          }
          if (skipTitles && skipTitles.length > 0 && skipTitles.indexOf(txt) > -1) {
            continue
          }
          // 优先匹配同一行右侧的可见按钮控件
          let matchedBtn = null
          let bestDist = yTolerance + 1
          for (let j = 0; j < visibleBtns.length; j++) {
            let b = visibleBtns[j].bounds()
            let bcy = b.centerY()
            let dist = Math.abs(bcy - cy)
            if (dist <= yTolerance && dist < bestDist && b.left > titleMaxX * 0.85) {
              bestDist = dist
              matchedBtn = visibleBtns[j]
            }
          }
          if (matchedBtn && clickButtonNode(matchedBtn)) {
            return { foundAny: true, enter: true, matchKey: txt }
          }
          // 控件按钮未找到时尝试匹配右侧 OCR 按钮文本
          for (let k = 0; k < items.length; k++) {
            let btnItem = items[k]
            let btnLabel = (btnItem.label || btnItem.text || '').trim()
            let btnBd = btnItem.bounds
            if (!btnBd || btnLabel.indexOf(btnText) < 0) {
              continue
            }
            let bcy = btnBd.centerY ? btnBd.centerY() : Math.floor((btnBd.top + btnBd.bottom) / 2)
            let bcx = btnBd.centerX ? btnBd.centerX() : Math.floor((btnBd.left + btnBd.right) / 2)
            if (bcx > titleMaxX && Math.abs(bcy - cy) <= yTolerance) {
              automator.click(bcx, bcy)
              return { foundAny: true, enter: true, matchKey: txt }
            }
          }
        }
      }
      if (page < maxScrolls) {
        automator.swipe(Math.floor(width / 2), Math.floor(height * 0.82), Math.floor(width / 2), Math.floor(height * 0.45), 500)
        sleep(800)
      }
    }
    return { foundAny: false, enter: false, matchKey: '' }
  }

  function findAndOpenTaskPage (titleRegex, btnText, callback, errorCallback, skipTitles, options) {
    btnText = btnText || '去完成'
    options = options || {}
    let excludeTextRegex = options.excludeTextRegex
    // Layer 1: 控件文本/描述匹配
    let title = widgetUtils.widgetGetOne(titleRegex, 1500, null, true, matcher => {
      return matcher.filter(node => {
        if (!node) {
          return false
        }
        let content = node.desc() || node.text() || ''
        if (excludeTextRegex && excludeTextRegex.test(content)) {
          return false
        }
        if (skipTitles && skipTitles.length > 0 && skipTitles.indexOf(content) > -1) {
          return false
        }
        return true
      })
    })
    let checkResult = checkAndEnter(title, btnText)
    if (checkResult) {
      sleep(1000)
      let matchKey = title.desc() || title.text() || ''
      return callback({ enter: true, title: title, matchKey: matchKey, matchSource: 'text' })
    }
    if (checkResult === false) {
      callback({ enter: false, matchSource: 'text' })
      return false
    }

    // Layer 2: 按钮 viewIdResName (ID) 匹配
    if (options.idRegex) {
      let idResult = findTaskByButtonId(options.idRegex, btnText, skipTitles)
      if (idResult.enter) {
        sleep(1000)
        return callback({ enter: true, title: idResult.node, matchKey: idResult.matchKey, matchSource: 'id' })
      }
      if (idResult.foundAny) {
        callback({ enter: false, matchSource: 'id' })
        return false
      }
    }

    // Layer 3: 本地 OCR 兜底（仅前两层均未命中任何节点时触发）
    if (options.ocrRegex) {
      let ocrResult = findTaskByOcrFallback(options.ocrRegex, btnText, skipTitles, options)
      if (ocrResult.enter) {
        sleep(1000)
        return callback({ enter: true, title: null, matchKey: ocrResult.matchKey, matchSource: 'ocr' })
      }
    }

    if (typeof errorCallback == 'function') {
      errorCallback('未能找到：' + titleRegex)
    } else {
      LogFloaty.pushErrorLog('未能找到：' + titleRegex)
    }
    return false
  }

  /**
   * 
   * @deprecated 当前直接通过clickable控件点击即可
   * 点击当前可见的领取控件，直到领取完成
   * @param {number} tryTime - 尝试次数
   * @returns {boolean} 是否成功领取
   */
  function collectCurrentVisible (tryTime) {
    tryTime = tryTime || 0
    if (tryTime > 10) {
      logUtils.warnInfo(['循环领取超过10次 可能页面卡死 直接退出'])
      _this.collected = false
      return false
    }
    auto.clearCache && auto.clearCache()
    let visiableCollect = widgetUtils.widgetGetAll(collectBtnContetRegex) || []
    let originList = visiableCollect
    if (visiableCollect.length > 0) {
      visiableCollect = visiableCollect.filter(v => v.visibleToUser() && checkIsValid(v))
    }
    if (visiableCollect.length > 0) {
      _this.collected = true
      logUtils.debugInfo(['点击领取'])
      // TODO 确保按钮可见
      automator.clickCenter(visiableCollect[0])
      sleep(500)
      let full = widgetUtils.widgetGetOne(config.fodder_config.feed_package_full || '饲料袋.*满.*|知道了', 1000)
      if (full) {
        LogFloaty.pushWarningLog('饲料袋已满')
        logUtils.warnInfo(['饲料袋已满'], true)
        _this.food_is_full = true
        let confirmBtn = widgetUtils.widgetGetOne('知道了', 1000)
        if (confirmBtn) {
          automator.clickCenter(confirmBtn)
          sleep(1000)
          return false
        }
        let closeIcon = className('android.widget.Image').depth(18).findOne(1000)
        if (closeIcon) {
          yoloTrainHelper.saveImage(commonFunctions.captureScreen(), '关闭按钮', 'close_icon')
          automator.clickCenter(closeIcon)
          sleep(1000)
        }
        return false
      }
      return collectCurrentVisible(tryTime + 1)
    } else {
      _this.collected = false
      logUtils.debugInfo(['可领取控件均无效或不可见：{}', JSON.stringify((() => {
        return originList.map(target => {
          let bounds = target.bounds()
          let visibleToUser = target.visibleToUser()
          return { visibleToUser, x: bounds.left, y: bounds.top, width: bounds.width(), height: bounds.height() }
        })
      })())])
    }
    let allCollect = widgetUtils.widgetGetAll(collectBtnContetRegex)
    return allCollect && allCollect.length > 0
  }

  this.collectAllIfExists = function (doNotClose) {
    LogFloaty.pushLog('查找 领取 按钮')
    let isFull = false
    let allCollect = widgetUtils.widgetGetAll(collectBtnContetRegex)
    if (allCollect && allCollect.length > 0) {
      for (let i = 0; i < allCollect.length; i++) {
        allCollect[i].click()
        sleep(1000)
        if (this.checkIsFull()) {
          isFull = true
          break
        }
      }
    }
    if (!doNotClose) {
      this.closeFoodCollection()
    }
    return isFull
  }

  function getFeedFullRegex () {
    return config.fodder_config.feed_package_full || '饲料袋.*满.*|知道了'
  }

  function hasFeedFullDialog (timeout) {
    let regex = getFeedFullRegex()
    if (textMatches(regex).exists() || descMatches(regex).exists()) {
      return true
    }
    if (timeout && timeout > 0) {
      let deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        sleep(200)
        if (textMatches(regex).exists() || descMatches(regex).exists()) {
          return true
        }
      }
    }
    return false
  }

  function findFeedFullDialogCloseButton () {
    let minTop = Math.floor((config.device_height || device.height || 2340) * 0.25)
    let nodes = className('android.widget.Button').desc('关闭').visibleToUser(true).find() || []
    for (let i = 0; i < nodes.length; i++) {
      let node = nodes[i]
      if (!node) {
        continue
      }
      let b = node.bounds()
      if (b && b.top > minTop && b.width() >= 10 && b.height() >= 10) {
        return node
      }
    }
    return null
  }

  function dismissFeedFullDialog () {
    // 1. 优先尝试旧版「知道了」按钮（不会退出庄园）
    let confirmBtn = widgetUtils.widgetGetOne('知道了', 300)
    if (confirmBtn) {
      automator.clickCenter(confirmBtn)
      sleep(800)
      if (!hasFeedFullDialog(400)) {
        return true
      }
    }
    // 2. 新版 AlertDialog 优先点弹窗右上角关闭按钮（top > 25% 屏幕高，避免误点顶部小程序退出）
    let dialogCloseBtn = findFeedFullDialogCloseButton()
    if (dialogCloseBtn) {
      LogFloaty.pushLog('通过弹窗关闭按钮关闭饲料袋已满弹窗')
      clickButtonNode(dialogCloseBtn)
      sleep(800)
      if (!hasFeedFullDialog(400)) {
        return true
      }
    }
    // 3. 兜底使用返回键（注意：在小程序内系统返回可能直接退出整个庄园，由后续首页确认与 schema 重开兜底）
    LogFloaty.pushLog('尝试通过返回键关闭饲料袋已满弹窗')
    automator.back()
    sleep(800)
    if (!hasFeedFullDialog(400)) {
      return true
    }
    let closeIcon = className('android.widget.Image').depth(18).findOne(500)
    if (closeIcon) {
      yoloTrainHelper.saveImage(commonFunctions.captureScreen(), '关闭按钮', 'close_icon')
      automator.clickCenter(closeIcon)
      sleep(800)
      if (!hasFeedFullDialog(400)) {
        return true
      }
    }
    logUtils.warnInfo(['饲料袋已满弹窗关闭失败，交由后续返回/重开流程恢复'])
    return false
  }

  this.hasPopupOverlay = function (timeout) {
    return hasFeedFullDialog(timeout || 0) || isInFodderPopup(timeout || 300)
  }

  this.checkIsFull = function () {
    if (hasFeedFullDialog(1000)) {
      LogFloaty.pushWarningLog('饲料袋已满')
      logUtils.warnInfo(['饲料袋已满'], true)
      _this.food_is_full = true
      dismissFeedFullDialog()
      return true
    }
    return false
  }

  this.closeFoodCollection = function () {
    LogFloaty.pushWarningLog('无可领取饲料')
    logUtils.warnInfo(['无可领取饲料'], true)
    if (hasFeedFullDialog(300)) {
      dismissFeedFullDialog()
    }
    if (!hasFeedFullDialog(200) && !isInFodderPopup(400)) {
      return true
    }
    // 优先尝试通过领饲料抽屉关闭控件关闭（停留在庄园首页，不触发小程序整体退出）
    let popupCloseBtn = descMatches('.*关闭饲料任务弹窗.*').visibleToUser(true).findOne(500)
    if (popupCloseBtn && clickButtonNode(popupCloseBtn)) {
      LogFloaty.pushLog('通过控件关闭领饲料弹窗')
      sleep(800)
      if (!hasFeedFullDialog(200) && !isInFodderPopup(400)) {
        return true
      }
    }
    // 其次尝试返回键关闭
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!hasFeedFullDialog(200) && !isInFodderPopup(400)) {
        return true
      }
      LogFloaty.pushLog('尝试通过返回键关闭领饲料弹窗[' + (attempt + 1) + '/2]')
      automator.back()
      sleep(800)
    }
    if (!hasFeedFullDialog(200) && !isInFodderPopup(400)) {
      return true
    }
    // 再次降级使用 YOLO / OpenCV 关闭按钮
    if (YoloDetection.enabled) {
      let result = YoloDetection.forward(commonFunctions.captureScreen(), { confidence: 0.7, labelRegex: 'close_btn' })
      if (result && result.length > 0) {
        LogFloaty.pushLog('通过yolo找到了关闭按钮')
        automator.click(result[0].x, result[0].y)
        sleep(800)
      } else {
        LogFloaty.pushWarningLog('无法通过yolo查找到关闭按钮')
        logUtils.warnInfo(['无法通过yolo查找到关闭按钮'])
        automator.back()
        sleep(800)
      }
    } else {
      let screen = commonFunctions.captureScreen()
      if (screen) {
        screen = images.copy(images.grayscale(screen), true)
        let originScreen = images.copy(images.cvtColor(screen, "GRAY2BGRA"))
        let matchResult = OpenCvUtil.findByGrayBase64(screen, config.fodder_config.close_interval, true)
        if (!matchResult) {
          matchResult = OpenCvUtil.findBySIFTBase64(screen, config.fodder_config.close_interval)
          this.useSimpleForCloseCollect = false
        }
        if (matchResult) {
          automator.click(matchResult.centerX(), matchResult.centerY())
          sleep(800)
          if (!this.useSimpleForCloseCollect) {
            let template_img_for_close_collect = images.toBase64(images.clip(originScreen, matchResult.left, matchResult.top, matchResult.width(), matchResult.height()))
            config.overwrite('fodder.close_interval', template_img_for_close_collect)
            logUtils.debugInfo('自动更新图片配置 fodder.close_interval')
            logUtils.debugForDev(['自动保存匹配图片：{}', template_img_for_close_collect])
          }
        } else {
          logUtils.warnInfo(['无法通过图片查找到关闭按钮'])
          automator.back()
          sleep(800)
        }
        screen.recycle()
      }
    }
    return !hasFeedFullDialog(200) && !isInFodderPopup(400)
  }
}

module.exports = new Collector()
module.exports.createForChicken = function (common) {
  return new Collector(common)
}

/**
 * 判断高度是否符合条件
 *
 * @param {UIObject} target 
 * @returns 
 */
function checkIsValid (target) {
  let bounds = target.bounds()
  if (bounds.height() < 10) {
    logUtils.debugInfo(['控件高度小于10，无效控件'])
    return false
  }
  return true
}

/**
 * @deprecated OCR不准放弃 
 * @param {*} regex 
 * @param {*} target 
 * @param {*} screen 
 * @returns 
 */
function checkOcrText (regex, target, screen, chickenCommon) {
  let bounds = target.bounds()
  if (bounds.height() < 10) {
    logUtils.debugInfo(['控件高度小于10，无效控件'])
    return false
  }
  if (!localOcr.enabled) {
    return true
  }
  if (!screen && !chickenCommon) throw new Error('OCR校验必须提供截图或专用公共函数')
  screen = screen || chickenCommon.checkCaptureScreenPermission()
  if (screen) {
    let region = [bounds.left, bounds.top, bounds.width(), bounds.height()]
    logUtils.debugInfo(['截取图片信息: data:image/png;base64,{}', images.toBase64(images.clip(screen, region[0], region[1], region[2], region[3]))])
    // 进行灰度处理 降低干扰
    screen = images.grayscale(screen)
    logUtils.debugInfo(['校验图片区域文字信息：{}', JSON.stringify(region)])
    let text = localOcr.recognize(screen, region)
    if (text) {
      text = text.replace(/\n/g, '')
      return new RegExp(regex).test(regex)
    }
  }
  return false
}