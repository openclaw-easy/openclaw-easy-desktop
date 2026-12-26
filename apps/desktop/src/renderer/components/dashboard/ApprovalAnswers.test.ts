import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Approval } from '../../gateway/approvals'
import i18n from '../../i18n'
import { ApprovalAnswers } from './ApprovalAnswers'

const show = (approval: Partial<Approval>) =>
  renderToStaticMarkup(
    createElement(ApprovalAnswers, {
      approval: { id: 'a', kind: 'exec', critical: false, decisions: ['allow-once', 'allow-always', 'deny'], createdAtMs: 0, expiresAtMs: 1, ...approval },
      disabled: false,
      failed: false,
      onAnswer: () => undefined,
    }),
  )
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)/g)].map(([, label]) => label)

it('reaches "Deny" first and "Always allow" last with the Tab key', () => {
  expect(buttons(show({}))).toEqual(['approvals.deny', 'approvals.allowOnce', 'approvals.alwaysAllow'].map((key) => i18n.t(key)))
  expect(buttons(show({ decisions: ['allow-once', 'deny'] }))).toEqual([i18n.t('approvals.deny'), i18n.t('approvals.allowOnce')])
})

it('says how far "Always allow" reaches', () => {
  expect(show({ kind: 'exec' })).toContain(i18n.t('approvals.alwaysCommand'))
  expect(show({ kind: 'plugin' })).toContain(i18n.t('approvals.alwaysAction'))
  expect(show({ decisions: ['allow-once', 'deny'] })).not.toContain(i18n.t('approvals.alwaysCommand'))
})
