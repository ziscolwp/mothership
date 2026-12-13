// A mounted session owns one viewer, shared by its terminal, timeline and gallery.
export interface Selection {
  readonly paths: readonly string[]
  readonly index: number
}

const viewers = new Map<string, (selection: Selection) => void>()

export function listenForImage(id: string, show: (selection: Selection) => void): () => void {
  viewers.set(id, show)
  return () => {
    if (viewers.get(id) === show) viewers.delete(id)
  }
}

export function openImage(id: string, path: string, paths: readonly string[] = [path]): void {
  const index = paths.indexOf(path)
  viewers.get(id)?.(index === -1 ? { paths: [path], index: 0 } : { paths, index })
}

export const imageName = (path: string): string => path.split('/').pop() || 'Image'
