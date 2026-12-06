/** @type {import('jest').Config} */
const config = {
  displayName: '@merkiai/pos',
  testEnvironment: 'node',
  preset: 'ts-jest',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@merkiai/database$': '<rootDir>/../../packages/database/src/index.ts',
    '^@merkiai/database/pos$': '<rootDir>/../../packages/database/src/pos/index.ts',
    '^@merkiai/i18n$': '<rootDir>/../../packages/i18n/src/index.ts',
    '^@merkiai/i18n/(.*)$': '<rootDir>/../../packages/i18n/src/$1',
  },
  testMatch: ['**/__tests__/**/*.test.ts'],
}

module.exports = config
