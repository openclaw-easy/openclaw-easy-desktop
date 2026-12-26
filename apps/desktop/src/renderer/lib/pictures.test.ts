import { describe, expect, it } from 'vitest'
import { canCreatePictures } from './pictures'

const answer = (tools?: object[]) => async (method: string, params: object) => {
  expect([method, params]).toEqual(['tools.effective', { sessionKey: 'agent:main:main' }])
  return { groups: [], toolAccess: tools && { tools } }
}

describe('whether the assistant can create pictures', () => {
  it.each([
    ['a provider is set up', 'available', true],
    ['no provider offers it', 'unavailable', false],
    ['the user switched it off, so another provider would not help', 'excluded', null],
  ])('%s', async (_name, status, expected) => {
    const tools = [{ id: 'view_image', status: 'available' }, { id: 'image_generate', status }]
    expect(await canCreatePictures(answer(tools))).toBe(expected)
  })

  it('claims nothing when the Gateway does not say', async () => {
    expect(await canCreatePictures(answer())).toBe(null)
    expect(await canCreatePictures(answer([]))).toBe(null)
  })
})
