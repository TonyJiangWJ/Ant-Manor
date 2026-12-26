/*
 * @Author: TonyJiangWJ
 * @Date: 2020-11-29 13:24:38
 * @Last Modified by: TonyJiangWJ
 * @Last Modified time: 2023-06-13 16:51:41
 * @Description: 
 */

function parseAllowLongPressCopyValue (value) {
  return value === 'true'
}
function readAllowLongPressCopySetting () {
  try { return parseAllowLongPressCopyValue(window.localStorage.getItem('allowLongPressCopy')) } catch (e) { return false }
}
function writeAllowLongPressCopySetting (enabled) {
  try { window.localStorage.setItem('allowLongPressCopy', enabled ? 'true' : 'false') } catch (e) { /* WebView may disable storage. */ }
}

Vue.use(vant);
let app = new Vue({
  router,
  store,
  el: '#app',
  data () {
    return {
      resourcePath: 'unknown',
      message: '',
      transitionName: 'view-pop',
      false: true,
      showBack: this.$route.path != '/',
      showMenuDialog: false,
      allowLongPressCopy: readAllowLongPressCopySetting(),
      showConfigSearch: false,
      configSearchScrollLocked: false,
      pendingSearchTarget: null,
      configSearchBusy: false,
      configSearchConsuming: false,
      configBackPending: false,
      routeTrail: [],
    }
  },
  beforeCreate: function () {
    // 组件引用不属于响应式 UI 状态，避免递归观测页面及其 $root。
    Object.defineProperty(this, 'aiConfigPage', { value: null, writable: true, configurable: true })
    // Vue Router 3 的 back() 无 Promise，afterEach 也不报告取消。
    // 在实际过渡的完成/中止回调收尾，不能用超时放开仍在等待守卫的返回。
    let history = this.$router.history
    let confirmTransition = history.confirmTransition
    history.confirmTransition = (to, onComplete, onAbort) => {
      let transaction = this._configBackNavigating && this._configBackTransaction
      let navigation = this._configNavigationCall
      // push/replace 同步进入 confirmTransition；back 则由稍后的 popstate 进入。
      // 既核对来源/目标，也排除无关的显式导航（即使它与 back 目标相同）。
      if (!transaction || transaction.route !== this.$route || transaction.target !== to.fullPath ||
          (navigation && navigation.backTransaction !== transaction)) transaction = null
      let finish = () => { if (transaction) this.finishConfigBack(transaction) }
      try {
        return confirmTransition.call(history, to, route => {
          try { if (onComplete) onComplete(route) } finally { finish() }
        }, error => {
          try { if (onAbort) onAbort(error) } finally { finish() }
        })
      } catch (error) { finish(); throw error }
    }
    ;['push', 'replace'].forEach(method => {
      let original = this.$router[method].bind(this.$router)
      this.$router[method] = (...args) => {
        let navigation = { method: method,
          backTransaction: method === 'replace' ? this._configBackFallbackTransaction : null }
        this._configNavigation = navigation
        this._configNavigationCall = navigation
        let finish = () => {
          if (this._configNavigation === navigation) this._configNavigation = null
        }
        // 任一回调存在时保留 Router 3 的调用式语义，同时补齐未传入的终态回调。
        if (args[1] || args[2]) {
          ;[1, 2].forEach(index => {
            let callback = args[index]
            args[index] = function (...values) {
              try { if (callback) return callback.apply(this, values) } finally { finish() }
            }
          })
        }
        try {
          let result = original(...args)
          if (result && result.then) result.then(finish, finish)
          return result
        } catch (error) { finish(); throw error } finally {
          if (this._configNavigationCall === navigation) this._configNavigationCall = null
        }
      }
    })
  },
  methods: {
    invokeAutojsToast: function () {
      this.message = '点击触发toast'
      console.log('点击触发 toast')
      $app.invoke('toastLog', { message: 'Hello, this is from H5.' })
      this.message = '点击触发toast'
    },
    invokeAutojsCallback: function () {
      $app.invoke('callback', { message: 'invoke callback' }, (data) => {
        this.message = data.message
      })
    },
    clickedMenu: function (e) {
      e.stopPropagation()
      this.showMenuDialog = true
    },
    onAllowLongPressCopyChange: function (enabled) {
      this.allowLongPressCopy = enabled === true
      writeAllowLongPressCopySetting(this.allowLongPressCopy)
      window.__allowLongPressCopy = this.allowLongPressCopy
    },
    openConfigSearch: function (e) {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
      if (this.configSearchBusy) return
      this.configSearchScrollLocked = true
      this.showConfigSearch = true
    },
    closeConfigSearch: function () {
      if (this.configSearchBusy) return
      this.showConfigSearch = false
    },
    selectConfigSearchResult: function (item) {
      if (this.configSearchBusy || this.pendingSearchTarget || !item) return
      this.pendingSearchTarget = item
      this.configSearchBusy = true
      this.showConfigSearch = false
    },
    onConfigSearchOpened: function () {
      let drawer = this.$refs.configSearchDrawer
      if (drawer && typeof drawer.focusInput === 'function') drawer.focusInput()
    },
    onConfigSearchClosed: function () {
      let drawer = this.$refs.configSearchDrawer
      if (drawer && typeof drawer.blurInput === 'function') drawer.blurInput()
      this.configSearchScrollLocked = false
      if (this.configSearchConsuming) return Promise.resolve()
      let item = this.pendingSearchTarget
      this.pendingSearchTarget = null
      if (!item) {
        this.configSearchBusy = false
        return Promise.resolve()
      }
      this.configSearchConsuming = true
      let currentRoute = this.$route
      let navigation
      try {
        if (currentRoute.path !== item.route) {
          navigation = this.$router.push({ path: item.route, query: { focus: item.id } })
        } else if (String(currentRoute.query.focus || '') !== String(item.id)) {
          navigation = this.$router.replace({
            path: item.route,
            query: Object.assign({}, currentRoute.query, { focus: item.id })
          })
        } else {
          this.relocateCurrentConfigSearchTarget()
          navigation = Promise.resolve()
        }
      } catch (error) {
        navigation = Promise.reject(error)
      }
      let self = this
      return Promise.resolve(navigation).catch(function (error) {
        if (!error || error.name !== 'NavigationDuplicated') {
          if (self.$toast) self.$toast('暂时无法打开配置页面，请稍后重试')
          console.log('配置搜索导航失败', error)
        }
      }).then(function () {
        self.pendingSearchTarget = null
        self.configSearchBusy = false
        self.configSearchConsuming = false
      })
    },
    relocateCurrentConfigSearchTarget: function () {
      let view = this.$refs.configRouterView
      if (view && typeof view.relocateConfigSearchTarget === 'function') view.relocateConfigSearchTarget()
    },
    handleAndroidBack: function (transaction) {
      if (this.showConfigSearch) {
        this.closeConfigSearch()
        this.finishConfigBack(transaction || this._configBackTransaction)
        return true
      }
      if (this.showMenuDialog) {
        this.showMenuDialog = false
        this.finishConfigBack(transaction || this._configBackTransaction)
        return true
      }
      if (this.aiConfigPage) {
        this.requestConfigBack(this.aiConfigPage, transaction)
        return true
      }
      return false
    },
    beginConfigBack: function () {
      let transaction = this._configBackTransaction
      if (transaction && !transaction.done && transaction.route === this.$route) return transaction
      this.finishConfigBack(transaction)
      transaction = { route: this.$route, started: false, done: false, claims: 0 }
      this._configBackTransaction = transaction
      return transaction
    },
    finishConfigBack: function (transaction) {
      if (!transaction) return
      transaction.done = true
      if (this._configBackTransaction !== transaction) return
      this._configBackTransaction = null
      this._configBackNavigating = false
      this.configBackPending = false
    },
    navigateConfigBack: function (transaction) {
      if (this.routeTrail.length) this.$router.back()
      else if (this.$route.path !== '/') {
        this._configBackFallbackTransaction = transaction
        try { return this.$router.replace('/') } finally { this._configBackFallbackTransaction = null }
      }
    },
    requestConfigBack: function (page, transaction) {
      transaction = transaction || this.beginConfigBack()
      if (transaction.done || transaction.started || transaction !== this._configBackTransaction) return
      transaction.started = true
      this.configBackPending = true
      // 同步消费按键，等待用户选择不阻塞原生回执。
      return Promise.resolve().then(() => page ? page.confirmLeave() : true).then(ok => {
        if (!ok || transaction.done || this.$route !== transaction.route || (page && this.aiConfigPage !== page)) {
          this.finishConfigBack(transaction)
          return
        }
        transaction.target = this.routeTrail[this.routeTrail.length - 1] || '/'
        this._configBackNavigating = true
        let navigation = this.navigateConfigBack(transaction)
        if (navigation && navigation.then) return navigation.then(() => this.finishConfigBack(transaction))
        if (!this.routeTrail.length && this.$route.path === '/') this.finishConfigBack(transaction)
      }).catch(() => this.finishConfigBack(transaction))
    },
    onClickBack: function () {
      if (this.handleAndroidBack()) return
      this.requestConfigBack(null)
    },
    resetDefaultConfigs: function () {
      let aiResetPermission = this.aiConfigPage ? this.aiConfigPage.confirmLeave() : Promise.resolve(true)
      aiResetPermission.then(ok => {
        if (!ok) {
          return
        }
        return $nativeApi.request('resetConfigs').then(resp => {
          if (resp && resp.success) {
            this.$store.commit('configChanged')
          } else if (!resp || !resp.cancelled) {
            this.$toast(resp && resp.error || '重置失败，请重新加载配置')
          }
        }).catch(() => this.$toast('重置失败，请重新加载配置'))
      })
    },
    resetPageConfigs: function () {
      let currentFields = this.$store.getters.getCurrentFields
      if (currentFields && currentFields.length > 0) {
        let aiPageResetPermission = this.aiConfigPage ? this.aiConfigPage.confirmLeave() : Promise.resolve(true)
        aiPageResetPermission.then(ok => {
          if (!ok) {
            return
          }
          return $nativeApi.request('resetPageConfigs', {
            resetFields: currentFields,
            prepend: this.$store.getters.getExtendPrepend
          }).then(resp => {
            if (resp && resp.success) {
              this.$store.commit('configChanged')
            } else if (!resp || !resp.cancelled) {
              this.$toast(resp && resp.error || '页面重置失败，请重新加载配置')
            }
          }).catch(() => this.$toast('页面重置失败，请重新加载配置'))
        })
      }
    },
    exportConfigs: function () {
      $app.invoke('exportConfigs')
    },
    restoreConfigs: function () {
      $app.invoke('restoreConfigs')
    },
    exportRuntimeStorage: function () {
      $app.invoke('exportRuntimeStorage')
    },
    restoreRuntimeStorage: function () {
      $app.invoke('restoreRuntimeStorage')
    },
    doUpdate: function () {
      $app.invoke('downloadUpdate')
    },
    getDialogContainer: function () {
      return document.querySelector('html')
    },
    registerResizeWindow: function () {
      $app.registerFunction('resizeWindow', ({ height, width }) => {
        let newHeight = window.innerWidth / width * height
        if (newHeight > currentHeight) {
          currentHeight = newHeight
          console.log('设置高度为：' + newHeight)
          document.getElementById('app').style.height = currentHeight + 'px'
        }
      })
    },
    registerAndroidBackHandler: function () {
      let self = this
      $app.registerFunction('onAndroidBack', function (request) {
        if (!request || !Number.isFinite(request.requestId) || !Number.isFinite(request.deadline) ||
            request.requestId <= (self._androidBackSerial || 0) || Date.now() >= request.deadline) return false
        self._androidBackSerial = request.requestId
        let route = self.$route
        let handled = !!(self.showConfigSearch || self.showMenuDialog || self.aiConfigPage || route.path !== '/')
        let completed = false
        // claim 前绑定共享身份；取消后迟到的 accepted 仍属于旧事务。
        let transaction = handled ? self.beginConfigBack() : null
        if (transaction) transaction.claims++
        let releaseClaim = () => {
          if (transaction && --transaction.claims === 0 && !transaction.started) self.finishConfigBack(transaction)
        }
        // 取得原生一次消费回执后才允许副作用；accepted 后不再走原生超时降级。
        try {
          $app.invoke('claimAndroidBack', {
            requestId: request.requestId, deadline: request.deadline, handled: handled
          }, function (receipt) {
            if (completed || !receipt || receipt.requestId !== request.requestId) return
            completed = true
            if (receipt.accepted === true && handled && self.$route === route &&
                !transaction.done && self._configBackTransaction === transaction) {
              if (!self.handleAndroidBack(transaction) && route.path !== '/') self.requestConfigBack(null, transaction)
            }
            releaseClaim()
          })
        } catch (error) {
          if (!completed) releaseClaim()
          completed = true
          console.log('返回桥接失败，等待原生降级')
        }
        return handled
      }, true)
    },
    delayRegisterIfBridgeNotReady: function () {
      if ($app.mock && !$app.delay_off) {
        console.log('bridge 未完成注册 等待')
        let self = this
        setTimeout(() => {
          self.delayRegisterIfBridgeNotReady()
        }, 10)
      }
      this.registerResizeWindow()
      this.registerAndroidBackHandler()
    }
  },
  computed: {
    menuTitle: function () {
      return this.$store.getters.getTitle || '配置管理'
    }
  },
  watch: {
    '$route': function (to, from) {
      let navigation = this._configNavigation
      this._configNavigation = null
      let previous = this.routeTrail[this.routeTrail.length - 1]
      if (navigation && navigation.method === 'replace') {
        // focus 与深链 fallback 的 replace 不增加来源。
      } else if (navigation && navigation.method === 'push') {
        if (from.matched && from.matched.length) this.routeTrail.push(from.fullPath)
      } else if (previous === to.fullPath) this.routeTrail.pop()
      else this.routeTrail = [] // 未知历史不能猜测为站内来源。
      this.finishConfigBack(this._configBackTransaction)
      if (this.showConfigSearch) this.showConfigSearch = false
      let drawer = this.$refs.configSearchDrawer
      if (drawer && typeof drawer.blurInput === 'function') drawer.blurInput()
      console.log('router changed from:', from.path, from.meta.index)
      console.log('router changed to:', to.path, to.meta.index)
      this.$store.commit('setIndex', to.meta.index)
      this.$store.commit('setTitle', to.meta.title || this.$store.getters.getTitleByPath(to.path))
      // this.transitionName = to.meta.index > from.meta.index ? 'view-push' : 'view-pop'
      this.transitionName = to.meta.index > from.meta.index ? 'slide-left' : 'slide-right'
      console.log('transitionName', this.transitionName)
      this.showBack = to.meta.index > 0
    },
  },
  mounted () {
    window.__allowLongPressCopy = this.allowLongPressCopy
    window.isLongPressCopyAllowed = function () { return window.__allowLongPressCopy === true }
    this.$store.commit('setIndex', 1)
    setTimeout(function () {
      console.log('mounted currentHeight:', currentHeight, 'window height:', window.innerHeight)
      if (window.innerHeight > currentHeight) {
        currentHeight = window.innerHeight
        document.getElementById('app').style.height = currentHeight + 'px'
      }
    }, 1200)
    console.log('准备注册 resizeWindow ' + (typeof $app) + ' ' + (typeof $app.registerFunction) + ' is mock?' + $app.mock)
    this.delayRegisterIfBridgeNotReady()
  }
})