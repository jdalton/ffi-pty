export const glibcAbi = Object.freeze({
  spawnAttrBytes: 336,
  fileActionsBytes: 80,
  sigsetBytes: 128,
  modeBytes: 4,
  reservedSignals: [32, 33],
})
export function assertSupportedGlibc(version?: string): void {
  const match = version?.match(/^(\d+)\.(\d+)/)
  if (
    !match ||
    Number(match[1]) < 2 ||
    (Number(match[1]) === 2 && Number(match[2]) < 34)
  ) {
    throw new Error(
      `The Linux FFI PTY backend requires glibc 2.34 or newer (found ${version ?? 'unknown'})`,
    )
  }
}
