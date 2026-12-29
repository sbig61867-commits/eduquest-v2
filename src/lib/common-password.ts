import passwords from './common-passwords.json'

// Compare only the whole candidate. Never transform the password sent to Auth.
const common = new Set(passwords)

export function isCommonPassword(password: string): boolean {
  const value = password.normalize('NFKC').toLowerCase()
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\s_-]/gu, '')
  if (!value || /^(.{1,4})\1+$/u.test(value)) return true
  if (common.has(value)) return true
  const base = value.replace(/[!@#$%&*?.+]{1,8}$/u, '')
  return common.has(base) || common.has(base.replace(/[!@#$%&*?.+]{0,8}[0-9]{1,8}$/u, ''))
}
