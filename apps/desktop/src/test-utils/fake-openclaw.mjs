// Stands in for `openclaw` in the tests that start one. What each run does comes
// from plan.json next to the journal; every run appends what happened to it.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const dir = process.env.FAKE_GATEWAY_DIR
const journal = path.join(dir, 'journal.jsonl')
const note = (event) => fs.appendFileSync(journal, JSON.stringify({ ...event, pid: process.pid }) + '\n')
const args = process.argv.slice(2)

const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'))

if (args[0] === 'doctor') {
  note({ event: 'doctor', args })
  if (plan.doctorMs) {
    await new Promise((resolve) => setTimeout(resolve, plan.doctorMs))
    note({ event: 'upgraded' })
  }
  process.exit(plan.doctorExitCode ?? 0)
}

if (args[0] !== 'gateway' || args[1] !== 'run') {
  note({ event: 'command', args })
  process.exit(plan.commandExitCode ?? 0)
}

const { runs } = plan
const previous = fs.existsSync(journal)
  ? fs.readFileSync(journal, 'utf8').split('\n').filter((line) => line.includes('"event":"run"')).length
  : 0
const run = runs[Math.min(previous, runs.length - 1)]

// Like OpenClaw, which upgrades its databases before it listens, and finishes that
// before it follows a request to stop.
const upgraded = !run.upgradeMs
  ? undefined
  : new Promise((resolve) => setTimeout(resolve, run.upgradeMs)).then(() => note({ event: 'upgraded' }))

const stop = async (how) => {
  if (run.ignoreStop) return
  await upgraded
  setTimeout(() => {
    note({ event: 'clean-stop', how })
    process.exit(0)
  }, run.stopMs ?? 0)
}
process.on('SIGTERM', () => stop('signal'))
process.stdin.on('end', () => stop('stdin')).resume()

// Only now, so that a test that waits for this can stop the run right away.
note({ event: 'run', lifeline: process.env.OPENCLAW_GATEWAY_HOST_LIFELINE })

if (run.exitCode !== undefined) {
  if (run.stderr) console.error(run.stderr)
  process.exit(run.exitCode)
}

await upgraded
const beganAt = Date.now()
http
  .createServer((req, res) => {
    if (run.legacy) return res.end('<html></html>')
    const started = Date.now() - beganAt >= (run.startMs ?? 0)
    res.statusCode = started ? 200 : 503
    res.end(JSON.stringify({ ok: started, status: started ? 'started' : 'starting' }))
    if (started && run.crashAfterMs !== undefined) setTimeout(() => process.exit(1), run.crashAfterMs)
  })
  .listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1')
