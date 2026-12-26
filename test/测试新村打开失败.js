
let { config } = require('../config.js')(runtime, this)
config._fail_next = true
config._mock_fail = true
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)

let logUtils = singletonRequire('LogUtils')
let floatyInstance = singletonRequire('FloatyUtil')
let commonFunctions = singletonRequire('CommonFunction')
let widgetUtils = singletonRequire('WidgetUtils')
let VillageRunner = require('../core/VillageRunner.js')

openMyVillage()
/**
 * 打开新村界面
 *
 * @param {*} retry
 */
function openMyVillage (retry) {
  app.startActivity({
    action: 'VIEW',
    data: 'alipays://platformapi/startapp?appId=68687809',
    packageName: 'com.eg.android.AlipayGphone'
  })

  sleep(1500)
  if (!VillageRunner.waitForLoading() && !retry) {
    floatyInstance.setFloatyText('打开蚂蚁新村失败，重新打开')
    VillageRunner.killAlipay()
    sleep(3000)
    openMyVillage(true)
  }
}
