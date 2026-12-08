import { spawnSync } from 'node:child_process'
import { loadEnv } from 'vite'

const env = loadEnv('production', process.cwd(), 'VITE_')
const problems = []
let domain = ''
try {
  const api = new URL(env.VITE_API_BASE ?? '')
  if (api.protocol !== 'https:' || !api.hostname.startsWith('api.')) throw new Error()
  domain = api.hostname.slice('api.'.length)
} catch {
  problems.push('VITE_API_BASE must be https://api.<domain>.')
}
if (!env.VITE_GOOGLE_CLIENT_ID) problems.push('VITE_GOOGLE_CLIENT_ID is empty: Google sign-in would not show.')
if (!env.VITE_TURNSTILE_SITEKEY || env.VITE_TURNSTILE_SITEKEY.startsWith('1x0000')) {
  problems.push("VITE_TURNSTILE_SITEKEY must be the site key made for lab.<domain>, not Cloudflare's test key.")
}
if (problems.length) {
  console.error(`admin/.env.production isn't ready (start from .env.production.example):\n- ${problems.join('\n- ')}`)
  process.exit(1)
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm', ['run', 'build'])
run('npx', ['wrangler', 'deploy', '--domain', `lab.${domain}`])
console.log(`\nThe admin console is live at https://lab.${domain}`)
