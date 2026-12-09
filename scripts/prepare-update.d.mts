export interface ReleaseEnvelope { payload: string; signature: string }
export interface SignReleaseInput {
  version: string
  arch: 'x64' | 'arm64'
  installer: string
  privateKeyPath: string
  notes?: string
  publishedAt?: string
  baseURL?: string
}
export interface SignReleaseResult { envelope: ReleaseEnvelope }
export declare const ASSET_BASE: string
export declare const MAX_INSTALLER: number
export declare function createKeypair(directory: string): Promise<{ privateKeyPath: string; publicKeyPath: string; publicKey: string }>
export declare function parseArguments(argv: string[]): Record<string, string>
export declare function signRelease(input: SignReleaseInput): Promise<SignReleaseResult>
export declare function writeManifest(output: string, envelope: ReleaseEnvelope): Promise<void>
