import { describe, expect, it } from 'vitest'
import { commitUrl, parseRepoUrl, tokenUser } from '../src/main/core/repoUrl'

describe('parseRepoUrl', () => {
  it('normalizes GitHub URLs, including browser URLs', () => {
    for (const u of ['https://github.com/Acme/api', 'github.com/Acme/api.git', 'https://github.com/Acme/api/tree/develop/src']) {
      expect(parseRepoUrl(u)).toMatchObject({ url: 'https://github.com/Acme/api.git', host: 'github.com', path: 'Acme/api', provider: 'github', ssh: false })
    }
  })

  it('handles GitLab subgroups and self-hosted instances', () => {
    expect(parseRepoUrl('https://gitlab.com/group/sub/project/-/tree/main')).toMatchObject({
      url: 'https://gitlab.com/group/sub/project.git',
      provider: 'gitlab'
    })
    expect(parseRepoUrl('https://code.acme.io/team/app', ['code.acme.io'])?.provider).toBe('gitlab')
    expect(parseRepoUrl('https://code.acme.io/team/app')?.provider).toBe('other')
  })

  it('handles SSH URLs', () => {
    expect(parseRepoUrl('git@github.com:acme/api.git')).toMatchObject({ url: 'git@github.com:acme/api.git', ssh: true, provider: 'github' })
    expect(parseRepoUrl('ssh://git@gitlab.acme.io:2222/a/b.git')).toMatchObject({ url: 'ssh://git@gitlab.acme.io:2222/a/b.git', ssh: true })
  })

  it('rejects invalid input', () => {
    for (const u of ['', 'not a url', 'https://github.com/only-owner', 'file:///etc/passwd', 'https://github.com/a/b c']) expect(parseRepoUrl(u)).toBeNull()
  })

  it('builds links and auth users', () => {
    expect(commitUrl('https://gitlab.com/a/b.git', 'gitlab', 'abc')).toBe('https://gitlab.com/a/b/-/commit/abc')
    expect(tokenUser('github')).toBe('x-access-token')
    expect(tokenUser('gitlab')).toBe('oauth2')
  })
})
