// 仅循环小号喂鸡使用；保留 CommonFunction 原实例及其生命周期。
module.exports.create = function (common, config) {
  let chickenSingleton = require('./SingletonRequirer.js')(runtime, global)
  let chickenLog = chickenSingleton('LogUtils')
  let chickenFloaty = chickenSingleton('FloatyUtil')
  let chickenWarning = chickenSingleton('WarningFloaty')
  let chickenAutomator = chickenSingleton('Automator')
  let chickenQueue = chickenSingleton('RunningQueueDispatcher')
  let chickenNotification = chickenSingleton('Notification')
  let humanStopped = new java.util.concurrent.atomic.AtomicBoolean(false)
  let humanQueueReleased = new java.util.concurrent.atomic.AtomicBoolean(false)
  let unsafe = new java.util.concurrent.atomic.AtomicBoolean(false)
  let facade = Object.create(common)
  let captureLock = null
  let lastCapture = 0

  function releaseHumanQueue (checkOwner) {
    // 只隔离本次移除调用：真实队列的去重/延迟方法也会重入加锁，异常时没有 finally。
    // 逐次记账成功的 lock/unlock，不能按猜测补 unlock，也不能 clearLock 清他人的锁。
    let releaseQueue = Object.create(chickenQueue)
    let acquired = 0
    let owner = null
    releaseQueue.lock = function (tries) {
      if (!owner) owner = chickenQueue.getCurrentTaskInfo()
      let locked = chickenQueue.lock(tries)
      if (locked) acquired++
      return locked
    }
    function ownsLock () {
      let stored = chickenQueue.getStorage().get('writeLock')
      let lockOwner = stored && JSON.parse(stored)
      return !!(lockOwner && owner && lockOwner.source === owner.source && lockOwner.engineId === owner.engineId)
    }
    releaseQueue.unlock = function () {
      if (acquired <= 0 || !ownsLock()) return false
      let result = chickenQueue.unlock()
      if (result === true) acquired--
      return result
    }
    // 原 clearLock 只比较 source，还会清掉调用方的外锁；本次所有锁由记账收尾。
    releaseQueue.clearLock = function () { }
    try {
      return releaseQueue.removeRunningTask(checkOwner, false, null, true)
    } finally {
      // 每层最多三次提交机会；false/throw 不扣账，单次异常不阻断剩余清理。
      let attempts = acquired * 3
      while (acquired > 0 && attempts-- > 0) {
        try {
          if (!ownsLock()) break
          // 真实 unlock 再次校验 source+engineId；不释放新执行权的锁。
          if (chickenQueue.unlock() === true) acquired--
        } catch (e) {
          // 有界重试，不将未确认提交（包括提交后抛错）当作成功。
        }
      }
      if (acquired > 0) {
        let failure = new Error('human queue release failed: 无法确认完整释放队列锁')
        failure.code = 'HUMAN_QUEUE_RELEASE_FAILED'
        chickenLog.warnInfo('人为停止队列锁无法完整释放，请人工确认', true)
        throw failure
      }
    }
  }

  function fail (reason) {
    let failure = new Error('账号恢复阶段前停止业务')
    failure.code = 'ACCOUNT_RECOVERY_REQUIRED'
    failure.reason = reason
    throw failure
  }
  function checkStopped () {
    if (humanStopped.get()) fail('human-stopped')
  }
  function isInterrupted (e) {
    return !!(e && e.javaException &&
      e.javaException instanceof com.stardust.autojs.runtime.exception.ScriptInterruptedException)
  }
  // 任意业务 worker 停止无法确认时，不允许与它竞争恢复 UI。
  facade.waitFor = function (action, timeout) {
    checkStopped()
    let signal = new java.util.concurrent.CountDownLatch(1)
    let cancelled = new java.util.concurrent.atomic.AtomicBoolean(false)
    let result = { success: false, failed: false }
    let worker = null
    let finished = false
    let interrupted = null
    try {
      worker = threads.start(function () {
        try {
          action()
          if (!cancelled.get()) result.success = true
        } catch (e) {
          if (!cancelled.get()) {
            result.failed = true
            if (isInterrupted(e)) interrupted = e
          }
        } finally {
          signal.countDown()
        }
      })
      finished = signal.await(timeout > 0 ? timeout : 500, java.util.concurrent.TimeUnit.MILLISECONDS)
    } catch (e) {
      result.failed = true
      if (isInterrupted(e)) interrupted = e
    } finally {
      cancelled.set(true)
      if (worker) {
        try { worker.interrupt() } catch (e) { result.failed = true }
        try { worker.join(1500) } catch (e) { result.failed = true }
        try {
          if (worker.isAlive()) {
            unsafe.set(true)
            result.failed = true
          }
        } catch (e) {
          unsafe.set(true)
          result.failed = true
        }
      }
    }
    if (interrupted) throw interrupted
    checkStopped()
    if (!finished || result.failed) fail(!finished ? 'async-timeout' : 'async-error')
    return result.success
  }
  facade.checkAccessibilityService = function (force) {
    checkStopped()
    if (force || !auto.rootInActiveWindow) fail('accessibility-authorization')
    return true
  }
  facade.ensureAccessibilityEnabled = facade.checkAccessibilityService
  facade.disableAccessibilityAndRestart = function () { fail('disable-accessibility') }
  facade.requestScreenCaptureOrRestart = function () {
    checkStopped()
    if (config.has_screen_capture_permission) return true
    common.forceCheckForcegroundPermission()
    checkStopped()
    let success = false
    if (config.request_capture_permission) {
      facade.ensureAccessibilityEnabled()
      // 不经可能 exit 的 SingletonRequirer；加载失败直接交还入口。
      success = require('./ChickenScreenCapture.js')(undefined, config, {
        fail: fail, markUnsafe: function () { unsafe.set(true) }, isInterrupted: isInterrupted
      })
    } else {
      facade.waitFor(function () { success = requestScreenCapture(false) }, 15000)
    }
    checkStopped()
    if (!success) fail('capture-permission')
    config.has_screen_capture_permission = true
    return true
  }
  facade.checkCaptureScreenPermission = function (errorLimit, releaseLock, captureGap) {
    checkStopped()
    facade.requestScreenCaptureOrRestart()
    if (!captureLock) captureLock = new java.util.concurrent.locks.ReentrantLock()
    let acquired = false
    try {
      acquired = captureLock.tryLock(1500, java.util.concurrent.TimeUnit.MILLISECONDS)
      if (!acquired) {
        // 同一专用上下文可能还有取图调用，不能竞争恢复。
        unsafe.set(true)
        fail('capture-lock-timeout')
      }
      checkStopped()
      captureGap = typeof captureGap === 'undefined' ? (config.capture_screen_gap || 10) :
        (typeof captureGap === 'number' ? captureGap : 0)
      if (Date.now() - lastCapture < captureGap) sleep(captureGap)
      chickenWarning.disableTip()
      chickenFloaty.hide()
      if (chickenWarning.toDrawList.length > 0 || chickenFloaty.currentText) sleep(100)
      errorLimit = typeof errorLimit === 'number' && isFinite(errorLimit) && errorLimit > 0 &&
        Math.floor(errorLimit) === errorLimit ? errorLimit : 2
      let screen = null
      for (let attempt = 0; attempt < errorLimit && !screen; attempt++) {
        facade.waitFor(function () {
          for (let count = 0; count < 10 && !screen; count++) {
            checkStopped()
            // 执行时读取，兼容既有 Websocket 截图包装。
            screen = captureScreen()
          }
        }, config.capture_waiting_time || 500)
        if (!screen && chickenAutomator.takeScreenshot) {
          facade.waitFor(function () { screen = chickenAutomator.takeScreenshot() }, config.capture_waiting_time || 500)
        }
      }
      checkStopped()
      if (!screen) fail('capture-exhausted')
      common.markScreenSuccess()
      return screen
    } finally {
      if (acquired) {
        lastCapture = Date.now()
        captureLock.unlock()
        try { chickenWarning.enableTip() } finally { chickenFloaty.restore() }
      }
    }
  }
  facade.captureScreen = facade.checkCaptureScreenPermission

  return {
    common: facade,
    beforeRestart: function () { fail('manor-restart') },
    isHumanStopped: function () { return humanStopped.get() },
    isHumanQueueReleased: function () { return humanQueueReleased.get() },
    releaseHumanQueue: releaseHumanQueue,
    isUnsafe: function () { return unsafe.get() },
    isInterrupted: isInterrupted,
    checkStopped: checkStopped,
    listenDelayStart: function () {
      // 对话框已移除预解锁监听；不注册第二个公共业务监听。
      // 在返回业务前完成注册，避免监听线程尚未启动就首次切号。
      chickenLog.infoLog('即将开始，按音量下键延迟五分钟执行', true)
      events.observeKey()
      events.onceKeyDown('volume_down', function () {
        humanStopped.set(true)
        config.resetBrightness && config.resetBrightness()
        config.auto_lock = false
        chickenLog.warnInfo('延迟五分钟后启动脚本', true)
        common.setUpAutoStart(5)
        chickenNotification.createNotificationWithStart('延迟五分钟后启动脚本', '点击可直接运行')
        releaseHumanQueue(false)
        // 必须在完整调用返回之后标记，抛错不能伪装已释放。
        humanQueueReleased.set(true)
        exit()
      })
    }
  }
}
