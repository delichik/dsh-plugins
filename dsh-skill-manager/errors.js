/** Shared expected-failure type for local and remote skill operations. */
export class SkillManagerError extends Error {
  constructor(code, message, status = 400, details) {
    super(message)
    this.name = 'SkillManagerError'
    this.code = code
    this.status = status
    if (details !== undefined) this.details = details
  }
}
