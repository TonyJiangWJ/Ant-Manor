/*
 * 领饲料任务ID提取工具（独立悬浮窗脚本）
 * 1. 全屏穿透实时绘制当前可见 `.*-btn$` 任务按钮边框与规范化 ID 标签，区分：
 *    - 系统内置（蓝 [内置·名称]）
 *    - 已配置（绿 [已配]）
 *    - 未配置（橙 [未配]）
 * 2. 随领饲料弹窗滑动动态刷新绘制，离开弹窗或无匹配控件自动清屏，并累计会话内发现的任务。
 * 3. 提供悬浮控制面板（提取ID / 暂停标注 / 清空累计 / 退出脚本），支持多选勾选并直接写入
 *    fodder.fodder_task_id_list 或复制到剪贴板，写入后即时刷新内存已配置列表与画布标注。
 */

// 杀死当前同名脚本，防止重复实例叠加悬浮窗
;(() => {
  let g = engines.myEngine()
  let e = engines.all()
  let n = e.length
  let r = g.getSource() + ''
  if (n > 1) {
    e.forEach(engine => {
      let src = engine.getSource() + ''
      if (g.id !== engine.id && src == r) {
        engine.forceStop()
      }
    })
  }
})()

importClass(android.graphics.Paint)
importClass(android.graphics.RectF)
importClass(android.graphics.Typeface)
importClass(android.graphics.PorterDuff)

let { config, default_config, storage_name } = require('../config.js')(runtime, global)
let _fodderExtractorRequire = require('../lib/SingletonRequirer.js')(runtime, global)
let _fodderCommonFunctions = _fodderExtractorRequire('CommonFunction')
let _fodderQueueDispatcher = _fodderExtractorRequire('RunningQueueDispatcher')
let _fodderProcessShare = _fodderExtractorRequire('ProcessShare')
let _fodderLocalOcr = require('../lib/LocalOcrUtil.js')
let _fodderTaskIdHelper = require('../lib/FodderTaskIdHelper.js')
let _fodderSimpleFloatyButton = require('../lib/FloatyButtonSimple.js')
let _fodderResourceMonitor = require('../lib/ResourceMonitor.js')(runtime, global)

_fodderQueueDispatcher.addRunningTask()
if (!_fodderCommonFunctions.ensureAccessibilityEnabled()) {
  toastLog('无障碍权限未开启，无法扫描任务按钮ID')
  _fodderQueueDispatcher.removeRunningTask()
  exit()
}

let _fodderDeviceWidth = config.device_width || device.width || 1080
let _fodderDeviceHeight = config.device_height || device.height || 2340
let _fodderBangOffset = Number(config.bang_offset || 0)

let _fodderStopped = false
let _fodderPaused = false
let _fodderTempHidden = false
let _fodderScreenCaptureReady = false
let _fodderScreenCaptureAsked = false
let _fodderConfiguredIds = _fodderTaskIdHelper.parseConfiguredIds(
  (config.fodder_config && config.fodder_config.fodder_task_id_list) || ''
)
// 本次会话累计发现的任务（key: shortId）
let _fodderDiscoveredMap = {}
let _fodderDiscoveredSeq = 0
// 当前屏待绘制列表
let _fodderDrawItems = []
// 界面变动刷新去抖状态
let _fodderRefreshing = false
let _fodderLastSignature = ''
let _fodderLastChangeTime = 0
let _fodderStableCount = 0
let _fodderLastPopupTop = Math.floor(_fodderDeviceHeight * 0.32)
let _fodderScanIntervalMs = 250
let _fodderStableDebounceMs = 320
let _fodderBrowseOnlyTip = '提示：自定义ID仅支持浏览类任务，需要二次操作的不支持'

let _fodderCanvasWindow = null
let _fodderControlPanel = null
let _fodderScanThread = null
let _fodderRenewalTimer = null

let _fodderCategoryStyle = {
  builtin: { rgb: [33, 150, 243], labelPrefix: '内置' },
  configured: { rgb: [76, 175, 80], labelPrefix: '已配' },
  unconfigured: { rgb: [255, 152, 0], labelPrefix: '未配' }
}

function _fodderRefreshConfiguredIds () {
  // 每次刷新前都从持久化存储重读最新值，避免配置页手动增删后悬浮窗仍持有旧快照
  try {
    if (default_config && default_config.fodder_config && typeof config.convertDefaultData === 'function') {
      config.fodder_config = config.convertDefaultData(default_config.fodder_config, storage_name + '_fodder')
    } else if (storage_name) {
      let st = storages.create(storage_name + '_fodder')
      let latest = st.get('fodder_task_id_list')
      if (typeof latest !== 'undefined' && config.fodder_config) {
        config.fodder_config.fodder_task_id_list = latest
      }
    }
  } catch (e) {}
  let rawStr = (config.fodder_config && config.fodder_config.fodder_task_id_list) || ''
  _fodderConfiguredIds = _fodderTaskIdHelper.parseConfiguredIds(rawStr)
  Object.keys(_fodderDiscoveredMap).forEach(function (shortId) {
    let entry = _fodderDiscoveredMap[shortId]
    if (!entry) {
      return
    }
    let classified = _fodderTaskIdHelper.classifyTaskButton(entry.rawId, _fodderConfiguredIds)
    entry.category = classified.category
    entry.builtinName = classified.builtinName
  })
}

function _fodderExtractWidgetText (widget) {
  if (!widget) {
    return ''
  }
  try {
    let txt = widget.text()
    if (txt && String(txt).trim()) {
      return String(txt).trim()
    }
  } catch (e) {}
  try {
    let desc = widget.desc()
    if (desc && String(desc).trim()) {
      return String(desc).trim()
    }
  } catch (e) {}
  return ''
}

function _fodderDetectPopupInfo () {
  try {
    let closeBtn = descMatches('.*关闭饲料任务弹窗.*').findOne(100)
    if (closeBtn) {
      let cb = closeBtn.bounds()
      if (cb && cb.bottom > 0 && cb.bottom < _fodderDeviceHeight * 0.6) {
        return { found: true, top: cb.bottom }
      }
      return { found: true, top: Math.floor(_fodderDeviceHeight * 0.32) }
    }
  } catch (e) {}
  return { found: false, top: Math.floor(_fodderDeviceHeight * 0.32) }
}

function _fodderUpsertDiscoveredEntry (item, uiOrder) {
  let existing = _fodderDiscoveredMap[item.shortId]
  if (existing) {
    existing.rawId = item.rawId
    existing.category = item.category
    existing.builtinName = item.builtinName
    if (item.btnText) {
      existing.btnText = item.btnText
    }
    if (item.bounds) {
      existing.lastBounds = item.bounds
    }
    if (typeof uiOrder === 'number') {
      existing.uiOrder = uiOrder
    }
  } else {
    _fodderDiscoveredMap[item.shortId] = {
      rawId: item.rawId,
      shortId: item.shortId,
      category: item.category,
      builtinName: item.builtinName,
      btnText: item.btnText,
      ocrTitle: '',
      lastBounds: item.bounds || null,
      uiOrder: typeof uiOrder === 'number' ? uiOrder : undefined,
      discoveredSeq: ++_fodderDiscoveredSeq
    }
  }
}

function _fodderScanVisibleTaskButtons () {
  let nodes = []
  try {
    // 清理无障碍节点缓存，确保领饲料列表滑动后坐标与 ID 实时更新
    if (typeof auto !== 'undefined' && auto && typeof auto.clearCache === 'function') {
      auto.clearCache()
    }
    nodes = idMatches('.*-btn$').find() || []
  } catch (e) {
    console.verbose('扫描任务按钮异常: ' + e)
    return []
  }
  let popupInfo = _fodderDetectPopupInfo()
  let popupTop = popupInfo.top
  _fodderLastPopupTop = popupTop

  let parsedEntries = []
  let items = []
  let visibleIndices = []

  for (let i = 0; i < nodes.length; i++) {
    let node = nodes[i]
    if (!node) {
      continue
    }
    let rawId = ''
    let bd = null
    let isVisibleToUser = false
    try {
      rawId = node.id() || ''
      bd = node.bounds()
      isVisibleToUser = !!node.visibleToUser()
    } catch (e) {
      continue
    }
    if (!rawId) {
      continue
    }
    let classified = _fodderTaskIdHelper.classifyTaskButton(rawId, _fodderConfiguredIds)
    if (!classified.shortId) {
      continue
    }
    let btnText = _fodderExtractWidgetText(node)
    let boundsObj = null
    let inViewport = false
    if (bd) {
      let w = bd.right - bd.left
      let h = bd.bottom - bd.top
      boundsObj = {
        left: bd.left,
        top: bd.top,
        right: bd.right,
        bottom: bd.bottom,
        centerX: function () { return Math.floor((bd.left + bd.right) / 2) },
        centerY: function () { return Math.floor((bd.top + bd.bottom) / 2) }
      }
      if (
        isVisibleToUser &&
        w >= 10 &&
        h >= 10 &&
        bd.right > 0 &&
        bd.bottom > 0 &&
        bd.left < _fodderDeviceWidth &&
        bd.top < _fodderDeviceHeight &&
        bd.bottom > popupTop &&
        bd.top >= popupTop - 16
      ) {
        inViewport = true
      }
    }
    let item = {
      rawId: classified.rawId,
      shortId: classified.shortId,
      category: classified.category,
      builtinName: classified.builtinName,
      btnText: btnText,
      bounds: boundsObj,
      ocrTitle: ''
    }
    let orderIdx = parsedEntries.length
    parsedEntries.push({
      item: item,
      uiOrder: orderIdx,
      inViewport: inViewport
    })
    if (inViewport) {
      items.push(item)
      visibleIndices.push(orderIdx)
    }
  }

  // 仅当当前页存在有效可见领饲料任务按钮或领饲料弹窗关闭按钮时，才记录完整列表顺序，
  // 避免把支付宝其他页面的 .*-btn$ 按钮混入领饲料任务列表
  if (items.length > 0 || popupInfo.found) {
    // 对当前屏可见按钮按 bounds.top 升序微调它们的 uiOrder，确保与屏幕从上到下 100% 一致
    if (visibleIndices.length > 1) {
      let sortedVisible = visibleIndices.map(function (idx) {
        return parsedEntries[idx]
      }).sort(function (a, b) {
        let ta = a.item.bounds ? a.item.bounds.top : 0
        let tb = b.item.bounds ? b.item.bounds.top : 0
        if (ta !== tb) {
          return ta - tb
        }
        return a.uiOrder - b.uiOrder
      })
      for (let v = 0; v < visibleIndices.length; v++) {
        sortedVisible[v].uiOrder = visibleIndices[v]
      }
    }

    for (let j = 0; j < parsedEntries.length; j++) {
      let rec = parsedEntries[j]
      _fodderUpsertDiscoveredEntry(rec.item, rec.uiOrder)
    }
  }

  // 返回给画布的当前屏可见按钮也按 bounds.top 升序稳定排序
  items.sort(function (a, b) {
    let ta = a.bounds ? a.bounds.top : 0
    let tb = b.bounds ? b.bounds.top : 0
    return ta - tb
  })
  return items
}

function _fodderBuildTagText (item) {
  if (item.category === 'builtin') {
    return '[内置·' + (item.builtinName || '系统') + '] ' + item.shortId
  }
  if (item.category === 'configured') {
    return '[已配] ' + item.shortId
  }
  return '[未配] ' + item.shortId
}

function _fodderInitCanvasWindow () {
  _fodderCanvasWindow = floaty.rawWindow('<canvas id="canvas" w="*" h="*" />')
  _fodderCanvasWindow.setSize(_fodderDeviceWidth, _fodderDeviceHeight)
  _fodderCanvasWindow.setPosition(0, 0)
  _fodderCanvasWindow.setTouchable(false)

  let rectPaint = new Paint()
  rectPaint.setAntiAlias(true)
  rectPaint.setStyle(Paint.Style.STROKE)
  rectPaint.setStrokeWidth(4)

  let bgPaint = new Paint()
  bgPaint.setAntiAlias(true)
  bgPaint.setStyle(Paint.Style.FILL)

  let textPaint = new Paint()
  textPaint.setAntiAlias(true)
  textPaint.setStyle(Paint.Style.FILL)
  textPaint.setTextSize(28)
  textPaint.setTypeface(Typeface.DEFAULT_BOLD)

  let tipTextPaint = new Paint()
  tipTextPaint.setAntiAlias(true)
  tipTextPaint.setStyle(Paint.Style.FILL)
  tipTextPaint.setTextSize(26)
  tipTextPaint.setTypeface(Typeface.DEFAULT_BOLD)

  let refreshTextPaint = new Paint()
  refreshTextPaint.setAntiAlias(true)
  refreshTextPaint.setStyle(Paint.Style.FILL)
  refreshTextPaint.setTextSize(32)
  refreshTextPaint.setTypeface(Typeface.DEFAULT_BOLD)

  function drawCenterCapsule (canvas, msg, centerY, borderRgb, textRgb, paintToUse) {
    let tw = paintToUse.measureText(msg)
    let fm = paintToUse.getFontMetrics()
    let th = fm.descent - fm.ascent
    let padX = 24
    let padY = 12
    let pillW = Math.min(_fodderDeviceWidth - 32, tw + padX * 2)
    let pillH = th + padY * 2
    let pillLeft = Math.max(16, Math.floor((_fodderDeviceWidth - pillW) / 2))
    let pillTop = Math.max(16, Math.min(_fodderDeviceHeight - pillH - 16, Math.floor(centerY - pillH / 2)))
    let pillRect = new RectF(pillLeft, pillTop, pillLeft + pillW, pillTop + pillH)

    bgPaint.setARGB(225, 20, 24, 34)
    canvas.drawRoundRect(pillRect, 20, 20, bgPaint)

    rectPaint.setARGB(255, borderRgb[0], borderRgb[1], borderRgb[2])
    rectPaint.setStrokeWidth(3)
    canvas.drawRoundRect(pillRect, 20, 20, rectPaint)
    rectPaint.setStrokeWidth(4)

    paintToUse.setARGB(255, textRgb[0], textRgb[1], textRgb[2])
    let textX = pillLeft + Math.max(12, Math.floor((pillW - tw) / 2))
    let baselineY = pillTop + padY - fm.ascent
    canvas.drawText(msg, textX, baselineY, paintToUse)
  }

  _fodderCanvasWindow.canvas.on('draw', function (canvas) {
    try {
      canvas.drawColor(0x00000000, PorterDuff.Mode.CLEAR)
      if (_fodderStopped || _fodderPaused || _fodderTempHidden) {
        return
      }
      if (_fodderRefreshing) {
        // 界面变动刷新中：隐藏旧标注，在弹窗中上部醒目展示刷新中胶囊提示
        let refreshCenterY = Math.max(
          Math.floor(_fodderDeviceHeight * 0.28),
          Math.min(Math.floor(_fodderDeviceHeight * 0.52), _fodderLastPopupTop + _fodderBangOffset + 110)
        )
        drawCenterCapsule(
          canvas,
          '⟳ 界面变动，刷新标注中...',
          refreshCenterY,
          [0, 229, 255],
          [255, 213, 79],
          refreshTextPaint
        )
        return
      }
      let list = _fodderDrawItems
      if (!list || list.length === 0) {
        return
      }
      // 在弹窗顶部区域绘制紧凑提示条，明确自定义ID仅支持浏览类任务
      let tipCenterY = Math.max(48, _fodderLastPopupTop + _fodderBangOffset - 36)
      drawCenterCapsule(
        canvas,
        _fodderBrowseOnlyTip,
        tipCenterY,
        [255, 193, 7],
        [255, 243, 205],
        tipTextPaint
      )
      for (let i = 0; i < list.length; i++) {
        let item = list[i]
        if (!item || !item.bounds) {
          continue
        }
        let style = _fodderCategoryStyle[item.category] || _fodderCategoryStyle.unconfigured
        let rgb = style.rgb || [255, 152, 0]
        let left = item.bounds.left
        let top = item.bounds.top + _fodderBangOffset
        let right = item.bounds.right
        let bottom = item.bounds.bottom + _fodderBangOffset

        // 1. 绘制按钮高亮边框（统一使用 setARGB 避免 Android 高版本 Paint.setColor(long) 重载歧义）
        rectPaint.setARGB(255, rgb[0], rgb[1], rgb[2])
        canvas.drawRoundRect(new RectF(left, top, right, bottom), 10, 10, rectPaint)

        // 2. 绘制规范化 ID 胶囊标签（深色半透明圆角底 + 清晰高对比文字）
        let tagText = _fodderBuildTagText(item)
        let textWidth = textPaint.measureText(tagText)
        let fontMetrics = textPaint.getFontMetrics()
        let textHeight = fontMetrics.descent - fontMetrics.ascent
        let padX = 12
        let padY = 6
        let pillWidth = textWidth + padX * 2
        let pillHeight = textHeight + padY * 2

        // 默认贴在按钮上方右对齐（若靠左/右溢出则贴齐屏幕边界；若顶部空间不足则放按钮下方）
        let pillLeft = right - pillWidth
        if (pillLeft < 8) {
          pillLeft = 8
        }
        if (pillLeft + pillWidth > _fodderDeviceWidth - 8) {
          pillLeft = Math.max(8, _fodderDeviceWidth - 8 - pillWidth)
        }
        let pillTop = top - pillHeight - 4
        if (pillTop < 8) {
          pillTop = bottom + 4
        }
        let pillRect = new RectF(pillLeft, pillTop, pillLeft + pillWidth, pillTop + pillHeight)

        // 深色半透明底色
        bgPaint.setARGB(215, 22, 26, 34)
        canvas.drawRoundRect(pillRect, 12, 12, bgPaint)

        // 与分类色一致的细描边
        rectPaint.setStrokeWidth(2)
        canvas.drawRoundRect(pillRect, 12, 12, rectPaint)
        rectPaint.setStrokeWidth(4)

        // 清晰白色文字
        textPaint.setARGB(255, 255, 255, 255)
        let baselineY = pillTop + padY - fontMetrics.ascent
        canvas.drawText(tagText, pillLeft + padX, baselineY, textPaint)
      }
    } catch (drawErr) {
      console.error('领饲料任务ID画布绘制异常: ' + drawErr)
    }
  })
}

function _fodderTriggerCanvasRedraw () {
  if (!_fodderCanvasWindow || !_fodderCanvasWindow.canvas) {
    return
  }
  ui.run(function () {
    try {
      if (_fodderCanvasWindow && _fodderCanvasWindow.canvas) {
        _fodderCanvasWindow.canvas.invalidate()
      }
    } catch (e) {}
  })
}

function _fodderTryAttachOcrTitles (currentItems) {
  if (!_fodderLocalOcr || !_fodderLocalOcr.enabled) {
    return
  }
  if (!currentItems || currentItems.length === 0) {
    return
  }
  if (!_fodderScreenCaptureReady) {
    if (_fodderScreenCaptureAsked) {
      return
    }
    _fodderScreenCaptureAsked = true
    try {
      _fodderScreenCaptureReady = !!requestScreenCapture(false)
    } catch (e) {
      console.verbose('请求截图权限失败，降级为纯控件模式: ' + e)
      _fodderScreenCaptureReady = false
    }
    if (!_fodderScreenCaptureReady) {
      return
    }
  }

  let screenImg = null
  _fodderTempHidden = true
  _fodderTriggerCanvasRedraw()
  try {
    sleep(160)
    screenImg = captureScreen()
    if (!screenImg) {
      return
    }
    let ocrItems = _fodderLocalOcr.recognizeWithBounds(screenImg, null) || []
    _fodderTaskIdHelper.attachOcrTitles(currentItems, ocrItems, _fodderDeviceWidth, _fodderDeviceHeight)
    for (let i = 0; i < currentItems.length; i++) {
      let item = currentItems[i]
      if (item && item.ocrTitle && _fodderDiscoveredMap[item.shortId]) {
        _fodderDiscoveredMap[item.shortId].ocrTitle = item.ocrTitle
      }
    }
  } catch (e) {
    console.verbose('本地 OCR 标题关联失败，已静默降级: ' + e)
  } finally {
    _fodderTempHidden = false
    _fodderTriggerCanvasRedraw()
    if (screenImg) {
      try {
        screenImg.recycle()
      } catch (e) {}
    }
  }
}

function _fodderSortEntriesForDialog (entries) {
  return entries.slice().sort(function (a, b) {
    let hasOrderA = typeof a.uiOrder === 'number'
    let hasOrderB = typeof b.uiOrder === 'number'
    if (hasOrderA && hasOrderB && a.uiOrder !== b.uiOrder) {
      return a.uiOrder - b.uiOrder
    }
    if (hasOrderA !== hasOrderB) {
      return hasOrderA ? -1 : 1
    }
    let topA = a.lastBounds && typeof a.lastBounds.top === 'number' ? a.lastBounds.top : Number.MAX_SAFE_INTEGER
    let topB = b.lastBounds && typeof b.lastBounds.top === 'number' ? b.lastBounds.top : Number.MAX_SAFE_INTEGER
    if (topA !== topB) {
      return topA - topB
    }
    let seqA = typeof a.discoveredSeq === 'number' ? a.discoveredSeq : Number.MAX_SAFE_INTEGER
    let seqB = typeof b.discoveredSeq === 'number' ? b.discoveredSeq : Number.MAX_SAFE_INTEGER
    if (seqA !== seqB) {
      return seqA - seqB
    }
    return String(a.shortId || '').localeCompare(String(b.shortId || ''))
  })
}

function _fodderFormatDialogItemLabel (entry) {
  let prefix = ''
  if (entry.category === 'builtin') {
    prefix = '[系统内置·' + (entry.builtinName || '专用') + '，无需添加] '
  } else if (entry.category === 'configured') {
    prefix = '[已配置] '
  } else {
    prefix = '[未配置] '
  }
  let parts = [prefix + entry.shortId]
  if (entry.btnText) {
    parts.push('(' + entry.btnText + ')')
  }
  if (entry.ocrTitle) {
    parts.push('· ' + entry.ocrTitle)
  }
  return parts.join(' ')
}

function _fodderGetDialogSelectedIndices (dialog, fallbackIndices) {
  try {
    if (dialog && typeof dialog.getSelectedIndices === 'function') {
      let raw = dialog.getSelectedIndices()
      if (raw && raw.length !== undefined) {
        let arr = []
        for (let i = 0; i < raw.length; i++) {
          arr.push(parseInt(raw[i], 10))
        }
        return arr
      }
    }
  } catch (e) {}
  return fallbackIndices || []
}

function _fodderHandleWriteConfig (entries, indices) {
  threads.start(function () {
    _fodderRefreshConfiguredIds()
    let existingStr = (config.fodder_config && config.fodder_config.fodder_task_id_list) || ''
    let res = _fodderTaskIdHelper.syncTaskIdSelection(existingStr, entries, indices || [])
    if (res.added.length === 0 && res.removed.length === 0) {
      if (res.skippedBuiltins.length > 0 && res.keptBySharedPattern.length > 0) {
        toastLog('所选内置任务无需写入；另有 ' + res.keptBySharedPattern.length + ' 项受共享短前缀影响，请在配置页手动调整')
      } else if (res.skippedBuiltins.length > 0) {
        toastLog('所选均为系统内置任务，无需写入配置')
      } else if (res.keptBySharedPattern.length > 0) {
        toastLog('取消项由共享短前缀匹配（' + res.keptBySharedPattern.join('、') + '），为防误删已保留，请在配置页手动调整')
      } else {
        toastLog('配置无变化')
      }
      return
    }
    try {
      config.overwrite('fodder.fodder_task_id_list', res.merged)
      try {
        _fodderProcessShare.setBufferSize(2048 * 1024).postInfo(JSON.stringify({
          fodder_config: true,
          fodder_task_id_list: res.merged
        }), '.configShare')
      } catch (e) {}
      _fodderRefreshConfiguredIds()
      let freshItems = _fodderScanVisibleTaskButtons()
      _fodderRefreshing = false
      _fodderLastSignature = _fodderTaskIdHelper.buildLayoutSignature(freshItems)
      _fodderStableCount = 2
      _fodderDrawItems = freshItems
      _fodderTriggerCanvasRedraw()
      let msg = '配置已更新：新增 ' + res.added.length + ' 项，移除 ' + res.removed.length + ' 项（共 ' + _fodderConfiguredIds.length + ' 项）'
      let extras = []
      if (res.skippedBuiltins.length > 0) {
        extras.push('跳过 ' + res.skippedBuiltins.length + ' 个系统内置任务')
      }
      if (res.keptBySharedPattern.length > 0) {
        extras.push(res.keptBySharedPattern.length + ' 项因共享短前缀保留，需在配置页手动调整')
      }
      if (extras.length > 0) {
        msg += '（' + extras.join('；') + '）'
      }
      toastLog(msg)
    } catch (e) {
      toastLog('写入配置失败: ' + e)
    }
  })
}

function _fodderHandleCopySelected (entries, indices) {
  let chosen = []
  for (let i = 0; i < indices.length; i++) {
    let entry = entries[indices[i]]
    if (entry && entry.shortId) {
      chosen.push(entry.shortId)
    }
  }
  if (chosen.length === 0) {
    toastLog('未勾选任何任务ID')
    return
  }
  let clipText = chosen.join('|')
  setClip(clipText)
  toastLog('已复制 ' + chosen.length + ' 个任务ID：' + clipText)
}

function _fodderOpenExtractDialog () {
  _fodderRefreshConfiguredIds()
  let currentItems = _fodderScanVisibleTaskButtons()
  _fodderRefreshing = false
  _fodderLastSignature = _fodderTaskIdHelper.buildLayoutSignature(currentItems)
  _fodderStableCount = 2
  _fodderDrawItems = currentItems
  _fodderTriggerCanvasRedraw()

  // 按需可选执行一次本地 OCR 标题关联（失败自动静默降级）
  _fodderTryAttachOcrTitles(currentItems)

  let allKeys = Object.keys(_fodderDiscoveredMap)
  if (allKeys.length === 0) {
    toastLog('暂未发现任务按钮ID，请先打开支付宝领饲料弹窗并滑动列表')
    return
  }

  let entries = _fodderSortEntriesForDialog(allKeys.map(function (k) {
    return _fodderDiscoveredMap[k]
  }))
  let labels = entries.map(_fodderFormatDialogItemLabel)

  // 默认勾选所有“已配置”项，便于用户直观看到哪些在配置中；未配置项由用户按需勾选，系统内置不勾选
  let defaultSelectedIndices = []
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].category === 'configured') {
      defaultSelectedIndices.push(i)
    }
  }

  // MaterialDialog 的 itemsCallbackMultiChoice 仅在点击 positive 时触发 multi_choice，
  // 因此将写入配置挂在 multi_choice（确保拿到最新勾选），neutral 直接读取 dialog.getSelectedIndices()
  let selectedIndices = defaultSelectedIndices.slice()
  let handledByMultiChoice = false
  let setControlPanelVisible = function (visible) {
    try {
      if (_fodderControlPanel && _fodderControlPanel.window && _fodderControlPanel.window.setSize) {
        if (visible) {
          _fodderControlPanel.window.setSize(-2, -2)
        } else {
          _fodderControlPanel.window.setSize(0, 0)
        }
      }
    } catch (e) {}
  }
  ui.run(function () {
    setControlPanelVisible(false)
    let dlg = dialogs.build({
      title: '领饲料任务ID提取（共' + entries.length + '项，仅支持浏览类，二次操作不支持）',
      items: labels,
      itemsSelectMode: 'multi',
      itemsSelectedIndex: defaultSelectedIndices,
      positive: '写入配置',
      neutral: '复制选中',
      negative: '取消',
      cancelable: true
    }).on('multi_choice', function (indices) {
      handledByMultiChoice = true
      selectedIndices = indices || []
      _fodderHandleWriteConfig(entries, selectedIndices)
    }).on('positive', function (dialog) {
      if (handledByMultiChoice) {
        return
      }
      let latest = _fodderGetDialogSelectedIndices(dialog, selectedIndices)
      _fodderHandleWriteConfig(entries, latest)
    }).on('neutral', function (dialog) {
      let latest = _fodderGetDialogSelectedIndices(dialog, selectedIndices)
      _fodderHandleCopySelected(entries, latest)
    }).on('dismiss', function () {
      setControlPanelVisible(true)
    })
    dlg.show()
  })
}

function _fodderCleanup () {
  if (_fodderStopped) {
    return
  }
  _fodderStopped = true
  if (_fodderRenewalTimer) {
    try {
      clearInterval(_fodderRenewalTimer)
    } catch (e) {}
    _fodderRenewalTimer = null
  }
  if (_fodderScanThread) {
    try {
      _fodderScanThread.interrupt()
    } catch (e) {}
    _fodderScanThread = null
  }
  ui.run(function () {
    try {
      if (_fodderCanvasWindow) {
        if (_fodderCanvasWindow.canvas) {
          _fodderCanvasWindow.canvas.removeAllListeners()
        }
        _fodderCanvasWindow.close()
        _fodderCanvasWindow = null
      }
    } catch (e) {}
    try {
      if (_fodderControlPanel && _fodderControlPanel.window) {
        _fodderControlPanel.window.close()
      }
    } catch (e) {}
  })
  _fodderQueueDispatcher.removeRunningTask()
}

_fodderCommonFunctions.registerOnEngineRemoved(function () {
  _fodderCleanup()
})

_fodderRenewalTimer = setInterval(function () {
  _fodderQueueDispatcher.renewalRunningTask()
}, 30000)

_fodderInitCanvasWindow()

_fodderControlPanel = new _fodderSimpleFloatyButton('FodderTaskIdExtractor', [
  {
    id: 'extract',
    color: '#2196F3',
    rippleColor: '#1976D2',
    text: '提取ID',
    onClick: function () {
      _fodderOpenExtractDialog()
    }
  },
  {
    id: 'togglePause',
    color: '#4CAF50',
    rippleColor: '#388E3C',
    text: '暂停标注',
    alwaysClickable: true,
    onClick: function () {
      _fodderPaused = !_fodderPaused
      if (_fodderPaused) {
        _fodderRefreshing = false
        _fodderLastSignature = ''
        _fodderStableCount = 0
        _fodderDrawItems = []
        _fodderTriggerCanvasRedraw()
        _fodderControlPanel.changeButtonText('togglePause', '恢复标注')
        toastLog('已暂停实时标注')
      } else {
        _fodderRefreshing = false
        _fodderLastSignature = ''
        _fodderStableCount = 0
        _fodderControlPanel.changeButtonText('togglePause', '暂停标注')
        toastLog('已恢复实时标注')
      }
    }
  },
  {
    id: 'clearCache',
    color: '#FF9800',
    rippleColor: '#F57C00',
    text: '清空累计',
    alwaysClickable: true,
    onClick: function () {
      _fodderDiscoveredMap = {}
      _fodderDiscoveredSeq = 0
      let fresh = _fodderPaused ? [] : _fodderScanVisibleTaskButtons()
      _fodderRefreshing = false
      _fodderLastSignature = _fodderTaskIdHelper.buildLayoutSignature(fresh)
      _fodderStableCount = fresh.length > 0 ? 2 : 0
      _fodderDrawItems = fresh
      _fodderTriggerCanvasRedraw()
      toastLog('已清空会话累计任务记录')
    }
  }
], function (btns) {
  return `<horizontal>
    <vertical padding="2">
      <text id="browseOnlyTip" text="仅支持浏览类任务&#10;二次操作不支持" textSize="9sp" textColor="#FFF3CD" bg="#CC1E2430" padding="4 2 4 2" gravity="center" marginBottom="3" />
   ${btns.map(function (btn) {
    return `<vertical padding="1" id="${btn.id}_container"><button id="${btn.id}" text="${btn.text}" textSize="${btn.textSize ? btn.textSize : 12}sp" w="*" h="30" marginTop="4" marginBottom="4" /></vertical>`
  }).join('\n')
  }</vertical>
  </horizontal>`
}, function () {
  _fodderCleanup()
  exit()
})
ui.run(function () {
  try {
    if (_fodderControlPanel && _fodderControlPanel.window) {
      _fodderControlPanel.window.setPosition(16, Math.floor(_fodderDeviceHeight * 0.14))
    }
  } catch (e) {}
})

_fodderScanThread = threads.start(function () {
  while (!_fodderStopped) {
    try {
      if (_fodderPaused || _fodderTempHidden) {
        if (_fodderDrawItems.length > 0 || _fodderRefreshing) {
          _fodderRefreshing = false
          _fodderLastSignature = ''
          _fodderStableCount = 0
          _fodderDrawItems = []
          _fodderTriggerCanvasRedraw()
        }
      } else {
        let items = _fodderScanVisibleTaskButtons()
        if (!items || items.length === 0) {
          // 已离开领饲料弹窗或无匹配控件：直接清屏并退出 refreshing 状态，不残留提示
          if (_fodderDrawItems.length > 0 || _fodderRefreshing || _fodderLastSignature !== '') {
            _fodderRefreshing = false
            _fodderLastSignature = ''
            _fodderStableCount = 0
            _fodderDrawItems = []
            _fodderTriggerCanvasRedraw()
          }
        } else {
          let sig = _fodderTaskIdHelper.buildLayoutSignature(items)
          let now = Date.now()
          if (sig !== _fodderLastSignature) {
            let hadPrevLayout = _fodderLastSignature !== '' || _fodderDrawItems.length > 0
            _fodderLastSignature = sig
            _fodderLastChangeTime = now
            _fodderStableCount = 1
            if (hadPrevLayout) {
              // 界面发生滑动/变动：立即清空旧标注并展示“刷新中”提示
              _fodderRefreshing = true
              _fodderDrawItems = []
              _fodderTriggerCanvasRedraw()
            } else {
              // 首次进入领饲料弹窗：直接绘制最新标注，不先闪一下刷新中
              _fodderRefreshing = false
              _fodderDrawItems = items
              _fodderTriggerCanvasRedraw()
            }
          } else {
            _fodderStableCount++
            if (_fodderRefreshing) {
              // 连续两次扫描签名一致且满足短去抖时间后，退出刷新状态并绘制最新对齐标注
              if (_fodderStableCount >= 2 && (now - _fodderLastChangeTime) >= _fodderStableDebounceMs) {
                _fodderRefreshing = false
                _fodderDrawItems = items
                _fodderTriggerCanvasRedraw()
              }
            } else {
              _fodderDrawItems = items
              _fodderTriggerCanvasRedraw()
            }
          }
        }
      }
    } catch (e) {
      console.verbose('实时扫描异常: ' + e)
    }
    sleep(_fodderScanIntervalMs)
  }
})

toastLog('领饲料任务ID提取工具已启动：打开支付宝领饲料弹窗即可实时标注')
setInterval(function () {}, 60000)
