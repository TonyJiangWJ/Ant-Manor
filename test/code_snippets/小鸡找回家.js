
let singletonRequire = require('../../lib/SingletonRequirer.js')(runtime, this)
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let { logInfo } = singletonRequire('LogUtils')
let AntManorRunner = require('../../core/AntManorRunner.js')

let widgetUtils = singletonRequire('WidgetUtils')
let automator = singletonRequire('Automator')
let commonFunctions = singletonRequire('CommonFunction')
let FloatyInstance = singletonRequire('FloatyUtil')
let logUtils = singletonRequire('LogUtils')
let outBtn = widgetUtils.widgetGetOne('.*(找小鸡|先把小鸡找回家).*', 2000)
if (outBtn) {
  logUtils.logInfo('小鸡不在家，需要重新找小鸡')
} else {
  logUtils.warnInfo('未能找到对象', true)
}
exit()
// 执行路径 /sdcard/脚本/蚂蚁庄园/test/code_snippets/