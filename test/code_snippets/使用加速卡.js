
let singletonRequire = require('../../lib/SingletonRequirer.js')(runtime, this)
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let { logInfo } = singletonRequire('LogUtils')
let AntManorRunner = require('../../core/AntManorRunner.js')

let widgetUtils = singletonRequire('WidgetUtils')
let automator = singletonRequire('Automator')
let commonFunctions = singletonRequire('CommonFunction')
let FloatyInstance = singletonRequire('FloatyUtil')
let logUtils = singletonRequire('LogUtils')

let fodderCollector = require('../../core/FodderCollector.js')

function SignSnippet () {
  AntManorRunner.constructor.call(this)
}
threads.start(function () {
  events.observeKey()
  events.onceKeyDown('volume_down', function (event) {
    exit()
  })
})
try {
  let runner = new SignSnippet()
  runner.launchApp()
  runner.useSpeedCard()
  fodderCollector.exec()

} catch (e) {
  console.log(e)
  1 / 0
} finally {
  console.show()
}
exit()
// 执行路径 /sdcard/脚本/蚂蚁庄园/test/code_snippets/