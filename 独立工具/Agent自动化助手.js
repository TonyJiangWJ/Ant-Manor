// 独立入口：只有用户点击开始才获取权限、加入队列和运行模型/设备能力。
// 会话控制可注入离线适配；加载模块与构造控制器不执行任务。
function createManorAgentHelper (options) {
  let state = 'IDLE'
  let controller = null
  let closed = false
  let queued = false
  let worker = null

  function status (text) {
    if (!closed) options.status(text)
  }

  function releaseQueue () {
    if (!queued) return
    options.removeQueue()
    queued = false
  }

  function start () {
    if (closed || state !== 'IDLE') return false
    // 在 UI 线程先占位，不能把重复启动保护延后到线程池执行时。
    state = 'STARTING'
    controller = {
      paused: false,
      cancelled: false,
      isCancelled: function () { return this.cancelled || closed },
      waitIfPaused: function () {
        while (this.paused && !this.isCancelled()) options.sleep(200)
      },
      onRoundStart: function () { status('Agent 正在执行新一轮') },
      onObservation: function () { status('Agent 正在观察页面') },
      onLlmResponse: function () { status('Agent 正在解析模型响应') },
      onParsedResponse: function () { status('Agent 已解析决策') },
      onToolInvoke: function () { status('Agent 正在执行授权动作') },
      onToolResult: function () { status('Agent 已收到工具结果') },
      onParseError: function () { status('Agent 响应格式无效') }
    }
    let current = controller
    try {
      options.execute(function () {
        try {
          worker = options.currentThread()
          if (current.isCancelled()) return
          let settings = options.loadSettings()
          if (settings.enabled !== true) {
            status('Agent 未启用，请先在配置中开启')
            return
          }
          let profile = options.selectProfile()
          if (!profile || current.isCancelled()) return
          let goal = options.inputGoal(profile)
          if (typeof goal !== 'string' || !goal.trim() || current.isCancelled()) return
          // 用户目标只传给运行时，不进入控制台、悬浮日志或异常信息。
          if (!options.ensurePermissions() || current.isCancelled()) return
          queued = true
          options.addQueue()
          if (current.isCancelled()) return
          state = 'RUNNING'
          status('Agent 任务开始')
          let result = options.run(settings, profile, goal.trim(), current) || {}
          status(current.isCancelled() || result.cancelled ? 'Agent 任务已取消' :
            (result.success ? 'Agent 任务完成' : 'Agent 任务失败'))
        } catch (e) {
          status(current.isCancelled() ? 'Agent 任务已取消' : 'Agent 执行异常，请检查配置与权限')
        } finally {
          try {
            releaseQueue()
          } finally {
            worker = null
            controller = null
            state = closed ? 'CLOSED' : 'IDLE'
            options.updateButtons(state)
          }
        }
      })
    } catch (e) {
      controller = null
      state = closed ? 'CLOSED' : 'IDLE'
      status('Agent 工作线程不可用')
    }
    options.updateButtons(state)
    return state !== 'IDLE' && !closed
  }

  function togglePause () {
    if (!controller || (state !== 'RUNNING' && state !== 'PAUSED')) return false
    controller.paused = !controller.paused
    state = controller.paused ? 'PAUSED' : 'RUNNING'
    status(controller.paused ? 'Agent 已暂停，当前请求完成后停止推进' : 'Agent 继续执行')
    options.updateButtons(state)
    return true
  }

  function cancel () {
    if (!controller) return false
    controller.cancelled = true
    controller.paused = false
    state = 'CANCELLING'
    status('Agent 正在取消，等待当前请求结束')
    options.updateButtons(state)
    return true
  }

  function close () {
    if (closed) return
    closed = true
    cancel()
    state = 'CLOSED'
    // 先标记取消，再清理待执行工作并中断工作线程，所有退出路径共用此收尾。
    try {
      options.shutdownPool()
    } finally {
      try {
        if (worker) options.interrupt(worker)
      } finally {
        releaseQueue()
      }
    }
  }

  return { start: start, togglePause: togglePause, cancel: cancel, close: close,
    getState: function () { return state } }
}

function launchManorAgentHelper () {
  let manorAgentConfig = require('../config.js')(runtime, global).config
  if (manorAgentConfig.loadAgentSettings().enabled !== true) {
    toastLog('Agent 自动化未启用，请先在配置中开启')
    return
  }
  let manorAgentRequire = require('../lib/SingletonRequirer.js')(runtime, global)
  let manorAgentCommon = manorAgentRequire('CommonFunction')
  let manorAgentQueue = manorAgentRequire('RunningQueueDispatcher')
  let manorAgentLogs = manorAgentRequire('LogUtils')
  let manorAgentFloaty = manorAgentRequire('LogFloaty')
  let manorAgentFactory = require('../lib/agent/RuntimeFactory.js')
  let manorAgentProfiles = require('../lib/agent/profiles/AgentProfiles.js')
  let manorAgentRoot = manorAgentRequire('FileUtils').getCurrentWorkPath()
  let manorAgentPool = null
  let manorAgentWindow = null
  let manorAgentTimer = null
  let manorAgentHelper = null

  function cleanup () {
    try {
      if (manorAgentTimer !== null) clearInterval(manorAgentTimer)
      manorAgentTimer = null
      if (manorAgentHelper) manorAgentHelper.close()
      else if (manorAgentPool) manorAgentPool.shutdownNow()
    } finally {
      try {
        if (manorAgentWindow) manorAgentWindow.close()
        manorAgentWindow = null
        manorAgentConfig.resetBrightness && manorAgentConfig.resetBrightness()
      } finally {
        manorAgentLogs.flushAllLogs && manorAgentLogs.flushAllLogs()
      }
    }
  }

  manorAgentCommon.registerOnEngineRemoved(cleanup, 'manor-agent-helper')
  try {
    manorAgentPool = new java.util.concurrent.ThreadPoolExecutor(1, 1, 60,
      java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.LinkedBlockingQueue(1))
    manorAgentHelper = createManorAgentHelper({
      execute: function (job) { manorAgentPool.execute(job) },
      currentThread: function () { return java.lang.Thread.currentThread() },
      interrupt: function (thread) { thread.interrupt() },
      shutdownPool: function () {
        manorAgentPool.getQueue().clear()
        manorAgentPool.shutdownNow()
      },
      sleep: function (ms) { sleep(ms) },
      status: function (text) { manorAgentFloaty.pushLog(text) },
      loadSettings: function () { return manorAgentConfig.loadAgentSettings() },
      selectProfile: function () {
        let candidates = new manorAgentProfiles.TaskRegistry({
          baseDir: manorAgentRoot + '/config_data/agent_profiles'
        }).listCandidates()
        if (!candidates.length) {
          toastLog('未加载到有效任务模板')
          return null
        }
        let index = dialogs.select('请选择任务模板', candidates.map(function (profile) { return profile.name }))
        return index >= 0 && index < candidates.length ? candidates[index] : null
      },
      inputGoal: function () {
        return dialogs.rawInput('请输入目标（不自动执行支付、登录或隐私操作）', '')
      },
      ensurePermissions: function () {
        return manorAgentCommon.ensureAccessibilityEnabled() && manorAgentCommon.requestScreenCaptureOrRestart(true)
      },
      addQueue: function () { manorAgentQueue.addRunningTask() },
      removeQueue: function () {
        manorAgentQueue.removeRunningTask(true, false, function () { manorAgentConfig.isRunning = false })
      },
      run: function (settings, profile, goal, controller) {
        let observeArgs = Object.assign({}, profile.observe)
        observeArgs.includeOcr = settings.observe.ocr !== false
        observeArgs.includeAccessibility = settings.observe.accessibility !== false
        observeArgs.includeVision = settings.observe.vision === true
        let instance = manorAgentFactory.createRuntime({ settings: settings, profile: profile, dependencies: {} })
        return instance.run(manorAgentFactory.buildRuntimeTask({
          profile: profile, goal: goal,
          maxRounds: Math.min(settings.runtime.maxRounds, profile.runtime.maxRounds || settings.runtime.maxRounds),
          controller: controller, observeArgs: observeArgs
        }))
      },
      updateButtons: function (state) {
        ui.run(function () {
          if (!manorAgentWindow) return
          manorAgentWindow.start.setText(state === 'IDLE' ? '开始任务' : '任务进行中')
          manorAgentWindow.pause.setText(state === 'PAUSED' ? '继续任务' : '暂停任务')
        })
      }
    })
    manorAgentWindow = floaty.rawWindow(`<vertical padding="5">
      <button id="start" text="开始任务" w="120" h="40" />
      <button id="pause" text="暂停任务" w="120" h="40" />
      <button id="cancel" text="取消任务" w="120" h="40" />
      <button id="quit" text="退出脚本" w="120" h="40" />
    </vertical>`)
    manorAgentWindow.setPosition(0, manorAgentConfig.device_height * 0.4)
    manorAgentWindow.start.on('click', function () { manorAgentHelper.start() })
    manorAgentWindow.pause.on('click', function () { manorAgentHelper.togglePause() })
    manorAgentWindow.cancel.on('click', function () { manorAgentHelper.cancel() })
    manorAgentWindow.quit.on('click', function () { cleanup(); exit() })
    manorAgentTimer = setInterval(function () {
      if (['RUNNING', 'PAUSED', 'CANCELLING'].indexOf(manorAgentHelper.getState()) >= 0) manorAgentQueue.renewalRunningTask()
    }, 60000)
    manorAgentFloaty.pushLog('请先打开目标页面，再选择模板、输入目标并开始')
  } catch (e) {
    cleanup()
    toastLog('Agent 助手初始化失败，请检查悬浮窗权限')
  }
}

module.exports = { createHelper: createManorAgentHelper, launch: launchManorAgentHelper }
// 宿主直接执行此文件才启动悬浮入口；其他引擎 require 只获取纯控制器/显式启动函数。
if (typeof runtime !== 'undefined' && typeof floaty !== 'undefined' && typeof engines !== 'undefined' &&
  /[\\/]独立工具[\\/]Agent自动化助手\.js$/.test(String(engines.myEngine().getSource()))) {
  launchManorAgentHelper()
}
