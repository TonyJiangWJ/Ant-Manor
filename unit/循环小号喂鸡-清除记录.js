
let singletonRequire = require('../lib/SingletonRequirer.js')(runtime, this)
let storageFactory = singletonRequire('StorageFactory')

let CHICKEN_CYCLE_DONE = 'CHICKEN_CYCLE_DONE'
storageFactory.initFactoryByKey(CHICKEN_CYCLE_DONE, {})
storageFactory.updateValueByKey(CHICKEN_CYCLE_DONE, {})
