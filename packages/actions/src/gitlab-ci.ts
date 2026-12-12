import { readFileSync } from 'node:fs'
import process from 'node:process'
import { runGitlabCi } from './gitlab'

async function main() {
  const outcome = await runGitlabCi(process.env, () => readFileSync('/etc/pulls-review/analysis.json', 'utf8'), async (...args) => {
    const { runLlmAnalysis } = await import('@pulls.review/core/llm')
    return runLlmAnalysis(...args)
  })
  process.stdout.write(`${outcome.message}\n`)
  if (!outcome.ok)
    process.exitCode = 1
}

main().catch(() => {
  process.exitCode = 1
})
