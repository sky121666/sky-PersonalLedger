import type { Manifest } from 'vite'

export type BuildManifest = Manifest
export function routeSources(routerSource: string, routerFile?: string): string[]
export function staticResources(manifest: BuildManifest, entry: string, seen?: Set<string>): Set<string>
export function verifyLoadingGraph(manifest: BuildManifest, routes: string[], files: Set<string>): void
export function productionDocumentUrl(base: string, appUrl: string): URL
export function isApplicationApi(reference: string, appUrl: string | URL): boolean
export function buildResourcePath(reference: string, base: string, documentUrl: string | URL): string | null
export function acceptResourceResponse(received: Map<string, string>, file: string, status: number, mime: string): string | null
export function verifyHtmlEntry(manifest: BuildManifest, files: Set<string>, html: string, base?: string): Set<string>
