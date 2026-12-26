
let { config } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let { tryChangeAccount } = require('../lib/FamilyAccountSwitcher.js')
let logUtils = singletonRequire('LogUtils')
let floatyInstance = singletonRequire('FloatyUtil')
let commonFunctions = singletonRequire('CommonFunction')
let widgetUtils = singletonRequire('WidgetUtils')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let fileUtils = singletonRequire('FileUtils')
let automator = singletonRequire('Automator')
let unlocker = require('../lib/Unlock.js')
let WarningFloaty = singletonRequire('WarningFloaty')
let LogFloaty = singletonRequire('LogFloaty')
let storageFactory = singletonRequire('StorageFactory')
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog } = singletonRequire('LogUtils')

let localOcr = require('../lib/LocalOcrUtil.js')
let ManorRunner = require('../core/AntManorRunner.js')
let collector = require('../core/FodderCollector.js')
let chickenRecoveryAllowsDeviceCleanup = true
let chickenRecovery = null
let chickenHostInterrupted = false
function chickenStopped () {
  return chickenHostInterrupted || (chickenRecovery && chickenRecovery.isHumanStopped())
}
function chickenRethrowStop (e) {
  if (chickenStopped() || (chickenRecovery && chickenRecovery.isInterrupted(e))) {
    chickenHostInterrupted = true
    chickenRecoveryAllowsDeviceCleanup = false
    throw e
  }
}
runningQueueDispatcher.addRunningTask()
// 注册自动移除运行中任务
commonFunctions.registerOnEngineRemoved(function () {
  try {
    // 重置自动亮度
    config.resetBrightness && config.resetBrightness()
    if (!chickenStopped() && chickenRecoveryAllowsDeviceCleanup && config.auto_lock && unlocker.needRelock() === true) {
      logUtils.debugInfo('重新锁定屏幕')
      automator.lockScreen()
    }
  } finally {
    // 状态保存不依赖队列移除回调；已人为释放后不能再次清同源新引擎锁。
    try {
      config.isRunning = false
      unlocker.saveNeedRelock()
    } finally {
      if (!chickenRecovery || !chickenRecovery.isHumanQueueReleased()) {
        if (chickenRecovery && chickenRecovery.isHumanStopped()) {
          // 原释放抛错可能已部分生效；持锁复核执行权后才补释放。
          if (!runningQueueDispatcher.lock(3)) {
            throw new Error('人为停止后无法确认队列执行权')
          }
          try {
            let owner = runningQueueDispatcher.getRunningStatus(true)
            let task = runningQueueDispatcher.getCurrentTaskInfo()
            if (!owner || (owner.source === task.source && owner.engineId === task.engineId)) {
              chickenRecovery.releaseHumanQueue(true)
            }
          } finally {
            runningQueueDispatcher.unlock()
          }
        } else {
          runningQueueDispatcher.removeRunningTask(true, false)
        }
      }
    }
  }
}, 'main')
if (!commonFunctions.ensureAccessibilityEnabled()) {
  errorInfo('获取无障碍权限失败')
  exit()
}
unlocker.exec()
commonFunctions.requestScreenCaptureOrRestart()

if (!config.main_account || config.accounts.length <= 0) {
  toastLog('未配置多账号，或账号信息为空，无法进行助力')
  exit()
}

if (!floatyInstance.init()) {
  toast('创建悬浮窗失败')
  exit()
}
floatyInstance.enableLog()
commonFunctions.showCommonDialogAndWait('切换小号执行喂鸡')
chickenRecovery = require('../lib/ChickenAccountRecovery.js').create(commonFunctions, config)
collector = collector.createForChicken(chickenRecovery.common)
ManorRunner = ManorRunner.createForChicken(chickenRecovery.common, collector, chickenRecovery.beforeRestart)
chickenRecovery.listenDelayStart()
commonFunctions.backHomeIfInVideoPackage()

// 实时监控截图内容
require('../lib/WebsocketCaptureHijack.js')()

let CHICKEN_CYCLE_DONE = 'CHICKEN_CYCLE_DONE'
storageFactory.initFactoryByKey(CHICKEN_CYCLE_DONE, {})
let currentRunningAccount = ''
let countdownList = []
let attemptedCount = 0

// 设置当前脚本默认保持活跃 避免设置定时任务重启
ManorRunner.setKeepAlive()
let chickenCycleStopped = false
if (config.accounts && config.accounts.length > 1) {
  chickenRecoveryAllowsDeviceCleanup = false
  try {
    chickenRecovery.checkStopped()
    // 正常页面提前返回只跳过当前账号；真实失败停止后续账号。
    config.accounts.forEach((accountInfo, idx) => {
    chickenRecovery.checkStopped()
    if (chickenCycleStopped) {
      return
    }
    let { account } = accountInfo
    if (account == config.main_account) {
      LogFloaty.pushLog('跳过主账号：' + account)
      return
    }
    let completedAt = storageFactory.getValueByKey(CHICKEN_CYCLE_DONE, true)[account]
    if (Date.now() - completedAt < 60 * 60 * 1000) {
      LogFloaty.pushLog('账号' + account + '60分钟内已完成喂鸡，跳过')
      return
    }
    try {
      currentRunningAccount = account
      LogFloaty.pushLog('准备切换小号')
      sleep(1000)
      chickenRecovery.checkStopped()
      let switched = tryChangeAccount(account)
      chickenRecovery.checkStopped()
      if (!switched) {
        chickenCycleStopped = true
        LogFloaty.pushErrorLog('目标身份未确认，停止本轮并恢复主账号')
        return
      }
      LogFloaty.pushLog('切换完毕')
      sleep(500)
      LogFloaty.pushLog('开始执行喂鸡')
      attemptedCount++
      // 打开首页（首次超时时通过 schema 重试一次）
      if (!ManorRunner.launchApp(false, true)) {
        LogFloaty.pushWarningLog('打开小鸡界面失败，尝试通过schema重新打开')
        if (!ManorRunner.launchApp(true, true)) {
          LogFloaty.pushErrorLog('重新打开小鸡界面失败，跳过执行')
          return
        }
      }
      sleep(1000)
      // 先识别右下角剩余饲料，充足时跳过领饲料提升执行效率
      let skipFodderThreshold = parseInt(config.sub_account_skip_fodder_threshold, 10)
      if (isNaN(skipFodderThreshold)) {
        skipFodderThreshold = 800
      }
      let needCollectFodder = true
      if (skipFodderThreshold > 0) {
        let currentFood = ManorRunner.recognizeFoodCountByOcr()
        LogFloaty.pushLog('识别小号当前剩余饲料：' + (currentFood >= 0 ? currentFood + 'g' : '识别失败'))
        if (currentFood >= skipFodderThreshold) {
          LogFloaty.pushLog('剩余饲料充足(' + currentFood + 'g >= ' + skipFodderThreshold + 'g)，跳过领饲料')
          needCollectFodder = false
        }
      }
      if (needCollectFodder) {
        collector.exec(3, true)
        if (!ManorRunner.ensureOwnHome(true)) {
          LogFloaty.pushErrorLog('校验并恢复个人界面失败，跳过执行')
          return
        }
      }
      // 初始化检测器
      ManorRunner.prepareChecker()
      // 捡鸡蛋
      ManorRunner.collectReadyEgg(true)
      // 检查小鸡是否外出
      ManorRunner.checkIsOut()
      if (!config.dont_kick_thief_sub_account) {
        // 驱赶野鸡
        ManorRunner.checker.checkThief() 
      }
      // 执行喂鸡
      if (ManorRunner.doFeed()) {
        // 存在弹窗 将小鸡领回
        if (ManorRunner.checkIfChikenOut()) {
          ManorRunner.doFeed()
        }
        if (ManorRunner.checkIfNoMoreFood()) {
          return
        }
      }
      if (!ManorRunner.ensureOwnHome(true)) {
        LogFloaty.pushErrorLog('喂食后校验个人界面失败，跳过执行')
        return
      }
      // 统计倒计时
      let countdown = ManorRunner.recognizeCountdownByOcr()
      LogFloaty.pushLog('识别倒计时：' + countdown)
      countdownList.push(countdown)
      LogFloaty.pushLog('切换下一个账号')
      sleep(500)
      chickenRecovery.checkStopped()
      let completedAccounts = storageFactory.getValueByKey(CHICKEN_CYCLE_DONE, true)
      completedAccounts[account] = Date.now()
      storageFactory.updateValueByKey(CHICKEN_CYCLE_DONE, completedAccounts)
    } catch (e) {
      chickenRethrowStop(e)
      chickenCycleStopped = true
      logUtils.errorInfo('小号执行异常，停止本轮并恢复主账号')
    }
    })
  } catch (e) {
    chickenRethrowStop(e)
    chickenCycleStopped = true
    logUtils.errorInfo('循环执行异常，停止本轮并恢复主账号')
  } finally {
    // 人为退出优先，绝不为它覆盖五分钟任务或强制切回主账号。
    if (chickenStopped()) {
      chickenRecoveryAllowsDeviceCleanup = false
    } else {
      // 不依赖截图，当场有限重试并复核唯一目标同行“当前”。
      try {
        if (chickenRecovery.isUnsafe()) {
          logUtils.errorInfo('业务线程未能安全隔离，不能安全自动恢复主账号，请立即手动处理', true)
          chickenRecoveryAllowsDeviceCleanup = false
        } else {
          chickenRecovery.checkStopped()
          chickenRecoveryAllowsDeviceCleanup = tryChangeAccount(config.main_account, true) === true
          chickenRecovery.checkStopped()
        }
      } catch (e) {
        chickenRethrowStop(e)
        chickenRecoveryAllowsDeviceCleanup = false
      }
      if (chickenStopped()) {
        chickenRecoveryAllowsDeviceCleanup = false
      } else if (!chickenRecoveryAllowsDeviceCleanup) {
        logUtils.errorInfo('主账号恢复失败，请立即手动检查；不会自动锁屏或最小化', true)
        try {
          singletonRequire('Notification').createNotification('主账号恢复失败，请手动确认',
            '循环小号喂鸡已停止，请立即手动切回主账号', 'chickenMainAccountRestoreFailed')
        } catch (e) {
          chickenRethrowStop(e)
          logUtils.warnInfo('主账号恢复失败通知未发送，请查看日志')
        }
      } else {
        LogFloaty.pushLog(chickenCycleStopped ? '本轮已中止，主账号已恢复' : '全部账号执行完毕，主账号已恢复')
      }
    }
  }
  if (!chickenStopped() && chickenRecoveryAllowsDeviceCleanup) {
    try {
      if (chickenCycleStopped) {
        LogFloaty.pushWarningLog('本轮循环中止但主账号已恢复，兜底10分钟后重试')
        commonFunctions.setUpAutoStart(10)
      } else {
        let maxCountdown = countdownList.length > 0 ? Math.max.apply(Math, countdownList) : -1
        if (maxCountdown > 0) {
          LogFloaty.pushLog('统计最大倒计时为：' + maxCountdown)
          commonFunctions.setUpAutoStart(maxCountdown)
        } else if (attemptedCount > 0) {
          LogFloaty.pushWarningLog('未能识别有效倒计时，兜底15分钟后重试')
          commonFunctions.setUpAutoStart(15)
        }
      }
    } catch (e) {
      chickenRethrowStop(e)
      logUtils.warnInfo('倒计时调度失败，主账号已恢复')
    }
  }
} else {
  logUtils.errorInfo(['当前未配置多账号或账号只有一个，不进行切换'], true)
}
if (!chickenStopped() && chickenRecoveryAllowsDeviceCleanup) {
  try {
    commonFunctions.minimize()
  } catch (e) {
    chickenRethrowStop(e)
    logUtils.warnInfo('最小化失败，主账号恢复结果不变')
  }
}
if (!chickenStopped() && chickenRecoveryAllowsDeviceCleanup) {
  try {
    commonFunctions.onPostExecution()
  } catch (e) {
    chickenRethrowStop(e)
    logUtils.warnInfo('执行后设备清理异常')
  }
}
exit()
