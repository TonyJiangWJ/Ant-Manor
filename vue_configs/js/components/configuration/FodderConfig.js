const FodderConfig = {
  name: 'FodderConfig',
  mixins: [mixin_common],
  data () {
    return {
      deprecatedCollapse: [],
      localTaskIdDirty: false,
      lastSyncedTaskIdList: null,
      configs: {
        fodder_btn: '',
        close_interval: '',
        chopping_board: '',
        farm_collect: '',
        feed_package_full: '饲料袋.*满.*|知道了',
        disable_if_achievement_done: true,
        fodder_task_list: '看看你的钱|休闲小游戏|账单|信用卡|家庭|数字公仔|全员装修|支付有礼|芝麻|商家积分|生活号看看|信用卡账单|花呗|淘金币|百度地图|淘宝视频|淘宝特价版|闲鱼|菜鸟|支付宝运动|助农专场|淘宝芭芭农场|淘宝签到|专场|饿了么农场|快手|逛一逛得90克饲料|点击试玩|救灾|地震|外卖红包|IP抽抽乐',
        fodder_task_id_list: 'FAMILY_VIEW_TASK|baiduditu|CAINIAOGUOGUO|SQM2023jifen|TAOBAO_tab2gzy|xyhd|TAOTEapp|KUAISHOU|ShanGoupinpai|IPchouchoule|202612GSDZ|llrw_'
      },
      validations: {
        fodder_task_list: {
          validate: () => false,
          message: v => {
            if (v) {
              let taskList = this.configs.fodder_task_list.split('|')
              if (taskList.filter(v => !v || v=='').length > 0) {
                return '有任务名称未填写，请正确输入'
              }
              if (taskList.filter(v => v == '.*').length > 0) {
                return '请勿使用通配符作为任务标题，请正确输入'
              }
            }
            return ''
          }
        },
        fodder_task_id_list: {
          validate: () => false,
          message: v => {
            if (v) {
              let taskIdList = this.configs.fodder_task_id_list.split('|')
              if (taskIdList.filter(item => !item || item == '').length > 0) {
                return '有任务ID片段未填写，请正确输入'
              }
              if (taskIdList.filter(item => item == '.*').length > 0) {
                return '请勿使用通配符作为任务ID，请正确输入'
              }
            }
            return ''
          }
        }
      }
    }
  },
  methods: {
    onConfigLoad (config) {
      let fodderConfig = config.fodder_config
      Object.keys(this.configs).forEach(key => {
        this.$set(this.configs, key, fodderConfig[key])
      })
      this.lastSyncedTaskIdList = fodderConfig.fodder_task_id_list
      this.$nextTick(() => {
        this.localTaskIdDirty = false
      })
    },
    onTaskIdInput (val) {
      if (this.lastSyncedTaskIdList !== null && val === this.lastSyncedTaskIdList) {
        return
      }
      this.localTaskIdDirty = true
    },
    applySyncedTaskIdList (val) {
      this.lastSyncedTaskIdList = val
      this.$set(this.configs, 'fodder_task_id_list', val)
      this.$nextTick(() => {
        this.localTaskIdDirty = false
      })
    },
    doSaveConfigs () {
      let newConfigs = this.filterErrorFields(this.configs)
      if (!this.localTaskIdDirty) {
        delete newConfigs.fodder_task_id_list
      }
      $app.invoke('saveExtendConfigs', { configs: newConfigs, prepend: 'fodder' })
      if (this.localTaskIdDirty) {
        this.lastSyncedTaskIdList = this.configs.fodder_task_id_list
      }
      this.localTaskIdDirty = false
    },
    refreshTaskIdFromStorage () {
      if (this.localTaskIdDirty) {
        return
      }
      $app.invoke('loadConfigs', {}, cfg => {
        if (this.localTaskIdDirty) {
          return
        }
        if (cfg && cfg.fodder_config && typeof cfg.fodder_config.fodder_task_id_list !== 'undefined') {
          this.applySyncedTaskIdList(cfg.fodder_config.fodder_task_id_list)
        }
      })
    },
    handleExternalConfigChanged (data) {
      if (this.localTaskIdDirty) {
        return
      }
      if (data && typeof data.fodder_task_id_list !== 'undefined') {
        this.applySyncedTaskIdList(data.fodder_task_id_list)
      } else {
        this.refreshTaskIdFromStorage()
      }
    },
    handleVisibilityChange () {
      if (typeof document !== 'undefined' && !document.hidden) {
        this.refreshTaskIdFromStorage()
      }
    },
    openGrayDetector: function () {
      $app.invoke('openGrayDetector', {})
    },
    openFodderTaskIdExtractor: function () {
      this.doSaveConfigs()
      this.localTaskIdDirty = false
      $app.invoke('openFodderTaskIdExtractor', {})
    },
  },
  mounted () {
    $app.registerFunction('onConfigActivityResume', this.refreshTaskIdFromStorage, true)
    $app.registerFunction('onExternalConfigChanged', this.handleExternalConfigChanged, true)
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', this.handleVisibilityChange)
    }
  },
  beforeDestroy () {
    $app.unregisterFunction('onConfigActivityResume')
    $app.unregisterFunction('onExternalConfigChanged')
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    }
  },
  template: `
  <div data-config-anchor="cfg-fodder-page">
    <tip-block style="margin: 0.5rem">区域输入框左滑可以通过滑块输入数值，也可以通过取色工具获取目标区域信息：<van-button style="margin-left: 0.4rem" plain hairline type="primary" size="mini" @click="openGrayDetector">打开取色工具</van-button></tip-block>
    <tip-block style="margin: 0.5rem">如支持ocr则将使用ocr识别领饲料入口</tip-block>
    <base64-image-viewer data-config-anchor="cfg-fodder-fodder_btn" title="领饲料按钮" v-model="configs.fodder_btn"/>
    <base64-image-viewer title="关闭按钮" v-model="configs.close_interval"/>
    <base64-image-viewer title="菜板" v-model="configs.chopping_board"/>
    <base64-image-viewer title="农场领取" v-model="configs.farm_collect"/>
    <van-cell center title="当期成就完成跳过做饭领食材" title-width="14rem" >
      <van-switch v-model="configs.disable_if_achievement_done" size="1.24rem" />
    </van-cell>
    <tip-block style="margin: 0.5rem">推荐配置：填写任务按钮ID片段（使用|分隔）。注意：自定义ID仅支持浏览类任务（进入并返回即可完成），需要二次操作的任务不支持。可启动悬浮窗工具实时标注并勾选写入：<van-button style="margin-left: 0.4rem" plain hairline type="primary" size="mini" @click="openFodderTaskIdExtractor">提取任务ID</van-button></tip-block>
    <van-field v-model="configs.fodder_task_id_list" label="任务按钮ID列表" label-width="8rem" type="text" placeholder="请使用|分隔按钮ID片段"
      :error-message="validationError.fodder_task_id_list" input-align="right" @input="onTaskIdInput" />
    <van-collapse v-model="deprecatedCollapse">
      <van-collapse-item name="deprecated_task_list" title="旧版任务标题配置（已过时）">
        <tip-block style="margin: 0.5rem">已过时：支付宝新版控件树已不再暴露任务标题文本，该配置仅保留用于旧版兼容及本地 OCR 兜底，日常请优先使用上方“任务按钮ID列表”。不同任务使用|分隔，仅限进入并返回即可完成的任务。</tip-block>
        <van-field v-model="configs.fodder_task_list" label="领饲料任务列表" label-width="8rem" type="text" placeholder="请使用|分隔任务"
          :error-message="validationError.fodder_task_list" input-align="right" />
      </van-collapse-item>
    </van-collapse>
    <van-field v-model="configs.feed_package_full" label="饲料袋已满" type="text" placeholder="请输入饲料袋已满控件文本" input-align="right" />
    <van-cell title="AI 答题服务配置" label="庄园与新村答题使用统一配置；旧渠道和凭据不会自动继承" is-link @click="$router.push('/advance/ai')" />
  </div>`
}