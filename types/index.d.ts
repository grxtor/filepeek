/** The picture in the side pane. */
export type Preview = {
  path: string
  /** The image's real size in pixels. */
  width: number
  height: number
  /** The drawing box, in terminal cells. */
  columns?: number
  rows?: number
  /** In terminals without graphics: quadrant-block (▘▚▟…) cells. */
  cells?: string
  /** In Ghostty, kitty, iTerm2 and WezTerm: a downscaled PNG, base64. */
  png?: string
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    filepeek: { preview: Shaped<Preview | null>; recent: Shaped<string[]> }
  }
}
