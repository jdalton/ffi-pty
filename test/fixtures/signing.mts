export const signingEnv = {
  GITHUB_REPOSITORY: 'jdalton/ffi-pty',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  AZURE_TENANT_ID: '11111111-1111-1111-1111-111111111111',
  AZURE_CLIENT_ID: '22222222-2222-2222-2222-222222222222',
  AZURE_ARTIFACT_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
  AZURE_ARTIFACT_SIGNING_ACCOUNT_NAME: 'jdalton',
  AZURE_ARTIFACT_SIGNING_CERTIFICATE_PROFILE_NAME: 'ffi-pty',
}
export function peFixture(arch = 'x64'): Buffer {
  const bytes = Buffer.alloc(128)
  bytes.write('MZ')
  bytes.writeUInt32LE(64, 0x3c)
  bytes.writeUInt32LE(0x45_50, 64)
  bytes.writeUInt16LE(arch === 'x64' ? 0x86_64 : 0xaa_64, 68)
  return bytes
}
