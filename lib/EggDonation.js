// 仅返回是否点击最终捐蛋按钮，不代表服务器确认成功；入口与返回由调用方负责。
module.exports = function (widgetUtils, automator, findWidget, log, notFound) {
  let dialogClosedAtEnter = closeDialog('enter')
  let target = findWidget('立即捐蛋')
  if (target) {
    log('找到了立即捐蛋')
    return donate(target, '捐爱心蛋', '立即捐蛋', /当前还?有(\d+).*可捐/, '蛋蛋')
  }
  target = findWidget('捐爱心蛋|去捐蛋可得爱心值')
  if (target != null) {
    log('找到了捐爱心蛋')
    return donate(target, '捐爱心蛋', '捐爱心蛋', /当前还?有(\d+)颗爱心蛋可捐.*/, '蛋蛋')
  }
  target = widgetUtils.widgetGetOne('捐葵花籽')
  if (target) {
    log('找到了 捐葵花籽')
    return donate(target, '捐葵花籽', '捐葵花籽', /当前还?有(\d+).*可捐/, '葵花籽')
  }
  notFound()
  return false

  function closeDialog (stage) {
    let ocr = require('./LocalOcrUtil.js')
    let singletonRequire = require('./SingletonRequirer.js')(runtime, global)
    let logUtils = singletonRequire('LogUtils')
    if (!ocr.enabled) {
      logUtils.debugInfo(['小鸡约定弹窗检测[{}]跳过：本地OCR未启用', stage])
      return false
    }
    let floaty = singletonRequire('FloatyUtil')
    let warningFloaty = singletonRequire('WarningFloaty')
    let clicked = false
    try {
      warningFloaty.disableTip()
      floaty.hide()
      sleep(100)
      // 直接截图，不走截图失败重启链；此弹窗没有无障碍控件。
      let screen = captureScreen()
      if (!screen) {
        log('小鸡约定弹窗检测[' + stage + ']截图失败，跳过')
        return false
      }
      let result = ocr.recognizeWithBounds(screen, null)
      if (!result || result.length === 0) {
        logUtils.debugInfo(['小鸡约定弹窗检测[{}]：未识别到文本', stage])
        return false
      }
      let width = screen.getWidth(), height = screen.getHeight()
      let best = null
      for (let i = 0; i < result.length; i++) {
        let item = result[i]
        if (!item || !/.*小鸡约定/.test(item.label || '')) continue
        let bounds = item.bounds
        if (!bounds || typeof bounds.centerX !== 'function' || typeof bounds.centerY !== 'function') continue
        let x = bounds.centerX(), y = bounds.centerY()
        if (!isFinite(x) || !isFinite(y) || x < 0 || y < 0 || x >= width || y >= height) continue
        if (!best || y > best.y) {
          best = { x: x, y: y, label: item.label || '' }
        }
      }
      if (!best) {
        let labels = []
        for (let i = 0; i < result.length && labels.length < 10; i++) {
          let text = result[i] && result[i].label ? String(result[i].label).trim() : ''
          if (text.length > 24) text = text.slice(0, 24)
          if (text && labels.indexOf(text) === -1) {
            labels.push(text)
          }
        }
        logUtils.debugInfo(['小鸡约定弹窗检测[{}]未命中，共{}条，摘要：{}', stage, result.length, labels.join(' | ')])
        return false
      }
      log('找到了与小鸡约定[' + stage + ']：' + best.label + ' (' + Math.round(best.x) + ', ' + Math.round(best.y) + ')')
      automator.click(best.x, best.y)
      clicked = true
    } catch (e) {
      log('小鸡约定OCR识别或点击失败[' + stage + ']：' + e)
    } finally {
      warningFloaty.enableTip()
      floaty.restore()
    }
    if (clicked) sleep(1000)
    return clicked
  }

  function donate (target, pageText, confirmText, regex, unit) {
    if (!dialogClosedAtEnter) {
      closeDialog('before_click')
    }
    automator.clickCenter(target)
    sleep(1000)
    widgetUtils.widgetWaiting(pageText)
    sleep(1000)
    let remaining = widgetUtils.widgetGetOne(regex)
    if (remaining) {
      let count = regex.exec(remaining.text())
      log('当前还剩' + unit + '个数：' + count[1])
    }
    target = findWidget(confirmText)
    if (!target) return false
    automator.clickCenter(target)
    sleep(1000)
    closeDialog('after_confirm')
    return true
  }
}
