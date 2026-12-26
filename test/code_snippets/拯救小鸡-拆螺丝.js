let currentEngine = engines.myEngine()
let runningEngines = engines.all()
let runningSize = runningEngines.length
let currentSource = currentEngine.getSource() + ''
if (runningSize > 1) {
  runningEngines.forEach(compareEngine => {
    let compareSource = compareEngine.getSource() + ''
    if (currentEngine.id !== compareEngine.id && compareSource === currentSource) {
      // 强制关闭同名的脚本
      compareEngine.forceStop()
    }
  })
}
importClass(java.util.ArrayList)
importClass(java.util.Arrays)
importClass(org.opencv.android.Utils)
importClass(org.opencv.calib3d.Calib3d)
importClass(org.opencv.core.Core)
importClass(org.opencv.core.CvType)
importClass(org.opencv.core.Mat)
importClass(org.opencv.core.MatOfDMatch)
importClass(org.opencv.core.MatOfFloat)
importClass(org.opencv.core.MatOfInt)
importClass(org.opencv.core.MatOfKeyPoint)
importClass(org.opencv.core.MatOfPoint2f)
importClass(org.opencv.core.KeyPoint)
importClass(org.opencv.core.Point)
importClass(org.opencv.core.Scalar)
importClass(org.opencv.core.Size)
importClass(org.opencv.features2d.DescriptorMatcher)
importClass(org.opencv.imgcodecs.Imgcodecs)
importClass(org.opencv.imgproc.Imgproc)
requestScreenCapture()
auto.waitFor()

let image = captureScreen()
let rgbImg = images.copy(image)
let tmpImg = images.medianBlur(image, 1)
let grayImgInfo = images.grayscale(tmpImg)
let findBalls = images.findCircles(
  grayImgInfo,
  {
    param1: 50,
    param2: 30,
    minRadius: 35,
    maxRadius: 45,
    minDst: 30
  }
)
let COLORS_MEDIAN = {
  'red': [127, 130],
  'orange': [150, 155],
  'blue': [140, 145],
  'yellow': [180, 185],
  'green': [133, 136],

  'gray': [140, 144],
  'purple': [160, 165],
  'pink': [],
}
let targetColor = 'purple'
let operateCount = 0
function mediaInRange (median) {
  return median >= COLORS_MEDIAN[targetColor][0] && median <= COLORS_MEDIAN[targetColor][1]
}
let rectRate = 0.85

image.recycle()
tmpImg.recycle()
grayImgInfo.recycle()
let offset = -getStatusBarHeightCompat()
console.log('找到的圆:', JSON.stringify(findBalls))
findBalls.forEach(circle => {
  let circleImg = images.clip(rgbImg, circle.x - circle.radius * rectRate, circle.y - circle.radius * rectRate, circle.radius * 2, circle.radius * 2 * rectRate * rectRate)
  circle.median = getMedian(circleImg)
  if (operateCount < 3 && operateClickIfNeeded(circle)) {
    operateCount++
    sleep(100)
  }
  circleImg.recycle()
})
rgbImg.recycle()
let canvasWindow = floaty.rawWindow(
  <canvas id="canvas" layout_weight="1" />
)

canvasWindow.setSize(device.width, device.height)
canvasWindow.setPosition(0, 0)
canvasWindow.setTouchable(false)

let Typeface = android.graphics.Typeface
let paint = new Paint()
paint.setStrokeWidth(1)
paint.setTypeface(Typeface.DEFAULT_BOLD)
paint.setTextAlign(Paint.Align.LEFT)
paint.setAntiAlias(true)
paint.setStrokeJoin(Paint.Join.ROUND)
paint.setDither(true)
paint.setTextSize(30)
canvasWindow.canvas.on('draw', function (canvas) {

  canvas.drawColor(0xFFFFFF, android.graphics.PorterDuff.Mode.CLEAR)
  for (let i = 0; i < findBalls.length; i++) {
    let circle = findBalls[i]
    drawCircleAndText(circle.radius.toFixed(2) + ' ' + circle.median, { x: circle.x, y: circle.y, radius: circle.radius }, '#00ff00', canvas, paint)
    drawRectAndText('', [circle.x - circle.radius * rectRate, circle.y - circle.radius * rectRate, circle.radius * 2 * rectRate * rectRate, circle.radius * 2 * rectRate * rectRate], '#00ff00', canvas, paint)
  }
})

setTimeout(() => { exit() }, 10000)

function getStatusBarHeightCompat () {
  let result = 0
  let resId = context.getResources().getIdentifier("status_bar_height", "dimen", "android")
  if (resId > 0) {
    result = context.getResources().getDimensionPixelOffset(resId)
  }
  if (result <= 0) {
    result = context.getResources().getDimensionPixelOffset(R.dimen.dimen_25dp)
  }
  return result
}


function drawCircleAndText (desc, circleInfo, colorStr, canvas, paint) {
  let color = colors.parseColor(colorStr)

  // 文字背景阴影色
  paint.setARGB(255, 136, 136, 136)
  drawText(desc, { x: circleInfo.x + 2, y: circleInfo.y - 2 }, canvas, paint)
  // 文字反色
  paint.setARGB(255, 255 - (color >> 16 & 0xff), 255 - (color >> 8 & 0xff), 255 - (color & 0xff))
  drawText(desc, { x: circleInfo.x, y: circleInfo.y }, canvas, paint)
  paint.setStrokeWidth(3)
  paint.setStyle(Paint.Style.STROKE)
  paint.setARGB(255, color >> 16 & 0xff, color >> 8 & 0xff, color & 0xff)
  canvas.drawCircle(circleInfo.x, circleInfo.y + offset, circleInfo.radius, paint)
}

function drawText (text, position, canvas, paint, colorStr, textSize) {
  textSize = textSize || 20
  paint.setStrokeWidth(1)
  paint.setStyle(Paint.Style.FILL)
  paint.setTextSize(textSize)

  // 文字背景阴影色
  paint.setARGB(255, 136, 136, 136)
  canvas.drawText(text, position.x + 2, position.y + offset - 2, paint)
  if (colorStr) {
    let color = colors.parseColor(colorStr)
    paint.setARGB(255, color >> 16 & 0xff, color >> 8 & 0xff, color & 0xff)
  } else {
    paint.setARGB(255, 0, 0, 255)
  }
  canvas.drawText(text, position.x, position.y + offset, paint)
}
function drawRectAndText (desc, position, colorStr, canvas, paint) {
  let color = colors.parseColor(colorStr)

  paint.setStrokeWidth(1)
  paint.setStyle(Paint.Style.STROKE)
  paint.setARGB(255, color >> 16 & 0xff, color >> 8 & 0xff, color & 0xff)
  canvas.drawRect(convertArrayToRect(position), paint)
  paint.setStrokeWidth(1)
  paint.setTextSize(20)
  paint.setStyle(Paint.Style.FILL)
  // 文字背景阴影色
  paint.setARGB(255, 136, 136, 136)
  canvas.drawText(desc, position[0] + 2, position[1] + offset - 2, paint)
  // 为文字设置反色
  paint.setARGB(255, 255 - (color >> 16 & 0xff), 255 - (color >> 8 & 0xff), 255 - (color & 0xff))
  canvas.drawText(desc, position[0], position[1] + offset, paint)
  paint.setTextSize(10)
  paint.setStrokeWidth(1)
  paint.setARGB(255, 0, 0, 0)
}

function convertArrayToRect (a) {
  // origin array left top width height
  // left top right bottom
  return new android.graphics.Rect(a[0], a[1] + offset, (a[0] + a[2]), (a[1] + offset + a[3]))
}
function getMedian (img) {
  let mat = img.mat
  let mask = new Mat()
  let histSize = new MatOfInt([256])
  let ranges = new MatOfFloat([0, 256])

  // 分别处理三个通道
  let medians = []

  // 处理通道0、1、2（BGR或RGB）
  for (let channel = 0; channel < 3; channel++) {
    let channels = new MatOfInt([channel])
    let hist = new Mat(256, 1, CvType.CV_8UC1)

    // 计算当前通道的直方图
    Imgproc.calcHist(Arrays.asList(mat), channels, mask, hist, histSize, ranges)

    let t = mat.rows() * mat.cols() / 2.0
    let total = 0
    let med = -1

    // 查找当前通道的中值
    for (let row = 0; row < hist.rows(); row++) {
      let val = hist.get(row, 0)[0]
      if ((total <= t) && (total + val >= t)) {
        med = row
        break
      }
      total += val
    }

    medians.push(med)
  }

  // 合成三个通道的中值为一个数值
  // 方法1: 取平均值
  let combinedMedian = Math.round((medians[0] + medians[1] + medians[2]) / 3)

  // 或者方法2: 加权合成（可根据需要调整权重）
  // let combinedMedian = Math.round(0.299 * medians[0] + 0.587 * medians[1] + 0.114 * medians[2])

  return combinedMedian
}
function inOperationRange (circle) {
  return circle.y >= 900 && circle.y <= 2800
}
function operateClickIfNeeded (circle) {
  if (inOperationRange(circle) && mediaInRange(circle.median)) {
    click(circle.x, circle.y)
    console.log('点击目标区域', circle.median, circle.x, circle.y)
    return true
  }
  return false
}