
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
let WarningFloaty = singletonRequire('WarningFloaty')


function SignSnippet () {
  AntManorRunner.constructor.call(this)

  this.doFeed = function () {
    let feedBtn = this.yoloCheck('喂饭按钮', { confidence: 0.7, labelRegex: 'feed_btn' })
    if (feedBtn) {
      let feedExpand = this.yoloCheck('展开喂饭', { confidence: 0.7, labelRegex: 'feed_expand' })
      if (feedExpand) {
        this.setFloatyInfo(feedExpand, '展开喂饭')
        click(feedExpand.x, feedExpand.y)
        sleep(1000)
        // TODO 训练展开后的饲料按钮
        let region = [feedExpand.x - feedExpand.width / 2, feedExpand.y - 700, feedExpand.width, 700]
        let results = localOcr.recognizeWithBounds(_commonFunctions.captureScreen(), region, /\d+g/)
        if (results && results.length > 0) {
          let foodCount = results[0].label
          let targetBd = results[0].bounds
          let target = {
            x: targetBd.centerX(),
            y: targetBd.centerY()
          }
          if (target) {
            this.setFloatyInfo(target, '饲料数量' + foodCount)
            let {left, top} = targetBd
            let width = targetBd.width()
            let height = targetBd.height()
            WarningFloaty.addRectangle('饲料数量：' + foodCount, [left, top, width, height])
            // click(target.x, target.y)
            feed = true
            sleep(5000)
          } else {
            logUtils.warnInfo(['OCR查找饲料位置失败 无法执行饲料展开后的投喂操作'])
          }
        }
      }
      if (!feed) {
        // 执行喂饭
        // click(feedBtn.x, feedBtn.y)
        feed = true
      }
    } else {
      FloatyInstance.setFloatyText('未找到喂饭按钮')
    }
  }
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
  runner.doFeed()

} catch (e) {
  console.log(e)
  1 / 0
} finally {
  console.show()
}
exit()
// 执行路径 /sdcard/脚本/蚂蚁庄园/test/code_snippets/