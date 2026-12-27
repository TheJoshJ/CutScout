import { access } from "node:fs/promises"

/**
 * Tells whether files can be reached. Windows takes 20 seconds to give up on a
 * network share that is switched off. Such a file counts as there, until an
 * earlier check has shown that it is not. onCorrection says that the answer was
 * wrong after all.
 */
export class FilePresence {
  private readonly checks = new Map<string, Promise<boolean>>()
  private readonly lastAnswers = new Map<string, boolean>()

  constructor(private readonly onCorrection: () => void, private readonly patienceMs = 1_000, private readonly open: (path: string) => Promise<unknown> = access) {}

  async isThere(path: string): Promise<boolean> {
    const check = this.check(path)
    let timer: NodeJS.Timeout | undefined
    const guess = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        const guessed = this.lastAnswers.get(path) ?? true
        resolve(guessed)
        void check.then((answer) => { if (answer !== guessed) this.onCorrection() })
      }, this.patienceMs)
    })
    return Promise.race([check, guess]).finally(() => clearTimeout(timer))
  }

  /** One check at a time for each file, because a slow one keeps a thread busy. */
  private check(path: string): Promise<boolean> {
    const running = this.checks.get(path)
    if (running) return running
    const check = this.open(path).then(() => true, () => false).then((answer) => {
      this.checks.delete(path)
      this.lastAnswers.set(path, answer)
      return answer
    })
    this.checks.set(path, check)
    return check
  }
}
