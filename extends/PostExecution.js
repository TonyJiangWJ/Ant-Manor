
function PostExecution () {
  this.exec = function () {
    // do something
    toastLog('准备清理后台任务')
    home()
    sleep(1000)
    recents()
    sleep(1000)
    let clear = id('com.miui.home:id/clearAnimView').findOne(2000)
    if (clear) {
      toastLog('清理最近任务')
      clear.click()
    }
  }
}

module.exports = new PostExecution()