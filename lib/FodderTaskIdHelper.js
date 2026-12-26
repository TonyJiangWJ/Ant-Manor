/*
 * 纯逻辑模块：领饲料任务按钮 ID 规范化、分类、合并与同行 OCR 标题关联。
 * Node 与 Auto.js 双端均可直接 require，无 Android/Auto.js 运行时强依赖。
 */

var _fodderBuiltinTaskRules = [
  { regex: /^ANSWER-.*-btn$/, name: '答题' },
  { regex: /^VIDEO_TASK-.*-btn$/, name: '庄园小视频' },
  { regex: /^SHANGYEHUA_.*-btn$/, name: '杂货铺逛一逛' },
  { regex: /^chouchoule_.*-btn$/, name: '抽抽乐' },
  { regex: /^BBNC_gyg.*-btn$/, name: '芭芭农场逛一逛' },
  { regex: /^JINGTAN_FEED_FISH.*-btn$/, name: '鲸探喂鱼' }
]

/**
 * 去掉包名前缀（如 com.eg.android.AlipayGphone:id/）
 */
function stripPackageIdPrefix (rawId) {
  if (!rawId || typeof rawId !== 'string') {
    return ''
  }
  return rawId.trim().replace(/^.*:id\//, '')
}

/**
 * 从原始 viewIdResName 提取可写入 fodder_task_id_list 的规范化任务 ID 片段：
 * 1. 去掉包名前缀（^.*:id/）
 * 2. 优先去掉尾部 -ALLPURPOSE-btn，否则去掉尾部 -btn
 * 3. trim 后过滤空值与非法通配符 .*
 */
function normalizeTaskId (rawId) {
  var idBody = stripPackageIdPrefix(rawId)
  if (!idBody) {
    return ''
  }
  if (/-ALLPURPOSE-btn$/i.test(idBody)) {
    idBody = idBody.replace(/-ALLPURPOSE-btn$/i, '')
  } else if (/-undefined-btn$/i.test(idBody)) {
    idBody = idBody.replace(/-undefined-btn$/i, '')
  } else if (/-btn$/i.test(idBody)) {
    idBody = idBody.replace(/-btn$/i, '')
  }
  idBody = idBody.trim()
  if (!idBody || idBody === '.*') {
    return ''
  }
  return idBody
}

/**
 * 将 | 分隔的 fodder_task_id_list 解析为去重、去空、去 .* 的数组
 */
function parseConfiguredIds (idListStr) {
  if (!idListStr || typeof idListStr !== 'string') {
    return []
  }
  var parts = idListStr.split('|')
  var result = []
  var seen = {}
  for (var i = 0; i < parts.length; i++) {
    var item = (parts[i] || '').trim()
    if (!item || item === '.*') {
      continue
    }
    if (!seen[item]) {
      seen[item] = true
      result.push(item)
    }
  }
  return result
}

/**
 * 检查规范化后的按钮 ID 是否命中 6 类系统内置专用任务
 */
function matchBuiltinTask (rawId) {
  var idBody = stripPackageIdPrefix(rawId)
  if (!idBody) {
    return null
  }
  for (var i = 0; i < _fodderBuiltinTaskRules.length; i++) {
    var rule = _fodderBuiltinTaskRules[i]
    if (rule.regex.test(idBody)) {
      return rule
    }
  }
  return null
}

/**
 * 判定单个片段是否命中原始按钮 ID（对齐 core/FodderCollector.js:530 的 .*(fragment).*-btn$ 规则）
 */
function isFragmentMatchRawId (fragment, shortId, idBody) {
  if (!fragment || fragment === '.*') {
    return false
  }
  if (fragment === shortId) {
    return true
  }
  if (idBody) {
    try {
      var re = new RegExp('.*(' + fragment + ').*-btn$')
      if (re.test(idBody)) {
        return true
      }
    } catch (e) {
      if (idBody.indexOf(fragment) > -1) {
        return true
      }
    }
  }
  return false
}

/**
 * 判定任务按钮分类：
 * - builtin: 系统内置专用任务（附带中文名称）
 * - configured: 已命中当前 fodder_task_id_list（含短前缀/正则片段命中）
 * - unconfigured: 未配置，可勾选添加
 */
function classifyTaskButton (rawId, configuredIds) {
  var idBody = stripPackageIdPrefix(rawId)
  var shortId = normalizeTaskId(rawId)
  var builtinRule = matchBuiltinTask(idBody)
  if (builtinRule) {
    return {
      rawId: idBody,
      shortId: shortId,
      category: 'builtin',
      builtinName: builtinRule.name
    }
  }
  var list = Array.isArray(configuredIds) ? configuredIds : parseConfiguredIds(configuredIds)
  for (var i = 0; i < list.length; i++) {
    if (isFragmentMatchRawId(list[i], shortId, idBody)) {
      return {
        rawId: idBody,
        shortId: shortId,
        category: 'configured',
        builtinName: ''
      }
    }
  }
  return {
    rawId: idBody,
    shortId: shortId,
    category: 'unconfigured',
    builtinName: ''
  }
}

/**
 * 合并现有 fodder_task_id_list 与新勾选的 shortId 列表：
 * - 过滤空项、纯空白、.* 与系统内置任务
 * - 去重（保留原顺序，新增项追加在末尾）
 * - 以 | 连接，无首尾或连续 |
 */
function mergeTaskIdList (existingStr, selectedShortIds) {
  var merged = parseConfiguredIds(existingStr)
  var seen = {}
  for (var i = 0; i < merged.length; i++) {
    seen[merged[i]] = true
  }
  if (Array.isArray(selectedShortIds)) {
    for (var j = 0; j < selectedShortIds.length; j++) {
      var raw = selectedShortIds[j]
      if (!raw || typeof raw !== 'string') {
        continue
      }
      var normalized = normalizeTaskId(raw)
      if (!normalized || normalized === '.*') {
        continue
      }
      if (matchBuiltinTask(raw) || matchBuiltinTask(normalized + '-btn')) {
        continue
      }
      if (!seen[normalized]) {
        seen[normalized] = true
        merged.push(normalized)
      }
    }
  }
  return merged.join('|')
}

/**
 * 判断片段是否命中某个任务条目（与 classifyTaskButton 相同口径）
 */
function fragmentMatchesEntry (fragment, entry) {
  if (!fragment || fragment === '.*' || !entry) {
    return false
  }
  var shortId = entry.shortId || normalizeTaskId(entry.rawId || '')
  var idBody = stripPackageIdPrefix(entry.rawId || (shortId ? shortId + '-btn' : ''))
  return isFragmentMatchRawId(fragment, shortId, idBody)
}

/**
 * 同步弹窗多选结果到现有 fodder_task_id_list：
 * - 未在 entries 中出现的历史配置项原样保留
 * - 取消勾选的非内置任务：移除精确匹配片段，以及仅命中取消项（不命中任何已勾选非内置项）的正则片段；
 *   若某共享前缀同时命中取消项与已勾选非内置项，则保留该片段并记入 keptBySharedPattern
 * - 勾选的非内置任务：若保留后的片段集合尚无片段命中它，则追加其 shortId（去重、过滤空值与 .*）
 * - 勾选的系统内置任务跳过并记入 skippedBuiltins
 */
function syncTaskIdSelection (existingStr, entries, selectedIndices) {
  var existingParts = parseConfiguredIds(existingStr)
  var selectedSet = {}
  if (Array.isArray(selectedIndices)) {
    for (var s = 0; s < selectedIndices.length; s++) {
      selectedSet[selectedIndices[s]] = true
    }
  }

  var selectedNormal = []
  var unselectedNormal = []
  var skippedBuiltins = []
  var skippedBuiltinSeen = {}
  var selectedShortIdSet = {}
  var unselectedShortIdSet = {}

  if (Array.isArray(entries)) {
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i]
      if (!entry) {
        continue
      }
      var shortId = entry.shortId || normalizeTaskId(entry.rawId || '')
      var rawId = stripPackageIdPrefix(entry.rawId || (shortId ? shortId + '-btn' : ''))
      var isBuiltin = entry.category === 'builtin' || !!matchBuiltinTask(rawId)
      var isSelected = !!selectedSet[i]

      if (isBuiltin) {
        if (isSelected && shortId && !skippedBuiltinSeen[shortId]) {
          skippedBuiltinSeen[shortId] = true
          skippedBuiltins.push(shortId)
        }
        continue
      }

      if (!shortId || shortId === '.*') {
        continue
      }

      var normalizedEntry = {
        rawId: rawId,
        shortId: shortId,
        category: entry.category
      }
      if (isSelected) {
        selectedNormal.push(normalizedEntry)
        selectedShortIdSet[shortId] = true
      } else {
        unselectedNormal.push(normalizedEntry)
        unselectedShortIdSet[shortId] = true
      }
    }
  }

  var nextParts = []
  var removed = []
  var keptBySharedPattern = []
  var keptBySharedSeen = {}

  for (var p = 0; p < existingParts.length; p++) {
    var part = existingParts[p]
    // 1. 精确等于某个未勾选非内置项的 shortId（且不等于任何已勾选非内置项的 shortId）-> 直接移除
    if (unselectedShortIdSet[part] && !selectedShortIdSet[part]) {
      removed.push(part)
      continue
    }

    // 2. 检查是否命中至少一个未勾选非内置项
    var matchedUnselected = []
    for (var u = 0; u < unselectedNormal.length; u++) {
      if (fragmentMatchesEntry(part, unselectedNormal[u])) {
        matchedUnselected.push(unselectedNormal[u])
      }
    }

    if (matchedUnselected.length > 0) {
      var matchedSelected = false
      for (var k = 0; k < selectedNormal.length; k++) {
        if (fragmentMatchesEntry(part, selectedNormal[k])) {
          matchedSelected = true
          break
        }
      }
      if (!matchedSelected) {
        removed.push(part)
        continue
      }
      // 同时命中已勾选与未勾选任务：保留该共享前缀，记录受影响的未勾选项
      nextParts.push(part)
      for (var m = 0; m < matchedUnselected.length; m++) {
        var affectedId = matchedUnselected[m].shortId
        if (affectedId && !keptBySharedSeen[affectedId]) {
          keptBySharedSeen[affectedId] = true
          keptBySharedPattern.push(affectedId)
        }
      }
      continue
    }

    // 3. 未命中任何未勾选项的历史配置片段原样保留
    nextParts.push(part)
  }

  var added = []
  var nextPartSeen = {}
  for (var n = 0; n < nextParts.length; n++) {
    nextPartSeen[nextParts[n]] = true
  }

  for (var a = 0; a < selectedNormal.length; a++) {
    var target = selectedNormal[a]
    if (!target.shortId || target.shortId === '.*') {
      continue
    }
    var alreadyCovered = false
    for (var np = 0; np < nextParts.length; np++) {
      if (fragmentMatchesEntry(nextParts[np], target)) {
        alreadyCovered = true
        break
      }
    }
    if (!alreadyCovered && !nextPartSeen[target.shortId]) {
      nextPartSeen[target.shortId] = true
      nextParts.push(target.shortId)
      added.push(target.shortId)
    }
  }

  return {
    merged: nextParts.join('|'),
    added: added,
    removed: removed,
    keptBySharedPattern: keptBySharedPattern,
    skippedBuiltins: skippedBuiltins
  }
}

function getBoundsMetrics (bd) {
  if (!bd) {
    return null
  }
  var left = typeof bd.left === 'number' ? bd.left : 0
  var top = typeof bd.top === 'number' ? bd.top : 0
  var right = typeof bd.right === 'number' ? bd.right : left
  var bottom = typeof bd.bottom === 'number' ? bd.bottom : top
  var cx = typeof bd.centerX === 'function' ? bd.centerX() : Math.floor((left + right) / 2)
  var cy = typeof bd.centerY === 'function' ? bd.centerY() : Math.floor((top + bottom) / 2)
  return { left: left, top: top, right: right, bottom: bottom, cx: cx, cy: cy }
}

/**
 * 同行 OCR 标题关联辅助函数：
 * 复用 core/FodderCollector.js:885-924 的行对齐思路：
 * 仅取位于按钮左侧（cx < btn.left 且 cx <= width * 0.78）且 |cy - btn.centerY| <= yTolerance 的 OCR 项，
 * 按 y 距离优先（同等接近时取上方主标题 / 左侧优先），无 OCR 项时保持原条目不报错。
 */
function attachOcrTitles (buttonItems, ocrItems, screenWidth, screenHeight) {
  if (!Array.isArray(buttonItems) || buttonItems.length === 0) {
    return buttonItems || []
  }
  if (!Array.isArray(ocrItems) || ocrItems.length === 0) {
    return buttonItems
  }
  var width = screenWidth || 1080
  var height = screenHeight || 2340
  var titleMaxX = Math.floor(width * 0.78)
  var yTolerance = Math.floor(height * 0.06)

  var normalizedOcr = []
  for (var i = 0; i < ocrItems.length; i++) {
    var o = ocrItems[i]
    if (!o) {
      continue
    }
    var txt = String(o.label || o.text || '').trim()
    var metrics = getBoundsMetrics(o.bounds)
    if (!txt || !metrics) {
      continue
    }
    normalizedOcr.push({ text: txt, metrics: metrics })
  }
  if (normalizedOcr.length === 0) {
    return buttonItems
  }

  for (var j = 0; j < buttonItems.length; j++) {
    var btn = buttonItems[j]
    if (!btn) {
      continue
    }
    var btnMetrics = getBoundsMetrics(btn.bounds)
    if (!btnMetrics) {
      continue
    }
    var candidates = []
    for (var k = 0; k < normalizedOcr.length; k++) {
      var item = normalizedOcr[k]
      var m = item.metrics
      if (m.cx >= btnMetrics.left || m.cx > titleMaxX) {
        continue
      }
      var distY = Math.abs(m.cy - btnMetrics.cy)
      if (distY <= yTolerance) {
        candidates.push({
          text: item.text,
          distY: distY,
          top: m.top,
          left: m.left,
          cy: m.cy
        })
      }
    }
    if (candidates.length === 0) {
      continue
    }
    // 按 y 距离优先；若同一行拆成多块（|cy差| <= 18px），按 x 从左到右拼接
    candidates.sort(function (a, b) {
      if (a.distY !== b.distY) {
        return a.distY - b.distY
      }
      return a.left - b.left
    })
    var primary = candidates[0]
    var sameLine = [primary]
    for (var c = 1; c < candidates.length; c++) {
      if (Math.abs(candidates[c].cy - primary.cy) <= 18) {
        sameLine.push(candidates[c])
      }
    }
    sameLine.sort(function (a, b) {
      return a.left - b.left
    })
    var titleParts = []
    for (var s = 0; s < sameLine.length; s++) {
      titleParts.push(sameLine[s].text)
    }
    var joinedTitle = titleParts.join(' ').trim()
    if (joinedTitle) {
      btn.ocrTitle = joinedTitle
    }
  }
  return buttonItems
}

/**
 * 为当前屏可见按钮列表生成轻量布局签名（shortId:top:bottom 拼接），
 * 用于检测界面滑动/变动并做去抖稳定判定。
 */
function buildLayoutSignature (items) {
  if (!Array.isArray(items) || items.length === 0) {
    return ''
  }
  var parts = []
  for (var i = 0; i < items.length; i++) {
    var item = items[i]
    if (!item || !item.shortId) {
      continue
    }
    var bd = item.bounds || {}
    var top = typeof bd.top === 'number' ? bd.top : 0
    var bottom = typeof bd.bottom === 'number' ? bd.bottom : 0
    parts.push(item.shortId + ':' + top + ':' + bottom)
  }
  return parts.join('|')
}

module.exports = {
  BUILTIN_TASK_RULES: _fodderBuiltinTaskRules,
  stripPackageIdPrefix: stripPackageIdPrefix,
  normalizeTaskId: normalizeTaskId,
  parseConfiguredIds: parseConfiguredIds,
  matchBuiltinTask: matchBuiltinTask,
  classifyTaskButton: classifyTaskButton,
  mergeTaskIdList: mergeTaskIdList,
  syncTaskIdSelection: syncTaskIdSelection,
  attachOcrTitles: attachOcrTitles,
  buildLayoutSignature: buildLayoutSignature
}
