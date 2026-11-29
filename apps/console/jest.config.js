/** @type {import('jest').Config} */
const config = {
  displayName: '@merkiai/console',
  testEnvironment: 'node',
  preset: 'ts-jest',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@merkiai/database/platform$': '<rootDir>/../../packages/database/src/platform/index.ts',
    '^@merkiai/database/platform/(.*)$': '<rootDir>/../../packages/database/src/platform/$1',
    '^@merkiai/i18n$': '<rootDir>/../../packages/i18n/src/index.ts',
    '^@merkiai/i18n/(.*)$': '<rootDir>/../../packages/i18n/src/$1',
  },
  testMatch: ['**/__tests__/**/*.test.ts', '**/*.test.ts'],
  collectCoverageFrom: ['src/lib/**/*.ts'],
}

module.exports = config
