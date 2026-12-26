// 家庭签到专用：普通切号失败只返回 false，不进入旧账号管理的退出/重启链。
let { config: familySwitchConfig } = require('../config.js')(runtime, global)
let familySwitchRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let familySwitchWidgets = familySwitchRequire('WidgetUtils')
let familySwitchAutomator = familySwitchRequire('Automator')
let familySwitchLog = familySwitchRequire('LogFloaty')
let familySwitchNotice = familySwitchRequire('Notification')

module.exports = {
  tryChangeAccount: tryChangeAccount,
  tryEnsureMainAccount: tryEnsureMainAccount
}

function openFamilyAccountManage () {
  if (familySwitchWidgets.widgetGetById('.*security_userListTitle', 1000)) {
    return true
  }
  app.startActivity({
    action: 'VIEW',
    data: 'alipays://platformapi/startapp?appId=20000027',
    packageName: 'com.eg.android.AlipayGphone'
  })
  sleep(1000)
  return familySwitchWidgets.idWaiting('.*security_userListTitle', null, 2000)
}

function findFamilyAccount (accountRegex) {
  let targets = familySwitchWidgets.widgetGetAll(accountRegex, 1000)
  // 脱敏相同的账号不能靠位置或头像猜测。
  return targets && targets.length === 1 ? targets[0] : null
}

function isFamilyAccountCurrent (target) {
  let row = target && target.parent()
  return !!(row && familySwitchWidgets.subWidgetGetOne(row, /^当前$/, 1000))
}

function clickFamilyAccount (target) {
  let parent = target
  for (let i = 0; parent && i < 3; i++) {
    if (parent.clickable()) {
      return parent.click() !== false
    }
    parent = parent.parent()
  }
  return familySwitchAutomator.clickCenter(target) !== false
}

function tryChangeAccount (account, isMainAccount) {
  if (typeof account !== 'string' || !account.trim()) {
    return false
  }
  // 星号只匹配显示掩码，其他正则元字符均按字面匹配。
  let escaped = account.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let accountRegex = new RegExp('^' + escaped.replace(/(?:\\\*)+/g, '\\*+') + '$')
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (openFamilyAccountManage()) {
        let target = findFamilyAccount(accountRegex)
        if (target && isFamilyAccountCurrent(target)) {
          return true
        }
        if (target && clickFamilyAccount(target)) {
          sleep(2000)
          let entry = familySwitchWidgets.widgetGetOne(/^进入支付宝$/, 1000)
          if (entry) {
            familySwitchAutomator.clickCenter(entry)
            sleep(1000)
          }
          // 必须重新打开、重新查询，不能复用点击前的目标或以首页判成功。
          if (openFamilyAccountManage() && isFamilyAccountCurrent(findFamilyAccount(accountRegex))) {
            return true
          }
        }
      }
    } catch (e) {
      // 普通页面/控件异常可重试，不记录账号或页面异常正文。
      familySwitchLog.pushWarningLog('账号切换页面异常，准备有限重试')
    }
    if (attempt < 2) {
      sleep(1000)
    }
  }
  familySwitchLog.pushWarningLog(isMainAccount ? '主账号身份未确认' : '目标账号身份未确认，跳过')
  return false
}

function tryEnsureMainAccount () {
  let restored = tryChangeAccount(familySwitchConfig.main_account, true)
  if (restored) {
    familySwitchNotice.cancelNotice('mainAccountCheckFailed')
  } else {
    familySwitchNotice.createNotification('主账号登录监测失败，请手动确认',
      '家庭签到结束后未能确认主账号，请手动检查', 'mainAccountCheckFailed')
  }
  return restored
}
