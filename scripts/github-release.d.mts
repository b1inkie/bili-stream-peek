export interface ReleaseFile { name: string; size: number; url: string; sha512: string; arch: string; platform?: string }
export interface ReleaseManifest { version: string; notes: string; files: ReleaseFile[] }
export interface ReleaseEnvelope { payload: string; signature: string }
export interface GitHubAsset { name: string; size: number; browser_download_url: string; state: string; digest?: string }
export declare const REPOSITORY: string
export declare const REPOSITORY_URL: string
export declare const MANIFEST_URL: string
export declare const MANIFEST_API_URL: string
export declare const VERSION: RegExp
export declare function git(args: string[], options?: object): string
export declare function resolveToken(): string
export declare function githubRequest(path: string, token: string, options?: object): any
export declare function digestFile(path: string, algorithm: string): Promise<string>
export declare function loadRelease(version: string, arch?: string): Promise<{ envelope: ReleaseEnvelope; manifest: ReleaseManifest; file: ReleaseFile; installer: string; sha256: string }>
export declare function checkSource(version?: string): string
export declare function verifyRemoteAsset(asset: GitHubAsset | undefined, file: ReleaseFile, sha256: string, draft?: boolean): void
export declare function releaseBody(manifest: Pick<ReleaseManifest, 'notes' | 'files'>): string
