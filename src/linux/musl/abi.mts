// musl include/spawn.h and bits/alltypes.h, LP64 (x64 and ARM64):
// attr = 8 + two 128-byte sigsets + 8 + pointer + 56-byte pad = 336.
// actions = two ints + pointer + sixteen ints = 80. Never inspect their fields.
export const muslAbi = Object.freeze({
  spawnAttrBytes: 336,
  fileActionsBytes: 80,
  sigsetBytes: 128,
  modeBytes: 4,
  reservedSignals: [32, 33, 34],
})
export function muslLibrary(architecture: string): string {
  if (architecture === 'x64') return '/lib/ld-musl-x86_64.so.1'
  if (architecture === 'arm64') return '/lib/ld-musl-aarch64.so.1'
  throw new Error(`Unsupported musl architecture: ${architecture}`)
}
