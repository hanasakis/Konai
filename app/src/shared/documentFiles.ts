export const DOCUMENT_EXTENSIONS = [
  'md', 'markdown', 'mdown', 'mkd', 'mmd', 'text', 'txt', 'mdwn',
  'mdx', 'mdtxt', 'mdtext', 'apib', 'rmarkdown', 'rmd', 'qmd',
]

export function isDocumentFile(path: string): boolean {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase()
  return !!extension && DOCUMENT_EXTENSIONS.includes(extension)
}
