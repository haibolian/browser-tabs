export const iconCacheName = 'blank:site-icons:v1'
export const iconPath = '__blank_site_icon__/'

// Cache API 只接受 HTTP(S) 键。该键仅用于本地查找，绝不作为网络地址请求。
export function iconKey(id: string) {
  return `https://blank-icons.invalid/${id}`
}
