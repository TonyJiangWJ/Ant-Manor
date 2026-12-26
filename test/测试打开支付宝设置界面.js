
let { config } = require('../config.js')(runtime, this)
var packageName = "com.eg.android.AlipayGphone"; // 替换为你要跳转的应用的包名
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let logUtils = singletonRequire('LogUtils')
let floatyInstance = singletonRequire('FloatyUtil')
let commonFunctions = singletonRequire('CommonFunction')
let widgetUtils = singletonRequire('WidgetUtils')
let runningQueueDispatcher = singletonRequire('RunningQueueDispatcher')
let fileUtils = singletonRequire('FileUtils')
let automator = singletonRequire('Automator')
let unlocker = require('../lib/Unlock.js')
let WarningFloaty = singletonRequire('WarningFloaty')
let storageFactory = singletonRequire('StorageFactory')
let LogFloaty = singletonRequire('LogFloaty')
let { logInfo, errorInfo, warnInfo, debugInfo, infoLog } = singletonRequire('LogUtils')

let VillageRunner = require('../core/VillageRunner.js')



function openMyVillage (retry) {
  app.startActivity({
    action: 'VIEW',
    data: 'alipays://platformapi/startapp?appId=68687809',
    packageName: 'com.eg.android.AlipayGphone'
  })

  sleep(1500)
  if (true && !retry) {
    floatyInstance.setFloatyText('打开蚂蚁新村失败，重新打开')
    LogFloaty.pushLog('打开失败')
    VillageRunner.killAlipay()
    sleep(3000)
    openMyVillage()
  }
}
config._mock_kill = true
openMyVillage()
VillageRunner.killAlipay()
// app.intent({
//     action: "android.settings.APPLICATION_DETAILS_SETTINGS",
//     data: "package:" + packageName
// });

// app.startActivity({
//     packageName: "com.eg.android.AlipayGphone",
//     action: "android.settings.APPLICATION_DETAILS_SETTINGS",
//     data: "package:" + packageName
// });