import { describe, expect, it } from 'vitest'
import type { Dependency } from '../src/shared/types'
import { parseRepo } from '../src/main/core/analyze'
import { parseComposer } from '../src/main/core/parsers/composer'
import { parseGradleBuild, parseJava, parseVersionCatalog } from '../src/main/core/parsers/java'
import { parseNpm, parsePnpmLock, parseYarnLock } from '../src/main/core/parsers/npm'
import { dotnetFromTfm, parseGemfileLock, parseGoMod, parseOthers, runtimeFromImage } from '../src/main/core/parsers/others'
import { parsePython, parseRequirement } from '../src/main/core/parsers/python'
import { memRepo } from './helpers'

const find = (deps: Dependency[], name: string, direct = true) => deps.find((d) => d.name === name && d.direct === direct)

describe('npm', () => {
  it('reads package.json with package-lock v3, engines and .nvmrc', async () => {
    const repo = memRepo({
      'package.json': JSON.stringify({
        engines: { node: '>=18' },
        dependencies: { express: '^4.18.0', local: 'file:../local' },
        devDependencies: { vitest: '^1.0.0' }
      }),
      'package-lock.json': JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': {},
          'node_modules/express': { version: '4.18.2' },
          'node_modules/vitest': { version: '1.6.0', dev: true },
          'node_modules/qs': { version: '6.11.0' },
          'node_modules/express/node_modules/debug': { version: '2.6.9' }
        }
      }),
      '.nvmrc': 'v20.11.0\n'
    })
    const r = await parseNpm(repo)
    expect(find(r.dependencies, 'express')).toMatchObject({ declared: '^4.18.0', version: '4.18.2', versionSource: 'lockfile', dev: false })
    expect(find(r.dependencies, 'vitest')).toMatchObject({ version: '1.6.0', dev: true })
    expect(find(r.dependencies, 'local')).toBeUndefined()
    expect(find(r.dependencies, 'qs', false)?.version).toBe('6.11.0')
    expect(find(r.dependencies, 'debug', false)?.version).toBe('2.6.9')
    // Direct packages are not duplicated as transitive.
    expect(find(r.dependencies, 'express', false)).toBeUndefined()
    expect(r.runtimes.map((x) => x.declared).sort()).toEqual(['>=18', 'v20.11.0'])
  })

  it('falls back to the constraint without lockfile', async () => {
    const r = await parseNpm(memRepo({ 'package.json': JSON.stringify({ dependencies: { react: '^18.2.0', left: '1.0.0' } }) }))
    expect(find(r.dependencies, 'react')).toMatchObject({ version: '18.2.0', versionSource: 'range' })
    expect(find(r.dependencies, 'left')).toMatchObject({ version: '1.0.0', versionSource: 'exact' })
  })

  it('reads yarn.lock v1 and berry', () => {
    const v1 = parseYarnLock('yarn.lock', `# yarn lockfile v1\n\n"@babel/core@^7.0.0", "@babel/core@^7.1.0":\n  version "7.1.2"\n  resolved "x"\n\nlodash@^4.17.0:\n  version "4.17.21"\n`)
    expect(v1.resolveSpec?.('@babel/core', '^7.1.0')).toBe('7.1.2')
    expect(v1.resolve('lodash', '')).toBe('4.17.21')
    const berry = parseYarnLock('yarn.lock', `"react@npm:^18.0.0":\n  version: 18.2.0\n  resolution: "react@npm:18.2.0"\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n`)
    expect(berry.resolveSpec?.('react', '^18.0.0')).toBe('18.2.0')
    expect(berry.all.map((p) => p.name)).toEqual(['react'])
  })

  it('reads pnpm-lock v9 and v6', () => {
    const v9 = parsePnpmLock(
      'pnpm-lock.yaml',
      `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      react:\n        specifier: ^18.2.0\n        version: 18.2.0\n      react-dom:\n        specifier: ^18.2.0\n        version: 18.2.0(react@18.2.0)\npackages:\n  react@18.2.0:\n    resolution: {integrity: x}\n  '@types/node@20.1.0':\n    resolution: {integrity: y}\n  react-dom@18.2.0:\n    resolution: {integrity: z}\n`
    )
    expect(v9.resolve('react-dom', '')).toBe('18.2.0')
    expect(v9.all).toContainEqual({ name: '@types/node', version: '20.1.0', dev: false })
    const v6 = parsePnpmLock('pnpm-lock.yaml', `lockfileVersion: '6.0'\ndependencies:\n  vue:\n    specifier: ^3.3.0\n    version: 3.3.4\npackages:\n  /vue@3.3.4:\n    dev: false\n  /@vue/shared@3.3.4:\n    dev: false\n`)
    expect(v6.resolve('vue', '')).toBe('3.3.4')
    expect(v6.all.map((p) => p.name).sort()).toEqual(['@vue/shared', 'vue'])
  })
})

describe('composer', () => {
  it('reads composer.json + composer.lock and the PHP version', async () => {
    const r = await parseComposer(
      memRepo({
        'composer.json': JSON.stringify({
          require: { php: '^8.2', 'ext-json': '*', 'laravel/framework': '^10.0' },
          'require-dev': { 'phpunit/phpunit': '^10.1' }
        }),
        'composer.lock': JSON.stringify({
          packages: [
            { name: 'laravel/framework', version: 'v10.48.4' },
            { name: 'symfony/console', version: 'v6.4.4' }
          ],
          'packages-dev': [{ name: 'phpunit/phpunit', version: '10.5.11' }]
        })
      })
    )
    expect(find(r.dependencies, 'laravel/framework')).toMatchObject({ version: '10.48.4', versionSource: 'lockfile' })
    expect(find(r.dependencies, 'phpunit/phpunit')).toMatchObject({ dev: true, version: '10.5.11' })
    expect(find(r.dependencies, 'symfony/console', false)?.version).toBe('6.4.4')
    expect(r.dependencies.some((d) => d.name === 'php' || d.name === 'ext-json')).toBe(false)
    expect(r.runtimes).toEqual([{ kind: 'php', declared: '^8.2', source: 'composer.json' }])
  })
})

describe('python', () => {
  it('parses PEP 508 requirements', () => {
    expect(parseRequirement('requests[socks]>=2.31 ; python_version>"3.8"')).toEqual({ name: 'requests', spec: '>=2.31' })
    expect(parseRequirement('Django==4.2.7  # LTS')).toEqual({ name: 'Django', spec: '==4.2.7' })
    expect(parseRequirement('-r base.txt')).toBeNull()
    expect(parseRequirement('git+https://x/y.git')).toBeNull()
  })

  it('reads requirements.txt, pyproject (PEP 621 + Poetry) and poetry.lock', async () => {
    const r = await parsePython(
      memRepo({
        'requirements.txt': 'Django==4.2.7\nrequests>=2.0\n',
        'requirements-dev.txt': 'pytest==8.0.0\n',
        'svc/pyproject.toml': `[tool.poetry.dependencies]\npython = "^3.11"\nFastAPI = "^0.110.0"\n[tool.poetry.group.dev.dependencies]\nruff = "0.3.0"\n`,
        'svc/poetry.lock': `[[package]]\nname = "fastapi"\nversion = "0.110.1"\n\n[[package]]\nname = "starlette"\nversion = "0.36.3"\n`,
        '.python-version': '3.12.2\n'
      })
    )
    expect(find(r.dependencies, 'django')).toMatchObject({ version: '4.2.7', versionSource: 'exact' })
    expect(find(r.dependencies, 'pytest')?.dev).toBe(true)
    expect(find(r.dependencies, 'fastapi')).toMatchObject({ version: '0.110.1', versionSource: 'lockfile' })
    expect(find(r.dependencies, 'ruff')).toMatchObject({ version: '0.3.0', dev: true })
    expect(find(r.dependencies, 'starlette', false)?.version).toBe('0.36.3')
    expect(r.runtimes.map((x) => x.declared).sort()).toEqual(['3.12.2', '^3.11'])
  })
})

describe('java', () => {
  it('reads pom.xml with properties, parent and managed versions', async () => {
    const pom = `<?xml version="1.0"?>
<project>
  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.4</version></parent>
  <properties><java.version>17</java.version><jjwt.version>0.12.5</jjwt.version></properties>
  <dependencyManagement><dependencies>
    <dependency><groupId>com.acme</groupId><artifactId>managed</artifactId><version>2.0.1</version></dependency>
  </dependencies></dependencyManagement>
  <dependencies>
    <dependency><groupId>io.jsonwebtoken</groupId><artifactId>jjwt-api</artifactId><version>\${jjwt.version}</version></dependency>
    <dependency><groupId>com.acme</groupId><artifactId>managed</artifactId></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>
  </dependencies>
</project>`
    const r = await parseJava(memRepo({ 'pom.xml': pom }))
    expect(find(r.dependencies, 'org.springframework.boot:spring-boot-starter-parent')?.version).toBe('3.2.4')
    expect(find(r.dependencies, 'io.jsonwebtoken:jjwt-api')).toMatchObject({ version: '0.12.5', versionSource: 'exact' })
    expect(find(r.dependencies, 'com.acme:managed')?.version).toBe('2.0.1')
    expect(find(r.dependencies, 'org.springframework.boot:spring-boot-starter-web')?.version).toBeUndefined()
    expect(find(r.dependencies, 'junit:junit')?.dev).toBe(true)
    expect(r.runtimes).toEqual([{ kind: 'java', declared: '17', source: 'pom.xml' }])
  })

  it('reads Gradle (Groovy/Kotlin) with variables and a version catalog', () => {
    const catalog = parseVersionCatalog(`[versions]\nguava = "33.0.0-jre"\n[libraries]\nguava = { module = "com.google.guava:guava", version.ref = "guava" }\njackson-core = "com.fasterxml.jackson.core:jackson-core:2.16.1"\n`)
    const kts = `plugins { id("org.springframework.boot") version "3.1.5" }
val kotestVersion = "5.8.0"
java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }
dependencies {
  implementation("org.apache.commons:commons-lang3:3.14.0")
  implementation(libs.guava)
  implementation(libs.jackson.core)
  testImplementation("io.kotest:kotest-runner-junit5:$kotestVersion")
}`
    const r = parseGradleBuild('build.gradle.kts', kts, {}, catalog)
    expect(find(r.dependencies, 'org.apache.commons:commons-lang3')?.version).toBe('3.14.0')
    expect(find(r.dependencies, 'com.google.guava:guava')?.version).toBe('33.0.0-jre')
    expect(find(r.dependencies, 'com.fasterxml.jackson.core:jackson-core')?.version).toBe('2.16.1')
    expect(find(r.dependencies, 'io.kotest:kotest-runner-junit5')).toMatchObject({ version: '5.8.0', dev: true })
    expect(find(r.dependencies, 'org.springframework.boot:spring-boot')?.version).toBe('3.1.5')
    expect(r.runtimes[0]?.declared).toBe('21')

    const groovy = parseGradleBuild('build.gradle', `sourceCompatibility = JavaVersion.VERSION_1_8\ndependencies { compile 'log4j:log4j:1.2.17' }`, {}, new Map())
    expect(find(groovy.dependencies, 'log4j:log4j')?.version).toBe('1.2.17')
    expect(groovy.runtimes[0]?.declared).toBe('8')
  })
})

describe('go, ruby, rust, .NET, runtime hints', () => {
  it('reads go.mod', () => {
    const r = parseGoMod('go.mod', `module x\n\ngo 1.21\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgolang.org/x/net v0.17.0 // indirect\n)\nrequire github.com/Masterminds/semver/v3 v3.2.1\n`)
    expect(find(r.dependencies, 'github.com/gin-gonic/gin')).toMatchObject({ version: '1.9.1', versionSource: 'exact' })
    expect(find(r.dependencies, 'golang.org/x/net', false)?.version).toBe('0.17.0')
    expect(find(r.dependencies, 'github.com/Masterminds/semver/v3')?.version).toBe('3.2.1')
    expect(r.runtimes[0]).toMatchObject({ kind: 'go', declared: '1.21' })
  })

  it('reads Gemfile.lock', () => {
    const lock = parseGemfileLock(`GEM\n  remote: https://rubygems.org/\n  specs:\n    nokogiri (1.15.4-x86_64-linux)\n      racc (~> 1.4)\n    rails (7.0.8)\n\nPLATFORMS\n  x86_64-linux\n\nDEPENDENCIES\n  rails (~> 7.0)\n\nRUBY VERSION\n   ruby 3.2.2p53\n`)
    expect(lock.specs.get('nokogiri')).toBe('1.15.4')
    expect(lock.direct).toEqual(['rails'])
    expect(lock.ruby).toBe('3.2.2')
  })

  it('reads Ruby, Cargo, csproj and Dockerfiles together', async () => {
    const r = await parseOthers(
      memRepo({
        Gemfile: `source "https://rubygems.org"\nruby "3.2.2"\ngem "rails", "~> 7.0"\ngroup :development, :test do\n  gem "rspec-rails"\nend\n`,
        'Gemfile.lock': `GEM\n  specs:\n    rails (7.0.8)\n    rspec-rails (6.1.0)\n    rack (2.2.8)\n\nDEPENDENCIES\n  rails (~> 7.0)\n  rspec-rails\n`,
        'Cargo.toml': `[package]\nname = "x"\nrust-version = "1.74"\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\nlocal = { path = "../local" }\n`,
        'Cargo.lock': `[[package]]\nname = "x"\nversion = "0.1.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.197"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n`,
        'src/Api/Api.csproj': `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net6.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.1" /><PackageReference Include="Serilog"><Version>3.1.1</Version></PackageReference></ItemGroup></Project>`,
        Dockerfile: 'FROM node:18-alpine AS build\nFROM php:8.1-fpm\n',
        '.tool-versions': 'java temurin-17.0.2+8\n'
      })
    )
    expect(find(r.dependencies, 'rails')).toMatchObject({ version: '7.0.8', versionSource: 'lockfile' })
    expect(find(r.dependencies, 'rspec-rails')?.dev).toBe(true)
    expect(find(r.dependencies, 'rack', false)?.version).toBe('2.2.8')
    expect(find(r.dependencies, 'serde')).toMatchObject({ version: '1.0.197', versionSource: 'lockfile' })
    expect(find(r.dependencies, 'local')).toBeUndefined()
    expect(find(r.dependencies, 'Newtonsoft.Json')?.version).toBe('13.0.1')
    expect(find(r.dependencies, 'Serilog')?.version).toBe('3.1.1')
    const rt = r.runtimes.map((x) => `${x.kind}:${x.declared}`).sort()
    expect(rt).toEqual(['dotnet:6.0', 'java:17.0.2', 'node:18', 'php:8.1', 'ruby:3.2.2', 'rust:1.74'])
  })

  it('recognizes runtime images and target frameworks', () => {
    expect(runtimeFromImage('eclipse-temurin:21-jre')).toEqual({ kind: 'java', version: '21' })
    expect(runtimeFromImage('maven:3.9-eclipse-temurin-17')).toEqual({ kind: 'java', version: '17' })
    expect(runtimeFromImage('docker.io/library/python:3.11-slim')).toEqual({ kind: 'python', version: '3.11' })
    expect(runtimeFromImage('mcr.microsoft.com/dotnet/aspnet:8.0')).toEqual({ kind: 'dotnet', version: '8.0' })
    expect(runtimeFromImage('nginx:1.25')).toBeUndefined()
    expect(dotnetFromTfm('netcoreapp3.1')).toBe('3.1')
    expect(dotnetFromTfm('net48')).toBeUndefined()
  })
})

describe('parseRepo', () => {
  it('merges every ecosystem and survives broken files', async () => {
    const r = await parseRepo(
      memRepo({
        'package.json': '{ not json',
        'api/composer.json': JSON.stringify({ require: { 'symfony/http-kernel': '6.4.1' } }),
        'go.mod': 'module x\ngo 1.22\n'
      })
    )
    expect(r.warnings.some((w) => w.startsWith('package.json'))).toBe(true)
    expect(r.manifests.sort()).toEqual(['api/composer.json', 'go.mod'])
    expect(find(r.dependencies, 'symfony/http-kernel')?.version).toBe('6.4.1')
  })
})
