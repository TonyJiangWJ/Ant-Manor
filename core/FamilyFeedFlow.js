// 两个投喂入口共享业务；账号、队列及退出生命周期由入口负责。
function getNodeText (node) {
  if (!node) {
    return ''
  }
  let text = typeof node.text === 'function' ? node.text() : ''
  let desc = typeof node.desc === 'function' ? node.desc() : ''
  return String(text || desc || '')
}

function isCompletedTitleText (titleText) {
  let normalized = String(titleText || '').trim()
  if (!normalized) {
    return false
  }
  if (/已完成/.test(normalized)) {
    return true
  }
  let progress = /[（(]\s*(\d+)\s*\/\s*(\d+)\s*[)）]/.exec(normalized)
  if (!progress) {
    return false
  }
  let done = parseInt(progress[1], 10)
  let total = parseInt(progress[2], 10)
  return total > 0 && done >= total
}

function isCompletedActionText (actionText) {
  return /明天再来|已完成/.test(String(actionText || '').trim())
}

function isButtonLikeNode (node) {
  if (!node) {
    return false
  }
  let cls = typeof node.className === 'function' ? String(node.className() || '') : ''
  let clickable = typeof node.clickable === 'function' ? !!node.clickable() : false
  return /Button$/i.test(cls) || clickable
}

function findRowActionButton (taskNode) {
  if (!taskNode) {
    return null
  }
  let taskBounds = typeof taskNode.bounds === 'function' ? taskNode.bounds() : null
  let taskCenterY = taskBounds ? taskBounds.centerY() : null
  let rowContainer = typeof taskNode.parent === 'function' ? taskNode.parent() : null
  if (!rowContainer) {
    return null
  }

  // 1. 优先适配新版家庭抽屉扁平两两成对结构：listContainer 下紧邻文本容器的右侧 Button 兄弟节点
  let listContainer = typeof rowContainer.parent === 'function' ? rowContainer.parent() : null
  if (listContainer && typeof listContainer.children === 'function') {
    let siblings = listContainer.children() || []
    let rowIndex = -1
    for (let i = 0; i < siblings.length; i++) {
      let sib = siblings[i]
      if (!sib) continue
      if (sib === rowContainer || (typeof sib.equals === 'function' && sib.equals(rowContainer))) {
        rowIndex = i
        break
      }
      if (rowIndex < 0 && taskBounds && typeof sib.bounds === 'function') {
        let sbd = sib.bounds()
        if (sbd && sbd.left <= taskBounds.left && sbd.right >= taskBounds.right &&
            sbd.top <= taskBounds.top && sbd.bottom >= taskBounds.bottom) {
          rowIndex = i
        }
      }
    }
    if (rowIndex >= 0 && rowIndex + 1 < siblings.length) {
      let nextSibling = siblings[rowIndex + 1]
      let nextText = getNodeText(nextSibling).trim()
      if (nextSibling && isButtonLikeNode(nextSibling) && nextText) {
        let nbd = typeof nextSibling.bounds === 'function' ? nextSibling.bounds() : null
        if (taskCenterY === null || !nbd || Math.abs(nbd.centerY() - taskCenterY) < 180) {
          return nextSibling
        }
      }
    }
    for (let j = 0; j < siblings.length; j++) {
      let cand = siblings[j]
      if (!cand || cand === rowContainer || (typeof cand.equals === 'function' && cand.equals(rowContainer))) continue
      let candText = getNodeText(cand).trim()
      if (!candText || !isButtonLikeNode(cand)) continue
      let cbd = typeof cand.bounds === 'function' ? cand.bounds() : null
      if (taskCenterY !== null && cbd && Math.abs(cbd.centerY() - taskCenterY) < 150) {
        return cand
      }
    }
  }

  // 2. 兼容按钮直接位于 taskNode.parent() 下的旧结构
  if (typeof rowContainer.child === 'function' && typeof taskNode.indexInParent === 'function') {
    try {
      let directNext = rowContainer.child(taskNode.indexInParent() + 1)
      if (directNext && (isButtonLikeNode(directNext) || isCompletedActionText(getNodeText(directNext)))) {
        return directNext
      }
    } catch (e) {
      // ignore out-of-range
    }
  }
  if (typeof rowContainer.children === 'function') {
    let children = rowContainer.children() || []
    for (let k = 0; k < children.length; k++) {
      let child = children[k]
      if (!child || child === taskNode || (typeof child.equals === 'function' && child.equals(taskNode))) continue
      let childText = getNodeText(child).trim()
      if (!childText || !isButtonLikeNode(child)) continue
      let bd = typeof child.bounds === 'function' ? child.bounds() : null
      if (taskCenterY === null || !bd || Math.abs(bd.centerY() - taskCenterY) < 150) {
        return child
      }
    }
  }
  return null
}

module.exports = function runFamilyFeed (deps) {
  let familySinger = deps.familySinger
  let widgetUtils = deps.widgetUtils
  let NotificationHelper = deps.NotificationHelper
  let dateFormat = deps.dateFormat
  let warnInfo = deps.warnInfo
  let errorInfo = deps.errorInfo
  if (!familySinger.enterFamily()) {
    return false
  }
  // 可选动作的返回值只描述局部状态；真实异常仍向入口传播。
  familySinger.execSign()
  familySinger.openDrawer()
  familySinger.feedFamily()
  familySinger.openDrawer()
  familySinger.feedOne()
  familySinger.openDrawer()
  familySinger.assignDuties()
  if (familySinger.openDrawer()) {
    let nextFeedTime = widgetUtils.widgetGetOne('\\d+点后 可来请客', 1000)
    if (nextFeedTime) {
      let label = nextFeedTime.text() || nextFeedTime.desc()
      let checkResult = /(\d+)点.*/.exec(label)
      if (checkResult) {
        let remainTime = (parseInt(checkResult[1]) - new Date().getHours()) * 60 + 1
        let timestamp = new Date().getTime() + remainTime * 60 * 1000
        deps.scheduleBusiness(remainTime)
        NotificationHelper.createNotification('投喂完毕，等待下一次投喂', '下一次投喂时间：' + remainTime + '分钟后：' + dateFormat(new Date(timestamp)))
      } else {
        NotificationHelper.createNotification('蚂蚁庄园今日投喂执行异常', '蚂蚁庄园家庭投喂失败，十分钟后再试')
        deps.scheduleBusiness(10)
      }
    } else {
      let checkSuccess = false
      let targetTitle = widgetUtils.widgetGetOne('请家人吃一顿美食.*')
      if (targetTitle) {
        try {
          let titleText = getNodeText(targetTitle).trim()
          let nextButton = findRowActionButton(targetTitle)
          let buttonText = getNodeText(nextButton).trim()
          if (isCompletedTitleText(titleText) || isCompletedActionText(buttonText)) {
            NotificationHelper.createNotification('蚂蚁庄园今日投喂完毕', '蚂蚁庄园家庭投喂完毕，明天再来')
            checkSuccess = true
          } else {
            warnInfo('当前标题[' + titleText + ']及按钮文本[' + buttonText + ']均不匹配已完成/明天再来')
          }
        } catch (e) {
          errorInfo(['检查 明天再来 失败:' + e])
        }
      }
      if (!checkSuccess) {
        NotificationHelper.createNotification('蚂蚁庄园今日投喂执行异常', '蚂蚁庄园家庭投喂失败，十分钟后再试')
        deps.scheduleBusiness(10)
      }
    }
  } else {
    NotificationHelper.createNotification('蚂蚁庄园今日投喂执行异常', '蚂蚁庄园家庭投喂失败，十分钟后再试')
    deps.scheduleBusiness(10)
  }
  // 仅表示已处理末尾状态，不代表服务端投喂成功。
  return true
}
