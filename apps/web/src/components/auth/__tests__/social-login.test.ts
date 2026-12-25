/** HU-111 · proveedores de login social configurables. */
jest.mock('@stackframe/stack', () => ({ useStackApp: () => ({}) }))
import { oauthProvidersFrom } from '../SocialLoginButtons'

it('lee los proveedores (default Google), ignora desconocidos y repetidos', () => {
  expect(oauthProvidersFrom(undefined)).toEqual(['google'])
  expect(oauthProvidersFrom('Google, apple ,apple,facebook')).toEqual(['google', 'apple'])
  expect(oauthProvidersFrom('')).toEqual([])
  expect(oauthProvidersFrom('apple')).toEqual(['apple'])
})
