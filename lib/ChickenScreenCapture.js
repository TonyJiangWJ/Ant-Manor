// 喂鸡专用授权：取消、点击与原生结果发布共锁。
module.exports = function (landscape, config, recovery) {
  let signal = new java.util.concurrent.CountDownLatch(1)
  let result = { success: false, failed: false }
  let workers = []
  let finished = false
  let interrupted = null
  let cancelled = new java.util.concurrent.atomic.AtomicBoolean(false)
  let clickLock = new java.util.concurrent.locks.ReentrantLock()
  // 不使用 WidgetUtils 的嵌套查找线程：其异常不能交还本线程，且中断时无 finally/join。
  // 有界 findOne 在确认线程内执行，普通查询异常由下面的 catch 传播。
  function findConfirm (timeout) {
    let pattern = new RegExp(config.capture_permission_button || 'START NOW|立即开始|允许')
    return descMatches(pattern).findOne(timeout) || textMatches(pattern).findOne(timeout)
  }
  function publish (success, error) {
    clickLock.lock()
    try {
      // 成功、失败、取消由同一把锁裁决；第一个终态不被迟到查询覆盖。
      if (!cancelled.get() && !result.success && !result.failed) {
        if (success) result.success = true
        else {
          result.failed = true
          if (recovery.isInterrupted && recovery.isInterrupted(error)) interrupted = error
        }
        signal.countDown()
      }
    } finally {
      clickLock.unlock()
    }
  }
  function clickIfWaiting (widget) {
    clickLock.lock()
    try {
      if (widget && !cancelled.get() && !result.success && !result.failed) {
        let bounds = widget.bounds()
        click(bounds.centerX(), bounds.centerY())
      }
    } finally {
      clickLock.unlock()
    }
  }
  try {
    workers.push(threads.start(function () {
      try {
        sleep(500)
        if (cancelled.get() || result.success) {
          return
        }
        let confirm = findConfirm(1000)
        if (!confirm) {
          publish(false)
          return
        }
        let remember = idMatches('android:id/checkbox').findOne(200) ||
          idMatches('com.android.systemui:id/remember').findOne(200)
        if (remember) {
          clickIfWaiting(remember)
          sleep(200)
        }
        if (cancelled.get() || result.success) {
          return
        }
        confirm = findConfirm(200) || confirm
        clickIfWaiting(confirm)
      } catch (e) {
        // 原生成功后的迟到确认异常、主动取消均不得覆写成功。
        publish(false, e)
      } finally {
        // 正常点击完成仍等待原生结果，失败/取消必须唤醒等待者。
        if (result.failed || result.success || cancelled.get()) signal.countDown()
      }
    }))
    workers.push(threads.start(function () {
      try {
        let success = requestScreenCapture(landscape)
        publish(success)
      } catch (e) {
        publish(false, e)
      } finally {
        signal.countDown()
      }
    }))
    finished = signal.await(15, java.util.concurrent.TimeUnit.SECONDS)
  } finally {
    // 先关闭点击入口并等待已进入的点击完成；绝不持锁 join。
    // 点击/原生申请不能及时退出时阻断恢复，不无限占用队列。
    let closed = false
    try {
      closed = clickLock.tryLock(1500, java.util.concurrent.TimeUnit.MILLISECONDS)
      if (closed) cancelled.set(true)
    } catch (e) {
      result.failed = true
    } finally {
      if (closed) clickLock.unlock()
    }
    if (!closed) {
      recovery.markUnsafe()
      result.failed = true
    }
    workers.forEach(worker => {
      try { worker.interrupt() } catch (e) { result.failed = true }
    })
    workers.forEach((worker, index) => {
      try { worker.join(1500) } catch (e) { result.failed = true }
      try {
        if (worker.isAlive()) {
          result.failed = true
          // 确认线程的全部设备动作已被锁关闭；原生申请则不能证明无副作用。
          if (index === 1 || !closed) recovery.markUnsafe()
        }
      } catch (e) {
        result.failed = true
        if (index === 1 || !closed) recovery.markUnsafe()
      }
    })
  }
  if (interrupted) throw interrupted
  if (!finished || result.failed || !result.success) {
    recovery.fail('capture-request-worker')
  }
  return result.success
}