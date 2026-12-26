
let singletonRequire = require('../../lib/SingletonRequirer.js')(runtime, this)
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let { logInfo } = singletonRequire('LogUtils')
let AntManorRunner = require('../../core/AntManorRunner.js')

let widgetUtils = singletonRequire('WidgetUtils')
let automator = singletonRequire('Automator')
let _commonFunctions = singletonRequire('CommonFunction')
let FloatyInstance = singletonRequire('FloatyUtil')
let logUtils = singletonRequire('LogUtils')
let localOcr = require('../../lib/LocalOcrUtil.js')
let LogFloaty = singletonRequire('LogFloaty')
let SimpleFloatyButton = require('../../lib/FloatyButtonSimple.js')


function SignSnippet () {
  AntManorRunner.constructor.call(this)
  this.stop = false
}

SignSnippet.prototype = Object.create(AntManorRunner.constructor.prototype)
SignSnippet.prototype.constructor = SignSnippet

SignSnippet.prototype.stopRunning = function () {
  this.stop = true
  LogFloaty.pushLog('触发终止，请稍等')
}

SignSnippet.prototype.execute = function (start) {
  if (start) {
    this.stop = false
  } else if (this.stop) {
    LogFloaty.pushLog('停止执行')
    return
  }
  let noNext = true, limit = 3
  do {
    let screen = _commonFunctions.captureScreen()
    let result = localOcr.recognizeWithBounds(screen, null, '^领取$')
    if (result && result.length > 0) {
      LogFloaty.pushLog('点击领取')
      let bounds = result[0].bounds
      automator.click(bounds.centerX(), bounds.centerY())
      sleep(500)
      let closeBtn = textContains('关闭').filter(node => node.bounds().centerX() == 721).findOne(1000)
      if (closeBtn) {
        automator.clickCenter(closeBtn)
      }
      noNext = false
    } else {
      noNext = true
      sleep(300)
    }
  } while (noNext && limit-- > 0)
  if (noNext) {
    LogFloaty.pushLog('下滑查找更多')
    automator.swipe(500, 2600, 500, 1200, 800)
  }

  sleep(100)
  this.execute()
}

threads.start(function () {
  events.observeKey()
  events.onceKeyDown('volume_down', function (event) {
    exit()
  })
})

try {
  auto()
  runningQueueDispatcher.addRunningTask()
  let runner = new SignSnippet()

  let floatyButton = new SimpleFloatyButton('collect-family', [{
    text: '领取',
    id: 'collect',
    onClick: function () {
      floatyButton.changeButtonText('collect', '执行中')
      runner.execute(true)
      floatyButton.changeButtonText('collect', '领取')
    }
  }, {
    id: 'stop',
    text: '停止',
    onClick: function () {
      // runner.stopRunning()
    },
    handleExecuting: function () {
      runner.stopRunning()
    }
  }])
} catch (e) {
  console.log(e)
  1 / 0
} finally {
  console.show()
  runningQueueDispatcher.removeRunningTask()
}
setInterval(() => { }, 5000)
// 执行路径 /sdcard/脚本/蚂蚁庄园/test/code_snippets/