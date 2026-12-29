import { describe, expect, it } from 'vitest'
import { isCommonPassword } from '@/lib/common-password'

describe('local password check for new passwords', () => {
  it.each([
    'Password', 'P@ssw0rd!', 'ADMIN123', 'Welcome@2026!', 'qwertyuiop',
    '12345678', '٠١٢٣٤٥٦٧٨٩', '۱۲۳۴۵۶۷۸', 'كلمة المرور', 'تجربتجرب',
    '11111111', '    '.repeat(3), 'Tilmoo2026', 'ＡＢＣＤ１２３４',
  ])('rejects common choice %#', password => {
    expect(isCommonPassword(password)).toBe(true)
  })

  it.each(['violet-welcome-in-June-94', 'شجرة خضراء فوق الجبل ٧٥', 'P8!z_v2Q'])(
    'does not blacklist substrings or change a password %#', password => {
      expect(isCommonPassword(password)).toBe(false)
    },
  )
})
