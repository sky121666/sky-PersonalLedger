import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const document = JSON.parse(readFileSync(new URL('../../../contracts/openapi.json', import.meta.url), 'utf8'))

export async function schemaValidator() {
  const localRequire = createRequire(import.meta.url)
  const fromOrval = createRequire(localRequire.resolve('orval'))
  const fromParser = createRequire(fromOrval.resolve('@scalar/openapi-parser'))
  const fromValidator = createRequire(fromParser.resolve('@scalar/openapi-validator'))
  const module = await import(pathToFileURL(fromValidator.resolve('@scalar/json-schema-validator')).href)
  return (schema: Record<string, unknown>, value: unknown): boolean => module.validate({ value }, {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: { value: schema },
    required: ['value'],
    components: document.components
  }).valid
}
