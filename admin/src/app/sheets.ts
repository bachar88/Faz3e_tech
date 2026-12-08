export const loadRequestSheet = () => import('../screens/RequestSheet')
export const loadComposer = () => import('../screens/Composer')
export const loadHelperPanel = () => import('../screens/HelperPanel')

export function prefetchSheets(): void {
  void loadRequestSheet()
  void loadComposer()
  void loadHelperPanel()
}
