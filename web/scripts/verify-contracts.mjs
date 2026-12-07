import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { generate } from 'orval'
import { createContractConfig } from '../orval.config.ts'

const webRoot = fileURLToPath(new URL('../', import.meta.url))

async function filesIn(directory, allowMissing = false) {
  const files = new Map()

  async function visit(relativeDirectory) {
    let entries
    try {
      entries = await readdir(join(directory, relativeDirectory), { withFileTypes: true })
    } catch (error) {
      if (allowMissing && relativeDirectory === '' && error.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)) {
      const relativePath = join(relativeDirectory, entry.name)
      if (entry.isSymbolicLink()) throw new Error(`Refusing to follow generated-file symlink: ${relativePath}`)
      if (entry.isDirectory()) await visit(relativePath)
      else if (entry.isFile()) files.set(relativePath, await readFile(join(directory, relativePath)))
      else throw new Error(`Unsupported generated-file entry: ${relativePath}`)
    }
  }

  await visit('')
  return files
}

export async function compareGeneratedFiles(expectedDirectory, currentDirectory) {
  const [expected, current] = await Promise.all([
    filesIn(expectedDirectory),
    filesIn(currentDirectory, true)
  ])
  if (expected.size === 0) throw new Error('Generation produced no files; refusing to report a match')

  const paths = [...new Set([...expected.keys(), ...current.keys()])].sort()
  return paths.flatMap(path => {
    if (!expected.has(path)) return [{ path, reason: 'unexpected' }]
    if (!current.has(path)) return [{ path, reason: 'missing' }]
    if (!expected.get(path).equals(current.get(path))) return [{ path, reason: 'changed' }]
    return []
  })
}

export async function verifyContracts() {
  const workspaceDirectory = await mkdtemp(join(tmpdir(), 'personal-ledger-contracts-'))
  const temporaryDirectory = join(workspaceDirectory, 'generated')
  try {
    const config = createContractConfig(temporaryDirectory).ledger
    config.output.workspace = workspaceDirectory
    await generate(config, webRoot, { throwOnError: true, failOnWarnings: true })
    const differences = await compareGeneratedFiles(temporaryDirectory, resolve(webRoot, 'src/contracts/generated'))
    if (differences.length > 0) {
      for (const difference of differences) console.error(`${difference.reason}: ${difference.path}`)
      console.error('Contract generation differs. Current files were only read; no files were replaced or deleted.')
      return false
    }
    const files = await filesIn(temporaryDirectory)
    console.log(`Contract generation matches ${files.size} files. Current files were only read.`)
    return true
  } finally {
    await rm(workspaceDirectory, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (!await verifyContracts()) process.exitCode = 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
