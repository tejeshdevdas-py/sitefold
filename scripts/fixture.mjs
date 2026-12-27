// Rebuild the tiny synthetic USDZ used by the macOS and iOS simulator checks.
// Its rectangular shell matches the four-room example in src/sampleFloor.js.
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'

const { outputFiles } = await build({
  write: false,
  bundle: true,
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { BoxGeometry, CanvasTexture, Mesh, MeshStandardMaterial, Scene } from 'three'
      import { USDZExporter } from 'three/addons/exporters/USDZExporter.js'
      window.fixture = async () => {
        const texture = document.createElement('canvas')
        texture.width = texture.height = 64
        const ctx = texture.getContext('2d')
        ctx.fillStyle = '#c37860'
        ctx.fillRect(0,0,64,64)
        ctx.fillStyle = '#ecd6bc'
        for(let i=0;i<64;i+=8){
          ctx.fillRect(0,i,64,1)
          for(let j= (i%16);j<64;j+=16) ctx.fillRect(j,i,1,8)
        }
        const scene = new Scene()
        const material = new MeshStandardMaterial({map: new CanvasTexture(texture)})
        const box = new Mesh(new BoxGeometry(8.8,2.7,7.5), material)
        box.rotation.y = 0.6
        box.position.set(1,1.35,-3)
        scene.add(box)
        scene.updateMatrixWorld()
        const bytes = await new USDZExporter().parseAsync(scene, {
          includeAnchoringProperties:false,quickLookCompatible:true
        })
        return Array.from(new Uint8Array(bytes))
      }
    `,
  },
})
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
try {
  const page = await browser.newPage({ offline: true })
  await page.addScriptTag({ content: outputFiles[0].text })
  const bytes = Buffer.from(await page.evaluate(() => window.fixture()))
  await writeFile(new URL('../ios/Tests/Rooms.usdz', import.meta.url), bytes)
  console.log('Created Rooms.usdz', bytes.length, 'bytes')
} finally {
  await browser.close()
}
