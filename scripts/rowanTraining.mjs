import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const [input, output, preset = 'standard', iterations] = process.argv.slice(2)
if (!input || !output || !['compact', 'standard', 'detail'].includes(preset))
  throw Error(
    'Usage: node scripts/rowanTraining.mjs Rowan.sftrain output [compact|standard|detail] [steps]',
  )

const harness = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    contents: String.raw`
      import wasm from './gaussian.wasm'
      import { optimizer, presets } from './splatTraining.js'
      import { trainingInput } from './trainingInputs.js'
      import { exportGaussians } from './twinData.js'

      function imageMetrics(target, prediction) {
        const { rgba, width, height } = target
        const shape = new Uint8Array(width * height)
        const background = [14, 21, 22]
        for (let i = 0; i < shape.length; i++) {
          shape[i] = +background.some((value, c) => Math.abs(rgba[4 * i + c] - value) >= 24)
        }
        let body = 0, bodyCount = 0, texture = 0, textureCount = 0
        for (let y = 1; y < height - 1; y++) {
          for (let x = 1; x < width - 1; x++) {
            const i = y * width + x
            if (!shape[i]) continue
            const p = i * 4
            const inner = shape[i - 1] && shape[i + 1] && shape[i - width] && shape[i + width]
            bodyCount++
            textureCount += inner
            for (let c = 0; c < 3; c++) {
              const difference = prediction[p + c] - rgba[p + c]
              body += difference ** 2
              if (!inner) continue
              const averageDifference = [p - 4, p + 4, p - 4 * width, p + 4 * width]
                .reduce((sum, at) => sum + prediction[at + c] - rgba[at + c], 0) / 4
              texture += (difference - averageDifference) ** 2
            }
          }
        }
        return {
          foregroundMse: body / (bodyCount * 3 * 255 ** 2),
          detailMse: texture / (textureCount * 3 * 255 ** 2),
        }
      }

      function panel(views) {
        const { width, height } = views[0].target
        const canvas = document.createElement('canvas')
        canvas.width = width * 3
        canvas.height = (height + 22) * views.length
        const context = canvas.getContext('2d')
        const labels = ['Initial splats', 'Optimized splats', 'Photo']
        context.font = '12px system-ui'
        views.forEach(({ target, before, after, name }, row) => {
          for (const [col, data] of [before, after, target.rgba].entries()) {
            const y = row * (height + 22)
            context.fillStyle = '#182622'
            context.fillRect(col * width, y, width, 22)
            context.fillStyle = '#fff'
            context.fillText(labels[col] + '  ·  ' + name, col * width + 8, y + 15)
            context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), col * width, y + 22)
          }
        })
        return canvas.toDataURL('image/png').split(',')[1]
      }

      const base64 = (bytes) => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(new Blob([bytes]))
      })

      globalThis.runRowan = async ({ raw, preset, iterations }) => {
        const setting = presets[preset]
        const steps = iterations || setting.steps
        const names = JSON.parse(raw).views.map(({ name }) => name)
        const source = await trainingInput('file', null, new File([raw], 'Rowan.sftrain'), preset)
        const trainer = await optimizer(wasm, { ...source, ...setting, steps })
        const frames = await Promise.all(names.map((_, i) => source.frame(i)))
        const before = [], after = [], shots = []
        const trainCount = trainer.trainCount
        function measure(deposit, phase) {
          frames.forEach((frame, i) => {
            const evaluation = trainer.measure(frame, true)
            const name = names[i]
            deposit.push({ name, mse: evaluation.mse, ...imageMetrics(frame, evaluation.rgba) })
            if (i === trainCount || i === trainCount + 4) {
              const j = i === trainCount ? 0 : 1
              shots[j] ??= { target: frame, name }
              shots[j][phase] = evaluation.rgba
            }
          })
        }
        measure(before, 'before')
        console.log('Initial held-out mean MSE', before.slice(trainCount).reduce((a, b) => a + b.mse, 0) / (frames.length - trainCount))
        const started = performance.now()
        for (let i = 0; i < steps; i++) {
          const loss = trainer.update(frames[i % trainCount])
          if ((i + 1) % 25 === 0) {
            console.log('Step', i + 1, 'of', steps, 'loss', loss.toFixed(5))
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
        }
        const fitSeconds = (performance.now() - started) / 1000
        measure(after, 'after')
        const summary = (rows) => {
          const keys = ['mse', 'foregroundMse', 'detailMse']
          const mean = Object.fromEntries(keys.map((key) => [key, rows.reduce((a, b) => a + b[key], 0) / rows.length]))
          return { ...mean, psnr: -10 * Math.log10(mean.mse) }
        }
        const report = {
          preset, steps, fitSeconds, initialSplats: source.seed.length / 12,
          width: frames[0].width, height: frames[0].height,
          train: { before: summary(before.slice(0, trainCount)), after: summary(after.slice(0, trainCount)) },
          holdout: { before: summary(before.slice(trainCount)), after: summary(after.slice(trainCount)) },
          trainViews: trainCount, heldoutViews: names.slice(trainCount),
          ...trainer.state, before, after,
        }
        const cloud = trainer.cloud()
        return { report, image: panel(shots), ply: await base64(exportGaussians(cloud.data, 'ply', cloud.sh)) }
      }
    `,
  },
  bundle: true,
  write: false,
  target: 'es2022',
  loader: { '.wasm': 'binary' },
})

const raw = await readFile(resolve(input), 'utf8')
const directory = resolve(output)
await mkdir(directory, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
try {
  const page = await browser.newPage()
  await page.context().setOffline(true)
  page.on('console', (message) => console.log(message.text()))
  await page.addScriptTag({ content: harness.outputFiles[0].text })
  const { report, image, ply } = await page.evaluate((args) => globalThis.runRowan(args), {
    raw,
    preset,
    iterations: iterations ? Number(iterations) : undefined,
  })
  await Promise.all([
    writeFile(resolve(directory, 'metrics.json'), JSON.stringify(report, null, 2)),
    writeFile(resolve(directory, 'comparison.png'), Buffer.from(image, 'base64')),
    writeFile(resolve(directory, 'Rowan-Trained.ply'), Buffer.from(ply, 'base64')),
  ])
  console.log(
    JSON.stringify(
      { fitSeconds: report.fitSeconds, holdout: report.holdout, train: report.train },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
