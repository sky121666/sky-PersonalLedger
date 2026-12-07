export function iconImageCSS(url: URL, svg: string) {
  const prefix = url.pathname.slice(1, -4)
  return (url.searchParams.get('icons') || '').split(',').map(name =>
    `.icon--${prefix}--${name} { background-image: url("data:image/svg+xml,${encodeURIComponent(svg)}"); }`,
  ).join('\n')
}
