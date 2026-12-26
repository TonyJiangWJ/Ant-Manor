/* 离线单元测试：验证 lib/FodderTaskIdHelper.js 纯逻辑行为与 FodderConfig 模板布局要求 */
let assert = require('assert')
let fs = require('fs')
let path = require('path')
let helper = require('../lib/FodderTaskIdHelper.js')

let passed = 0
function test (name, fn) {
  fn()
  passed++
}

// 1. normalizeTaskId 规范化提取
test('去掉包名前缀与 -ALLPURPOSE-btn 后缀', () => {
  assert.strictEqual(
    helper.normalizeTaskId('com.eg.android.AlipayGphone:id/FAMILY_VIEW_TASK-ALLPURPOSE-btn'),
    'FAMILY_VIEW_TASK'
  )
})

test('去掉普通 -btn 与 -undefined-btn 后缀（含包名或裸 ID）', () => {
  assert.strictEqual(helper.normalizeTaskId('xyhd-btn'), 'xyhd')
  assert.strictEqual(helper.normalizeTaskId('com.eg.android.AlipayGphone:id/baiduditu-btn'), 'baiduditu')
  assert.strictEqual(helper.normalizeTaskId('baiduditu-undefined-btn'), 'baiduditu')
  assert.strictEqual(helper.normalizeTaskId('  CAINIAOGUOGUO-btn  '), 'CAINIAOGUOGUO')
})

test('过滤空值、空白、仅后缀与非法通配符 .*', () => {
  assert.strictEqual(helper.normalizeTaskId(''), '')
  assert.strictEqual(helper.normalizeTaskId(null), '')
  assert.strictEqual(helper.normalizeTaskId(undefined), '')
  assert.strictEqual(helper.normalizeTaskId('   '), '')
  assert.strictEqual(helper.normalizeTaskId('-btn'), '')
  assert.strictEqual(helper.normalizeTaskId('-ALLPURPOSE-btn'), '')
  assert.strictEqual(helper.normalizeTaskId('.*'), '')
  assert.strictEqual(helper.normalizeTaskId('.*-btn'), '')
  assert.strictEqual(helper.normalizeTaskId('com.eg.android.AlipayGphone:id/.*-ALLPURPOSE-btn'), '')
})

// 2. parseConfiguredIds 解析与去重
test('parseConfiguredIds 拆分去空去重并过滤 .*', () => {
  assert.deepStrictEqual(
    helper.parseConfiguredIds('|baiduditu||xyhd|.*|baiduditu|  llrw_  |'),
    ['baiduditu', 'xyhd', 'llrw_']
  )
  assert.deepStrictEqual(helper.parseConfiguredIds(''), [])
  assert.deepStrictEqual(helper.parseConfiguredIds(null), [])
})

// 3. 系统内置专用任务识别（与 core/FodderCollector.js 中全部 idRegex 保持一致）
test('正确识别 6 类系统内置任务为 builtin 且附带中文名', () => {
  let cases = [
    { raw: 'com.eg.android.AlipayGphone:id/ANSWER-12345-btn', name: '答题', shortId: 'ANSWER-12345' },
    { raw: 'VIDEO_TASK-daily-btn', name: '庄园小视频', shortId: 'VIDEO_TASK-daily' },
    { raw: 'SHANGYEHUA_shop_01-btn', name: '杂货铺逛一逛', shortId: 'SHANGYEHUA_shop_01' },
    { raw: 'chouchoule_2026-btn', name: '抽抽乐', shortId: 'chouchoule_2026' },
    { raw: 'com.eg.android.AlipayGphone:id/BBNC_gyg_01-ALLPURPOSE-btn', name: '芭芭农场逛一逛', shortId: 'BBNC_gyg_01' },
    { raw: 'com.eg.android.AlipayGphone:id/JINGTAN_FEED_FISH-ALLPURPOSE-btn', name: '鲸探喂鱼', shortId: 'JINGTAN_FEED_FISH' }
  ]
  cases.forEach(c => {
    let res = helper.classifyTaskButton(c.raw, ['ANSWER', 'VIDEO_TASK', 'JINGTAN_FEED_FISH'])
    assert.strictEqual(res.category, 'builtin', c.raw + ' 应识别为 builtin')
    assert.strictEqual(res.builtinName, c.name)
    assert.strictEqual(res.shortId, c.shortId)
  })
})

test('IP抽抽乐不是内置 chouchoule_ 开头，按配置归类', () => {
  let configured = helper.classifyTaskButton('IPchouchoule-ALLPURPOSE-btn', 'IPchouchoule|xyhd')
  assert.strictEqual(configured.category, 'configured')
  let unconfigured = helper.classifyTaskButton('IPchouchoule-ALLPURPOSE-btn', 'xyhd')
  assert.strictEqual(unconfigured.category, 'unconfigured')
})

// 4. configured 与 unconfigured 分类（含短前缀/正则片段命中）
test('classifyTaskButton 支持精确命中与短前缀片段命中', () => {
  let existing = 'FAMILY_VIEW_TASK|baiduditu|llrw_'
  let exact = helper.classifyTaskButton('com.eg.android.AlipayGphone:id/FAMILY_VIEW_TASK-ALLPURPOSE-btn', existing)
  assert.strictEqual(exact.category, 'configured')
  assert.strictEqual(exact.shortId, 'FAMILY_VIEW_TASK')

  let prefix = helper.classifyTaskButton('com.eg.android.AlipayGphone:id/llrw_20260101-ALLPURPOSE-btn', existing)
  assert.strictEqual(prefix.category, 'configured')
  assert.strictEqual(prefix.shortId, 'llrw_20260101')

  let miss = helper.classifyTaskButton('com.eg.android.AlipayGphone:id/NEW_TASK_2026-btn', existing)
  assert.strictEqual(miss.category, 'unconfigured')
  assert.strictEqual(miss.shortId, 'NEW_TASK_2026')
})

// 5. mergeTaskIdList 合并去重与非法值过滤
test('mergeTaskIdList 合并去重、过滤空项与 .* 与内置任务、无首尾及连续 |', () => {
  let merged = helper.mergeTaskIdList(
    '|baiduditu||xyhd|.*',
    ['xyhd', 'NEW_TASK-ALLPURPOSE-btn', '', '  ', '.*', 'ANSWER-999-btn', 'NEW_TASK', 'KUAISHOU-btn']
  )
  assert.strictEqual(merged, 'baiduditu|xyhd|NEW_TASK|KUAISHOU')
  assert(!/^\||\|$|\|\|/.test(merged))
})

test('mergeTaskIdList 现有为空字符串时不产生前导 |', () => {
  assert.strictEqual(helper.mergeTaskIdList('', ['taskA', 'taskB']), 'taskA|taskB')
  assert.strictEqual(helper.mergeTaskIdList('', []), '')
})

// 6. attachOcrTitles 同行 OCR 标题关联与降级
test('attachOcrTitles 按 y 距离匹配按钮左侧标题并忽略右侧按钮文案', () => {
  let buttons = [
    {
      shortId: 'baiduditu',
      bounds: { left: 820, top: 980, right: 1020, bottom: 1060 }
    },
    {
      shortId: 'xyhd',
      bounds: { left: 820, top: 1220, right: 1020, bottom: 1300 }
    }
  ]
  let ocrItems = [
    { label: '去完成', bounds: { left: 850, top: 990, right: 990, bottom: 1050 } },
    { label: '去百度地图逛一逛', bounds: { left: 180, top: 985, right: 560, bottom: 1035 } },
    { label: '浏览15秒得90g饲料', bounds: { left: 180, top: 1045, right: 520, bottom: 1085 } },
    { label: '逛闲鱼', bounds: { left: 180, top: 1235, right: 320, bottom: 1285 } },
    { label: '得90g', bounds: { left: 340, top: 1238, right: 460, bottom: 1282 } }
  ]
  helper.attachOcrTitles(buttons, ocrItems, 1080, 2340)
  assert.strictEqual(buttons[0].ocrTitle, '去百度地图逛一逛')
  assert.strictEqual(buttons[1].ocrTitle, '逛闲鱼 得90g')
})

test('attachOcrTitles 在无 OCR 项或空数组时优雅降级不报错', () => {
  let buttons = [{ shortId: 'xyhd', bounds: { left: 820, top: 1220, right: 1020, bottom: 1300 }, ocrTitle: '' }]
  helper.attachOcrTitles(buttons, [], 1080, 2340)
  helper.attachOcrTitles(buttons, null, 1080, 2340)
  assert.strictEqual(buttons[0].ocrTitle, '')
})

// 7. buildLayoutSignature 轻量布局签名
test('buildLayoutSignature 生成稳定的 shortId:top:bottom 布局签名并识别位移变动', () => {
  let frameA = [
    { shortId: 'baiduditu', bounds: { top: 980, bottom: 1060 } },
    { shortId: 'xyhd', bounds: { top: 1220, bottom: 1300 } }
  ]
  let frameB = [
    { shortId: 'baiduditu', bounds: { top: 980, bottom: 1060 } },
    { shortId: 'xyhd', bounds: { top: 1220, bottom: 1300 } }
  ]
  let frameScrolled = [
    { shortId: 'baiduditu', bounds: { top: 820, bottom: 900 } },
    { shortId: 'xyhd', bounds: { top: 1060, bottom: 1140 } }
  ]
  assert.strictEqual(helper.buildLayoutSignature(frameA), 'baiduditu:980:1060|xyhd:1220:1300')
  assert.strictEqual(helper.buildLayoutSignature(frameA), helper.buildLayoutSignature(frameB))
  assert.notStrictEqual(helper.buildLayoutSignature(frameA), helper.buildLayoutSignature(frameScrolled))
  assert.strictEqual(helper.buildLayoutSignature([]), '')
  assert.strictEqual(helper.buildLayoutSignature(null), '')
})

// 8. syncTaskIdSelection 勾选新增、取消勾选移除、历史保留、共享前缀保护、全取消与内置跳过
test('syncTaskIdSelection 支持勾选新增、取消勾选移除并原样保留未见历史项', () => {
  let entries = [
    { rawId: 'FAMILY_VIEW_TASK-ALLPURPOSE-btn', shortId: 'FAMILY_VIEW_TASK', category: 'configured' },
    { rawId: 'baiduditu-btn', shortId: 'baiduditu', category: 'configured' },
    { rawId: 'NEW_BROWSE_2026-ALLPURPOSE-btn', shortId: 'NEW_BROWSE_2026', category: 'unconfigured' }
  ]
  // 保留 FAMILY_VIEW_TASK(0)，取消 baiduditu(1)，新增 NEW_BROWSE_2026(2)；历史项 OLD_HIDDEN 不在 entries 中应保留
  let res = helper.syncTaskIdSelection('FAMILY_VIEW_TASK|baiduditu|OLD_HIDDEN', entries, [0, 2])
  assert.strictEqual(res.merged, 'FAMILY_VIEW_TASK|OLD_HIDDEN|NEW_BROWSE_2026')
  assert.deepStrictEqual(res.added, ['NEW_BROWSE_2026'])
  assert.deepStrictEqual(res.removed, ['baiduditu'])
  assert.deepStrictEqual(res.keptBySharedPattern, [])
  assert.deepStrictEqual(res.skippedBuiltins, [])
})

test('syncTaskIdSelection 共享短前缀同时命中已勾选与未勾选任务时保留前缀并提示', () => {
  let entries = [
    { rawId: '25WFYX_llrw_01-ALLPURPOSE-btn', shortId: '25WFYX_llrw_01', category: 'configured' },
    { rawId: '25WFYX_llrw_02-ALLPURPOSE-btn', shortId: '25WFYX_llrw_02', category: 'configured' }
  ]
  // 只取消 02，仍保留 01 -> 共享前缀 llrw_ 不应被删，且 02 记入 keptBySharedPattern
  let resShared = helper.syncTaskIdSelection('baiduditu|llrw_', entries, [0])
  assert.strictEqual(resShared.merged, 'baiduditu|llrw_')
  assert.deepStrictEqual(resShared.added, [])
  assert.deepStrictEqual(resShared.removed, [])
  assert.deepStrictEqual(resShared.keptBySharedPattern, ['25WFYX_llrw_02'])

  // 若 01 与 02 全部取消勾选 -> llrw_ 不再命中任何已勾选项，可以安全移除
  let resAllUnchecked = helper.syncTaskIdSelection('baiduditu|llrw_', entries, [])
  assert.strictEqual(resAllUnchecked.merged, 'baiduditu')
  assert.deepStrictEqual(resAllUnchecked.removed, ['llrw_'])
  assert.deepStrictEqual(resAllUnchecked.keptBySharedPattern, [])
})

test('syncTaskIdSelection 允许全部取消勾选清空所有已配项', () => {
  let entries = [
    { rawId: 'xyhd-btn', shortId: 'xyhd', category: 'configured' },
    { rawId: 'baiduditu-btn', shortId: 'baiduditu', category: 'configured' }
  ]
  let res = helper.syncTaskIdSelection('xyhd|baiduditu', entries, [])
  assert.strictEqual(res.merged, '')
  assert.deepStrictEqual(res.added, [])
  assert.deepStrictEqual(res.removed, ['xyhd', 'baiduditu'])
  assert.deepStrictEqual(res.keptBySharedPattern, [])
})

test('syncTaskIdSelection 跳过勾选的系统内置任务并记入 skippedBuiltins', () => {
  let entries = [
    { rawId: 'ANSWER-123-btn', shortId: 'ANSWER-123', category: 'builtin' },
    { rawId: 'JINGTAN_FEED_FISH-ALLPURPOSE-btn', shortId: 'JINGTAN_FEED_FISH', category: 'builtin' },
    { rawId: 'xyhd-btn', shortId: 'xyhd', category: 'unconfigured' }
  ]
  let resOnlyBuiltin = helper.syncTaskIdSelection('baiduditu', entries, [0, 1])
  assert.strictEqual(resOnlyBuiltin.merged, 'baiduditu')
  assert.deepStrictEqual(resOnlyBuiltin.added, [])
  assert.deepStrictEqual(resOnlyBuiltin.removed, [])
  assert.deepStrictEqual(resOnlyBuiltin.skippedBuiltins, ['ANSWER-123', 'JINGTAN_FEED_FISH'])

  let resMixed = helper.syncTaskIdSelection('baiduditu', entries, [0, 2])
  assert.strictEqual(resMixed.merged, 'baiduditu|xyhd')
  assert.deepStrictEqual(resMixed.added, ['xyhd'])
  assert.deepStrictEqual(resMixed.skippedBuiltins, ['ANSWER-123'])
})

test('syncTaskIdSelection 无变化且勾选已被现有短前缀覆盖的任务时不重复追加', () => {
  let entries = [
    { rawId: '25WFYX_llrw_01-ALLPURPOSE-btn', shortId: '25WFYX_llrw_01', category: 'configured' }
  ]
  let res = helper.syncTaskIdSelection('llrw_', entries, [0])
  assert.strictEqual(res.merged, 'llrw_')
  assert.deepStrictEqual(res.added, [])
  assert.deepStrictEqual(res.removed, [])
})

// 9. FodderConfig 模板布局、跨进程防旧值覆写与提取工具静态断言
test('FodderConfig.js 将 fodder_task_id_list 置前、含提取按钮、浏览类提示且 fodder_task_list 在默认折叠过时区', () => {
  let tpl = fs.readFileSync(
    path.resolve(__dirname, '..', 'vue_configs/js/components/configuration/FodderConfig.js'),
    'utf8'
  )
  let tplStart = tpl.indexOf('template:')
  assert(tplStart > 0, '应存在 template 定义')
  let tplBody = tpl.slice(tplStart)
  let idIdx = tplBody.indexOf('configs.fodder_task_id_list')
  let titleIdx = tplBody.indexOf('configs.fodder_task_list')
  assert(idIdx > 0 && titleIdx > 0, '两个配置字段均应存在')
  assert(idIdx < titleIdx, '模板中 fodder_task_id_list 应位于 fodder_task_list 之前')
  assert(tpl.indexOf('openFodderTaskIdExtractor') > 0, '应包含 openFodderTaskIdExtractor 调用')
  assert(tpl.indexOf('提取任务ID') > 0, '应包含提取任务ID按钮')
  assert(tpl.indexOf('自定义ID仅支持浏览类任务') > 0 && tpl.indexOf('需要二次操作的任务不支持') > 0, '应明确提示仅支持浏览类任务')
  assert(tpl.indexOf('deprecatedCollapse: []') > 0, '应默认折叠 deprecatedCollapse')
  assert(tpl.indexOf('<van-collapse v-model="deprecatedCollapse">') > 0, '应使用 van-collapse 包裹过时配置')
  assert(tpl.indexOf('已过时') > 0, '应明确标注已过时')
  assert(tpl.indexOf('extractorLaunched') === -1, '应移除一次性 extractorLaunched 门控')
  assert(tpl.indexOf('localTaskIdDirty') > 0, '应使用 localTaskIdDirty 防止离页旧值覆写')
  assert(tpl.indexOf('onExternalConfigChanged') > 0, '应监听 onExternalConfigChanged 外部变更推送')
  assert(tpl.indexOf('visibilitychange') > 0, '应监听 visibilitychange 作为恢复同步兜底')
})

test('领饲料任务ID提取工具.js 使用 uiOrder 界面保序、syncTaskIdSelection 且全量 setARGB', () => {
  let toolSrc = fs.readFileSync(
    path.resolve(__dirname, '..', '独立工具/领饲料任务ID提取工具.js'),
    'utf8'
  )
  let codeWithoutComments = toolSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  assert(codeWithoutComments.indexOf('syncTaskIdSelection') > 0, '提取工具应调用 syncTaskIdSelection')
  assert(codeWithoutComments.indexOf('uiOrder') > 0, '提取工具应记录并按 uiOrder 排序')
  assert(codeWithoutComments.indexOf('.setColor(') === -1, '画布 Paint 禁止使用 setColor，应统一使用 setARGB')
})

console.log('领饲料任务ID提取离线单元测试全部通过：共 ' + passed + ' 项')
