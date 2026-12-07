import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'orval'

const webRoot = fileURLToPath(new URL('.', import.meta.url))

export function createContractConfig(outputDirectory = resolve(webRoot, 'src/contracts/generated')) {
  return defineConfig({
    ledger: {
      input: {
        target: resolve(webRoot, 'contracts/openapi.json')
      },
      output: {
        workspace: webRoot,
        target: resolve(outputDirectory, 'ledger.ts'),
        schemas: resolve(outputDirectory, 'model'),
        mode: 'split',
        client: 'axios-functions',
        clean: false,
        indexFiles: true,
        headers: true,
        baseUrl: '',
        urlEncodeParameters: true,
        tsconfig: resolve(webRoot, 'tsconfig.json'),
        override: {
          header: false,
          mutator: {
            path: '@/platform/http/generatedRequest',
            name: 'generatedRequest'
          },
          requestOptions: true,
          useDates: false,
          useBigInt: false
        }
      }
    }
  })
}

export default createContractConfig()
