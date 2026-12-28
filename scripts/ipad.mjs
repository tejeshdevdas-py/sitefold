// Assemble a standalone app playground from exactly the native app sources.
// Keep the self-contained editor in the package so it can also run offline.
import { cp, mkdir, readdir, copyFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dest = resolve(process.argv[2] || 'Sitefold.swiftpm')
if (basename(dest) !== 'Sitefold.swiftpm') throw Error('Specify a new Sitefold.swiftpm path')
await mkdir(dirname(dest), { recursive: true })
await mkdir(dest)
await include('ios/Sitefold/PrivacyInfo.xcprivacy')
async function include(file) {
  await copyFile(resolve(root, file), resolve(dest, basename(file)))
}
for (const path of ['ios/Playground/Package.swift', 'dist/Sitefold.html', 'LICENSE', 'THIRD_PARTY.txt'])
  await include(path)
for (const name of await readdir(resolve(root, 'ios/Sitefold')))
  if (name.endsWith('.swift')) await include('ios/Sitefold/' + name)
await cp(resolve(root, 'ios/Vision'), resolve(dest, 'Vision'), { recursive: true })
await cp(resolve(root, 'ios/Sitefold/Assets.xcassets'), resolve(dest, 'Assets.xcassets'), {
  recursive: true,
})
console.log('Created', dest)
