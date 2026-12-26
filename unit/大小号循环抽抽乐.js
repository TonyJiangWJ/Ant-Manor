
let { config } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let luckyDrawNotification = singletonRequire('Notification')
let logUtils = singletonRequire('LogUtils')
let floatyInstance = singletonRequire('FloatyUtil')
let commonFunctions = singletonRequire('CommonFunction')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let automator = singletonRequire('Automator')
let unlocker = require('../lib/Unlock.js')
let LogFloaty = singletonRequire('LogFloaty')
let storageFactory = singletonRequire('StorageFactory')
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog } = logUtils
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let luckyDrawAccountSwitcher = require('../lib/FamilyAccountSwitcher.js')
let LuckyDrawRunner = require('./抽抽乐/internal.js')
let DAILY_TASK_DONE = "DRAWING_DAILY_TASK_DONE"
storageFactory.initFactoryByKey(DAILY_TASK_DONE, { executed: {} })


// 预检只读不按日过期的记录；真正的跨日重置和写入在入队后执行。
let restorePending = storageFactory.getValueByKey(DAILY_TASK_DONE, true).mainAccountRestorePending === true
let configuredDrawAccounts = config.accounts || []
let mainAccountRestoreFailed = false
if (configuredDrawAccounts.length === 0 && !restorePending) {
  warnInfo(['今日所有账号都已经执行完毕，无需再次执行，如果需要强制执行 请运行 unit/大小号循环抽抽乐-清除记录.js 消除记录后再次执行'])
  exit()
}

runningQueueDispatcher.addRunningTask()
// 注册自动移除运行中任务
commonFunctions.registerOnEngineRemoved(function () {
  // 重置自动亮度
  config.resetBrightness && config.resetBrightness()
  if (!mainAccountRestoreFailed && config.auto_lock && unlocker.needRelock() === true) {
    logUtils.debugInfo('重新锁定屏幕')
    automator.lockScreen()
  }
  // 移除运行中任务
  runningQueueDispatcher.removeRunningTask(true, false,
    () => {
      // 保存是否需要重新锁屏
      unlocker.saveNeedRelock()
      config.isRunning = false
    }
  )
}, 'main')
restorePending = storageFactory.getValueByKey(DAILY_TASK_DONE, true).mainAccountRestorePending === true
if (!localOcrUtil.enabled && !restorePending) {
  errorInfo('当前脚本强依赖于OCR，请使用支持OCR的AutoJS版本进行执行')
  exit()
}
if (!restorePending) {
  let executed = readLuckyDrawProgress().executed
  if (configuredDrawAccounts.every(({ account }) => executed[account] === true)) {
    warnInfo('今日所有账号都已经执行完毕，无需再次执行')
    exit()
  }
}
if (!commonFunctions.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}
unlocker.exec()
// 恢复待办不依赖截图，先还原账号，再申请新一轮业务需要的权限。
if (!restorePending) commonFunctions.requestScreenCaptureOrRestart()

if (!config.main_account && !restorePending) {
  toastLog('未配置主账号，无法进行循环')
  exit()
}

if (!floatyInstance.init()) {
  toast('创建悬浮窗失败')
  exit()
}
floatyInstance.enableLog()
commonFunctions.showCommonDialogAndWait('切换小号执行抽抽乐')
commonFunctions.listenDelayStart()
commonFunctions.backHomeIfInVideoPackage()
// 实时监控截图内容仅在业务运行时启用。
if (!restorePending) require('../lib/WebsocketCaptureHijack.js')()

let failedAccounts = []
// 每五分钟延迟一下任务 避免任务执行太慢被抢占
threads.start(function () {
  while (config.isRunning) {
    sleep(5 * 60000)
    if (!config.isRunning) {
      break
    }
    runningQueueDispatcher.renewalRunningTask()
  }
})

try {
  let recoveryAtStart = restorePending
  if (recoveryAtStart) recoverLuckyDrawMainAccount()
  let executed = mainAccountRestoreFailed ? {} : readLuckyDrawProgress().executed
  let accounts = mainAccountRestoreFailed ? [] : configuredDrawAccounts.filter(({ account }) => executed[account] !== true)
  if (accounts.length > 0 && !localOcrUtil.enabled) {
    errorInfo('主账号已恢复；当前宿主不支持 OCR，跳过抽抽乐业务')
    accounts.forEach(({ account }) => recordAccountFailure(account, '执行失败'))
  } else if (accounts.length > 0 && configuredDrawAccounts.length > 1) {
    if (recoveryAtStart) {
      commonFunctions.requestScreenCaptureOrRestart()
      require('../lib/WebsocketCaptureHijack.js')()
    }
    accounts.forEach(({ account }) => {
      try {
        let currentStorage = readLuckyDrawProgress()
        if (currentStorage.executed[account] === true) return
        if (currentStorage.mainAccountRestorePending !== true) {
          setMainAccountRestorePending(true)
        }
        restorePending = true
        LogFloaty.pushLog('准备切换账号为：' + account)
        if (luckyDrawAccountSwitcher.tryChangeAccount(account, config.main_account === account) !== true) {
          recordAccountFailure(account, '切号失败')
          LogFloaty.pushErrorLog('未确认目标账号，跳过本账号')
          return
        }
      } catch (e) {
        recordAccountFailure(account, '切号失败')
        logUtils.errorInfo('保存恢复待办或切号异常')
        return
      }
      try {
        LogFloaty.pushLog('开始执行抽抽乐')
        let luckyDraw = new LuckyDrawRunner()
        if (luckyDraw.execute() === true) {
          let currentStorage = readLuckyDrawProgress()
          currentStorage.executed[account] = true
          storageFactory.updateValueByKey(DAILY_TASK_DONE, currentStorage)
          if (storageFactory.getValueByKey(DAILY_TASK_DONE, true).executed[account] !== true) {
            throw new Error('抽抽乐完成记录写入未确认')
          }
        } else {
          recordAccountFailure(account, luckyDraw.executionFailedWithException ? '执行异常' : '执行失败')
        }
      } catch (e) {
        recordAccountFailure(account, '执行异常')
        logUtils.errorInfo('抽抽乐执行异常，继续下一个账号')
      }
    })
  } else if (accounts.length > 0) {
    logUtils.errorInfo('当前未配置多账号或账号只有一个，不进行切换')
    accounts.forEach(({ account }) => recordAccountFailure(account, '切号失败'))
  }
} catch (e) {
  logUtils.errorInfo('读取抽抽乐完成记录异常')
  configuredDrawAccounts.forEach(({ account }) => recordAccountFailure(account, '执行异常'))
} finally {
  if (restorePending && !mainAccountRestoreFailed) recoverLuckyDrawMainAccount()
}

let luckyDrawNoticeKey = 'manor:lucky_draw'
luckyDrawNotification.cancelNotice(luckyDrawNoticeKey)
if (failedAccounts.length > 0 || mainAccountRestoreFailed) {
  let title = failedAccounts.length > 0
    ? '抽抽乐失败(' + failedAccounts.length + '个账号)'
    : '抽抽乐恢复主账号失败'
  let content = failedAccounts.length > 0
    ? failedAccounts.join('、') + (mainAccountRestoreFailed ? '；主账号恢复失败' : '')
    : '主账号恢复失败，请手动确认'
  luckyDrawNotification.createNotification(title, content, luckyDrawNoticeKey)
  commonFunctions.setUpAutoStart(5)
}
// 恢复失败时保留前台供人工确认。
if (!mainAccountRestoreFailed) commonFunctions.minimize()
if (failedAccounts.length === 0 && !mainAccountRestoreFailed) commonFunctions.onPostExecution()
exit()

function recordAccountFailure (account, reason) {
  let entry = account + '(' + reason + ')'
  if (failedAccounts.indexOf(entry) === -1) {
    failedAccounts.push(entry)
  }
}

function readLuckyDrawProgress () {
  if (!restorePending) return storageFactory.getValueByKey(DAILY_TASK_DONE)
  // 按日读取会写默认值。跨日重置时必须同时保留待办。
  let factory = storageFactory.getFactoryByKey(DAILY_TASK_DONE)
  let defaultValue = factory.defaultValue
  factory.setDefault({ executed: {}, mainAccountRestorePending: true })
  try {
    return storageFactory.getValueByKey(DAILY_TASK_DONE)
  } finally {
    factory.setDefault(defaultValue)
  }
}

function recoverLuckyDrawMainAccount () {
  try {
    LogFloaty.pushLog('恢复主账号')
    if (config.main_account && luckyDrawAccountSwitcher.tryEnsureMainAccount() === true) {
      setMainAccountRestorePending(false)
      restorePending = false
      return
    }
    LogFloaty.pushErrorLog('恢复主账号失败，请手动确认')
  } catch (e) {
    logUtils.errorInfo('恢复主账号或清理待办异常')
  }
  mainAccountRestoreFailed = true
}

function setMainAccountRestorePending (pending) {
  let currentStorage = readLuckyDrawProgress()
  storageFactory.updateValueByKey(DAILY_TASK_DONE, { executed: currentStorage.executed, mainAccountRestorePending: pending })
  if (storageFactory.getValueByKey(DAILY_TASK_DONE, true).mainAccountRestorePending !== pending) {
    throw new Error('主账号恢复待办写入未确认')
  }
}
