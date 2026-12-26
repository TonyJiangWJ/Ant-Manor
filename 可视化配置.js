/*
 * @Author: TonyJiangWJ
 * @Date: 2020-11-29 11:28:15
 * @Last Modified by: TonyJiangWJ
 * @Last Modified time: 2025-04-11 17:24:06
 * @Description: 
 */
"ui";
const prepareWebView = require('./lib/PrepareWebView.js')
importClass(android.view.View)
importClass(android.view.WindowManager)

// ---修改状态栏颜色 start--
// clear FLAG_TRANSLUCENT_STATUS flag:
activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS)
// add FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS flag to the window
activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
activity.getWindow().setStatusBarColor(android.R.color.white)
activity.getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
// ---修改状态栏颜色 end--

let { config, default_config, storage_name } = require('./config.js')(runtime, global)
let singletonRequire = require('./lib/SingletonRequirer.js')(runtime, global)
let FileUtils = singletonRequire('FileUtils')
let ProcessShare = singletonRequire('ProcessShare')

config.hasRootPermission = files.exists("/sbin/su") || files.exists("/system/xbin/su") || files.exists("/system/bin/su")
if (config.device_width < 10 || config.device_height < 10) {
  toastLog('设备分辨率信息不正确，可能无法正常运行脚本, 请先运行一遍main.js以便自动获取分辨率')
  exit()
}
console.log('当前设备分辨率：' + config.device_width + ',' + config.device_height)
ui.layout(
  <vertical>
    <webview id="loadingWebview" margin="0 0" h="*" w="*" />
    <webview id="webview" margin="0 0" h="*" w="*" />
  </vertical>
)
let mainScriptPath = FileUtils.getRealMainScriptPath(true)
let indexFilePath = "file://" + mainScriptPath + "/vue_configs/index.html"
if (config.parseExecArgv().aiServiceConfig === true) {
  indexFilePath += '#/config/ai-service'
}
let loadingFilePath = "file://" + mainScriptPath + "/vue_configs/loading.html"
let errorFilePath = "file://" + mainScriptPath + "/vue_configs/error.html"

let postMessageToWebView = () => { console.error('function not ready') }

ui.webview.setVisibility(View.GONE)
let clearLocalStorage = false
if (config.clear_webview_cache) {
  ui.webview.clearCache(true)
  clearLocalStorage = true
  config.overwrite('clear_webview_cache', false)
}
prepareWebView(ui.loadingWebview, {
  enable_log: config.webview_loging,
  mainScriptPath: mainScriptPath,
  indexFilePath: loadingFilePath,
  // 延迟注册
  bridgeHandler: () => { },
  onPageFinished: () => {
    const getLocalVersion = function () {
      let mainPath = FileUtils.getCurrentWorkPath()
      let versionFile = files.join(mainPath, 'version.json')
      let projectFile = files.join(mainPath, 'project.json')
      let versionName = ''
      if (files.exists(versionFile)) {
        versionName = JSON.parse(files.read(versionFile)).version
      } else if (files.exists(projectFile)) {
        versionName = JSON.parse(files.read(projectFile)).versionName
      }
      return versionName
    }
    ui.loadingWebview.loadUrl('javascript:setVersion("' + getLocalVersion() + '")')
    ui.loadingWebview.loadUrl('javascript:setGithubUrl("' + config.github_url + '")')
  }
})

/**/
let params = ui.loadingWebview.getLayoutParams();
params.height = config.device_height;
params.width = config.device_width;
ui.loadingWebview.setLayoutParams(params);
let bridgeHandlerBuilder = require('./lib/BridgeHandler.js')
let loadSuccess = false
let androidBackSerial = 0
let androidBackRequests = {}

function claimAndroidBack (data, callbackId) {
  // claim 与超时在 UI 线程竞争同一请求，只有先取得所有权的一方执行。
  ui.run(function () {
    let request = data && androidBackRequests[data.requestId]
    let accepted = !!request && data.deadline === request.deadline && new Date().getTime() < request.deadline
    if (accepted) {
      delete androidBackRequests[data.requestId]
      clearTimeout(request.timer)
    }
    postMessageToWebView({ callbackId: callbackId, data: {
      requestId: data && data.requestId, accepted: accepted
    } })
    if (accepted && data.handled !== true) handleOriginalBackPressed()
  })
}
/**/
postMessageToWebView = prepareWebView(ui.webview, {
  // 内部跳转的地址
  innerJumpUrls: [config.forum_url].concat(config.innerJumpUrls || []),
  enable_log: config.webview_loging,
  mainScriptPath: mainScriptPath,
  indexFilePath: indexFilePath,
  // 延迟注册
  bridgeHandler: () => {
    let handlers = bridgeHandlerBuilder(postMessageToWebView)
    handlers.claimAndroidBack = claimAndroidBack
    return handlers
  },
  onPageFinished: () => {
    log('页面加载完毕')
    registerSensors()
    setTimeout(function () {
      ui.loadingWebview.setVisibility(View.GONE)
      ui.webview.setVisibility(View.VISIBLE)
      activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS)
      log('切换webview')
      ui.webview.loadUrl('javascript:window.vConsole && window.vConsole.destroy()')
      clearLocalStorage && ui.webview.loadUrl('javascript:localStorage.clear()')
      loadSuccess = true
      setTimeout(function () {
        console.log('loadingWebview height:', ui.loadingWebview.getHeight())
        console.log('webview height:', ui.webview.getHeight())
        postMessageToWebView({ functionName: 'resizeWindow', data: { height: ui.loadingWebview.getHeight(), width: ui.webview.getWidth()} })
      }, 100)
      ui.loadingWebview.clearView()
    }, 1000)
  }
})

setTimeout(function () {
  if (loadSuccess) {
    return
  }
  toastLog('加载资源异常 请重试')
  ui.loadingWebview.loadUrl(errorFilePath)
}, 10000)


// ---------------------

let _configShareSubscriber = null
let _configActivityDestroyed = false

function _stopConfigShareSubscriber () {
  _configActivityDestroyed = true
  if (_configShareSubscriber) {
    try {
      if (typeof _configShareSubscriber.stop === 'function') {
        _configShareSubscriber.stop()
      } else if (typeof _configShareSubscriber.cancel === 'function') {
        _configShareSubscriber.cancel()
      } else if (typeof _configShareSubscriber.close === 'function') {
        _configShareSubscriber.close()
      }
    } catch (e) {}
    _configShareSubscriber = null
  }
}

function _startConfigShareSubscriber () {
  if (_configShareSubscriber || _configActivityDestroyed) {
    return
  }
  try {
    _configShareSubscriber = ProcessShare
      .setBufferSize(2048 * 1024)
      .loop()
      .setInterval(500)
      .subscribe(function (rawMsg) {
        if (_configActivityDestroyed || !loadSuccess) {
          return
        }
        try {
          let payload = rawMsg ? JSON.parse(rawMsg) : null
          if (!payload || !payload.fodder_config) {
            return
          }
          let latestList
          if (typeof payload.fodder_task_id_list === 'string') {
            latestList = payload.fodder_task_id_list
            if (config.fodder_config) {
              config.fodder_config.fodder_task_id_list = latestList
            }
          } else {
            if (default_config && default_config.fodder_config && typeof config.convertDefaultData === 'function') {
              config.fodder_config = config.convertDefaultData(default_config.fodder_config, storage_name + '_fodder')
            }
            latestList = (config.fodder_config && typeof config.fodder_config.fodder_task_id_list !== 'undefined')
              ? config.fodder_config.fodder_task_id_list
              : ''
          }
          ui.run(function () {
            if (_configActivityDestroyed || !loadSuccess) {
              return
            }
            postMessageToWebView({
              functionName: 'onExternalConfigChanged',
              data: { fodder_task_id_list: latestList }
            })
          })
        } catch (e) {
          console.verbose('处理外部配置变更消息失败: ' + e)
        }
      }, -1, '.configShare')
  } catch (e) {
    console.verbose('启动配置变更订阅失败: ' + e)
  }
}

_startConfigShareSubscriber()

ui.emitter.on('resume', () => {
  if (loadSuccess) {
    postMessageToWebView({ functionName: 'onConfigActivityResume', data: {} })
  }
})

events.on('exit', () => {
  _stopConfigShareSubscriber()
})

let timeout = null
function handleOriginalBackPressed () {
  // 配置路由由 H5 消费；不回退 WebView hash 历史，避免在首页复活 AI。
  // H5 无响应时只保留双击退出，不猜测其路由及未保存草稿。
  if (timeout == null || timeout < new Date().getTime()) {
    toastLog('再按一次退出')
    // 一秒内再按一次
    timeout = new Date().getTime() + 1000
  } else {
    _stopConfigShareSubscriber()
    sensors.unregisterAll()
    toastLog('再见~')
    activity.finish()
  }
}

ui.emitter.on('back_pressed', (e) => {
  e.consumed = true
  let requestId = ++androidBackSerial
  let request = { deadline: new Date().getTime() + 300 }
  androidBackRequests[requestId] = request
  request.timer = setTimeout(() => {
    ui.run(function () {
      if (androidBackRequests[requestId] !== request) return
      delete androidBackRequests[requestId]
      handleOriginalBackPressed()
    })
  }, 300)
  // evaluateJavascript 返回值不代表所有权；H5 必须取得 claim 回执才产生副作用。
  postMessageToWebView({ functionName: 'onAndroidBack', data: {
    requestId: requestId, deadline: request.deadline
  } })
})

let gravitySensor = null
let distanceSensor = null
function registerSensors () {
  gravitySensor = sensors.register('gravity', sensors.delay.ui)
  if (gravitySensor) {
    gravitySensor.on('change', (event, x, y, z) => {
      postMessageToWebView({ functionName: 'gravitySensorChange', data: { x: x, y: y, z: z } })
    })
  }
  distanceSensor = sensors.register('proximity', sensors.delay.ui)
  if (distanceSensor) {
    distanceSensor.on('change', (event, d) => {
      postMessageToWebView({ functionName: 'distanceSensorChange', data: { distance: d } })
    })
  }
}
