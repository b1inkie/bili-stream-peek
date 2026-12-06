import { argumentsOf, pathsFor, lock, stopOwned } from './runtime.mjs'
try {
  const options = argumentsOf()
  const paths = pathsFor(options.service, options.name)
  const unlock = await lock(paths)
  try {
    const result = await stopOwned(paths, options)
    console.log(JSON.stringify({ ok: true, ...result, service: options.service, name: options.name }))
  } finally { await unlock() }
} catch (error) { console.error(`[service] ${error.message}`); process.exitCode = 1 }
