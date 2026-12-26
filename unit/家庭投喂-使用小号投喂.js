let { config, storage_name: familyFeedStorageName } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let FileUtils = singletonRequire('FileUtils')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
// 代理图片资源回收
let resourceMonitor = require('../lib/ResourceMonitor.js')(runtime, this)
let familySinger = require('../core/FamilySignRunner.js')
let familyFeedFlow = require('../core/FamilyFeedFlow.js')
let unlocker = require('../lib/Unlock.js')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let OpenCvUtil = require('../lib/OpenCvUtil.js')
let dateFormat = require('../lib/DateUtil.js')
let yoloTrainHelper = singletonRequire('YoloTrainHelper')
let YoloDetection = singletonRequire('YoloDetectionUtil')
let automator = singletonRequire('Automator')
let LogFloaty = singletonRequire('LogFloaty')
let FloatyInstance = singletonRequire('FloatyUtil')
let NotificationHelper = singletonRequire('Notification')

let familyFeedSwitcher = require('../lib/FamilyAccountSwitcher.js')
FloatyInstance.enableLog()
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog, debugForDev, clearLogFile, flushAllLogs } = singletonRequire('LogUtils')
if (!localOcrUtil.enabled) {
  errorInfo('当前脚本强依赖于OCR，请使用支持OCR的AutoJS版本进行执行')
  exit()
}
// logInfo('======加入任务队列，并关闭重复运行的脚本=======')
runningQueueDispatcher.addRunningTask()

let widgetUtils = singletonRequire('WidgetUtils')
let commonFunctions = singletonRequire('CommonFunction')
let familyFeedPending = null
let familyFeedStore = null
let familyFeedRestoreFailed = false
let familyFeedCanRestore = false
let familyFeedReleased = false
let familyFeedPassiveCleaned = false
// 退出监听不执行账号/最小化/锁屏操作；强杀只能在下次启动补偿。
commonFunctions.registerOnEngineRemoved(function () {
  familyFeedPassiveCleanup()
}, 'main')

let failToExecute = true
try {
  familyFeedStore = storages.create(familyFeedStorageName + '_family_feed_restore')
  familyFeedPending = familyFeedStore.get('pending', null)
  if (!commonFunctions.ensureAccessibilityEnabled()) {
    throw new Error('获取无障碍权限失败')
  }

  unlocker.exec()
  commonFunctions.showCommonDialogAndWait('蚂蚁庄园家庭投喂-小号投喂')
  commonFunctions.listenDelayStart()
  // doNotRestart=true 的真实接口返回 false，不以宿主退出模拟普通异常。
  if (commonFunctions.requestScreenCaptureOrRestart(true) !== true) {
    throw new Error('获取截图权限失败，禁止切号')
  }
  familyFeedCanRestore = true

  commonFunctions.backHomeIfInVideoPackage()
  if (familyFeedPending && !familyFeedRestoreMain()) {
    throw new Error('启动补偿失败，停止投喂')
  }
  familyFeedValidateAccounts()
  NotificationHelper.cancelNotice()
  // 实时监控截图内容
  require('../lib/WebsocketCaptureHijack.js')()

  // 即使投喂账号等于主账号，也先记录恢复目标并复核实际身份。
  let newPending = { mainAccount: config.main_account, createdAt: new Date().getTime() }
  familyFeedStore.put('pending', newPending)
  let savedPending = familyFeedStore.get('pending', null)
  if (!savedPending || savedPending.mainAccount !== newPending.mainAccount ||
      savedPending.createdAt !== newPending.createdAt) {
    throw new Error('恢复待办未持久化，禁止切号')
  }
  familyFeedPending = savedPending

  if (!familyFeedSwitcher.tryChangeAccount(config.family_feed_account)) {
    throw new Error('投喂账号身份未确认，停止投喂')
  }

  failToExecute = !familyFeedFlow({
    familySinger: familySinger,
    widgetUtils: widgetUtils,
    NotificationHelper: NotificationHelper,
    dateFormat: dateFormat,
    warnInfo: warnInfo,
    errorInfo: errorInfo,
    scheduleBusiness: function (minutes) { commonFunctions.setUpAutoStart(minutes) }
  })
} catch (e) {
  // 不回显账号/页面异常正文；业务失败与恢复失败分别记录。
  familyFeedProtect(function () { LogFloaty.pushErrorLog('家庭投喂执行失败，停止后续业务') })
} finally {
  if (familyFeedPending && !familyFeedRestoreFailed) {
    if (!familyFeedCanRestore || !familyFeedRestoreMain()) {
      familyFeedRestoreFailed = true
    }
  }
  if (failToExecute || familyFeedRestoreFailed) {
    familyFeedProtect(function () { LogFloaty.pushErrorLog('家庭投喂或主账号恢复失败，五分钟后重试') })
    familyFeedProtect(function () {
      NotificationHelper.createNotification('家庭投喂执行失败，请检查',
        familyFeedRestoreFailed ? '主账号未确认恢复，待办已保留，请手动检查；五分钟后重试' : '家庭投喂失败，五分钟后重试',
        familyFeedRestoreFailed ? 'mainAccountCheckFailed' : undefined)
    })
    familyFeedProtect(function () { familyFeedScheduleRetry() })
  }
  // 仅在收尾隔离其他引擎；不逐步骤核权或续租，也不承诺执行中失权即停。
  familyFeedProtect(function () {
    if (!runningQueueDispatcher.lock(1)) {
      return
    }
    try {
      let current = runningQueueDispatcher.getCurrentTaskInfo()
      let owner = runningQueueDispatcher.getRunningStatus(true)
      if (owner && owner.source === current.source && owner.engineId === current.engineId) {
        familyFeedProtect(function () { commonFunctions.minimize() })
        owner = runningQueueDispatcher.getRunningStatus(true)
        if (owner && owner.source === current.source && owner.engineId === current.engineId) {
          familyFeedProtect(function () {
            if (config.auto_lock === true && unlocker.needRelock() === true) {
              automator.lockScreen()
              unlocker.saveNeedRelock(true)
            }
          })
        }
      }
    } finally {
      runningQueueDispatcher.unlock()
    }
  })
  familyFeedPassiveCleanup()
}
exit()

function familyFeedValidateAccount (account) {
  if (typeof account !== 'string' || !account.trim() || !Array.isArray(config.accounts) ||
      config.accounts.filter(function (info) { return info && info.account === account }).length !== 1) {
    throw new Error('账号配置缺失或不唯一')
  }
}

function familyFeedValidateAccounts () {
  familyFeedValidateAccount(config.main_account)
  familyFeedValidateAccount(config.family_feed_account)
}

function familyFeedScheduleRetry () {
  // 公共业务调度会 cancelAllTimedTasks；失权后只能添加本入口的独立重试。
  if (runningQueueDispatcher.lock(1)) {
    try {
      let current = runningQueueDispatcher.getCurrentTaskInfo()
      let owner = runningQueueDispatcher.getRunningStatus(true)
      if (owner && owner.source === current.source && owner.engineId === current.engineId) {
        commonFunctions.setUpAutoStart(5)
        return
      }
    } finally {
      runningQueueDispatcher.unlock()
    }
  }
  runningQueueDispatcher.setUpAutoStart(runningQueueDispatcher.getCurrentTaskInfo().source, 300)
}

function familyFeedRestoreMain () {
  try {
    familyFeedValidateAccount(config.main_account)
    if (!familyFeedPending || familyFeedPending.mainAccount !== config.main_account) {
      throw new Error('恢复目标与当前配置不一致')
    }

    if (!familyFeedSwitcher.tryChangeAccount(familyFeedPending.mainAccount, true)) {
      throw new Error('主账号身份未确认')
    }

    // 保留原待办直到清除写入且回读确认；不依赖按日缓存。
    familyFeedStore.put('pending', null)
    if (familyFeedStore.get('pending', null) !== null) {
      throw new Error('恢复待办清除失败')
    }
    familyFeedPending = null
    familyFeedProtect(function () { NotificationHelper.cancelNotice('mainAccountCheckFailed') })
    return true
  } catch (e) {
    familyFeedRestoreFailed = true
    familyFeedProtect(function () { LogFloaty.pushErrorLog('主账号恢复未完成，保留恢复待办') })
    return false
  }
}

function familyFeedProtect (action) {
  try {
    action()
  } catch (e) {
    try { errorInfo('家庭投喂收尾步骤失败，请检查日志与恢复告警') } catch (ignored) { }
  }
}

function familyFeedPassiveCleanup () {
  if (!familyFeedPassiveCleaned) {
    familyFeedPassiveCleaned = true
    familyFeedProtect(function () { config.resetBrightness && config.resetBrightness() })
    familyFeedProtect(function () { unlocker.saveNeedRelock() })
    config.isRunning = false
    familyFeedProtect(function () { resourceMonitor && resourceMonitor.releaseAll() })
    familyFeedProtect(function () { flushAllLogs() })
  }
  if (!familyFeedReleased) {
    familyFeedProtect(function () {
      if (!runningQueueDispatcher.lock(1)) {
        return
      }
      try {
        let current = runningQueueDispatcher.getCurrentTaskInfo()
        let owner = runningQueueDispatcher.getRunningStatus(true)
        // removeRunningTask 的 clearLock 仅按 source 清锁，不能在失权时调用；
        // 外层锁同时封住其内部先读 owner、后加锁的竞争窗口。
        if (owner && owner.source === current.source && owner.engineId === current.engineId) {
          runningQueueDispatcher.removeRunningTask(true)
        }
        familyFeedReleased = true
      } finally {
        runningQueueDispatcher.unlock()
      }
    })
  }
}