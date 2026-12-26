
let { config } = require('../config.js')(runtime, this)
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let { changeAccount, ensureMainAccount } = require('../lib/AlipayAccountManage.js')
let logUtils = singletonRequire('LogUtils')
let floatyInstance = singletonRequire('FloatyUtil')
let commonFunctions = singletonRequire('CommonFunction')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let automator = singletonRequire('Automator')
let unlocker = require('../lib/Unlock.js')
let LogFloaty = singletonRequire('LogFloaty')
let storageFactory = singletonRequire('StorageFactory')
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog } = singletonRequire('LogUtils')
let localOcrUtil = require('../lib/LocalOcrUtil.js')
let LuckyDrawRunner = require('./抽抽乐/internal.js')
if (!localOcrUtil.enabled) {
  errorInfo('当前脚本强依赖于OCR，请使用支持OCR的AutoJS版本进行执行')
  exit()
}

floatyInstance.enableLog()
// 实时监控截图内容
require('../lib/WebsocketCaptureHijack.js')()


// 当主线程运行时，interval会失效 必须通过线程创建
let id = setInterval(() => { toastLog('hello interval') }, 5000)
toastLog('create interval id: ' + id)

let countdown = 200
while (countdown-- > 0) {
  sleep(1000)
  LogFloaty.pushLog('主线程等待中：' + countdown)
}