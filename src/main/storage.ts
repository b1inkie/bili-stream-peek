import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { emptyWorkspace, workspaceSchema, type Workspace } from '../shared/contracts'

export class WorkspaceStore {
  private queue: Promise<void> = Promise.resolve()
  constructor(private file: string) {}
  async load(): Promise<Workspace> {
    try { return workspaceSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyWorkspace()
      throw new Error('布局文件无法读取；原文件已保留，未覆盖。请检查用户数据目录。')
    }
  }
  save(input: Workspace): Promise<void> {
    const workspace = workspaceSchema.parse(input)
    const operation = this.queue.catch(() => {}).then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      await writeFile(`${this.file}.tmp`, JSON.stringify(workspace, null, 2), 'utf8')
      await rename(`${this.file}.tmp`, this.file)
    })
    this.queue = operation
    return operation
  }
  async flush(): Promise<void> { await this.queue }
}
