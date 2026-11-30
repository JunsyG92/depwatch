import { describe, expect, it } from 'vitest'
import { compareVersions, constraintAllows, isStable, maxVersion, updateType, versionFromConstraint } from '../src/main/core/versions'

describe('versions', () => {
  it('compares across ecosystems', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0)
    expect(compareVersions('2.0.0-rc1', '2.0.0')).toBeLessThan(0)
    expect(compareVersions('5.3.20.RELEASE', '5.3.20')).toBe(0)
    expect(compareVersions('1.0.0+incompatible', '1.0.0')).toBe(0)
  })

  it('detects pre-releases', () => {
    expect(isStable('4.0.0-M1')).toBe(false)
    expect(isStable('2.0.0rc1')).toBe(false)
    expect(isStable('1.0-SNAPSHOT')).toBe(false)
    expect(isStable('3.2.1.Final')).toBe(true)
    expect(isStable('1.0.post1')).toBe(true)
    expect(isStable('1.15.4-x86_64-linux')).toBe(true)
  })

  it('picks the highest stable version', () => {
    expect(maxVersion(['1.2.0', '2.0.0-beta.1', '1.10.3', 'garbage'])).toBe('1.10.3')
  })

  it('classifies update gaps', () => {
    expect(updateType('1.2.3', '1.2.4')).toBe('patch')
    expect(updateType('1.2.3', '1.4.0')).toBe('minor')
    expect(updateType('1.2.3', '3.0.0')).toBe('major')
    expect(updateType('0.4.1', '0.5.0')).toBe('major')
    expect(updateType('2.0.0', '2.0.0')).toBe('none')
    expect(updateType('3.0.0', '2.9.0')).toBe('none')
    expect(updateType(undefined, '1.0.0')).toBe('unknown')
  })

  it('derives a version from a constraint', () => {
    expect(versionFromConstraint('1.2.3')).toEqual({ version: '1.2.3', exact: true })
    expect(versionFromConstraint('==2.31.0')).toEqual({ version: '2.31.0', exact: true })
    expect(versionFromConstraint('[1.4.0]')).toEqual({ version: '1.4.0', exact: true })
    expect(versionFromConstraint('^4.17.0')).toEqual({ version: '4.17.0', exact: false })
    expect(versionFromConstraint('>=3.9,<4')).toEqual({ version: '3.9', exact: false })
    expect(versionFromConstraint('^8.1|^8.2')).toEqual({ version: '8.1', exact: false })
    expect(versionFromConstraint('~> 7.0')).toEqual({ version: '7.0', exact: false })
    expect(versionFromConstraint('1.2.x')).toEqual({ version: '1.2', exact: false })
    expect(versionFromConstraint('*')).toBeNull()
    expect(versionFromConstraint('<2')).toBeNull()
  })

  it('knows when a range already accepts the latest version', () => {
    expect(constraintAllows('npm', '^4.0.0', '4.3.5')).toBe(true)
    expect(constraintAllows('npm', '~4.0.0', '4.3.5')).toBe(false)
    expect(constraintAllows('npm', '^4.0.0', '5.0.0')).toBe(false)
    expect(constraintAllows('Packagist', '^12.0|^13.0', '13.4.1')).toBe(true)
    expect(constraintAllows('Packagist', '~1.2', '1.9.0')).toBe(true)
    expect(constraintAllows('crates.io', '1.0', '1.0.200')).toBe(true)
    expect(constraintAllows('RubyGems', '~> 7.0', '7.2.1')).toBe(true)
    expect(constraintAllows('RubyGems', '~> 7.0.1', '7.2.1')).toBe(false)
    expect(constraintAllows('PyPI', '>=2.0', '3.0')).toBe(false)
  })
})
