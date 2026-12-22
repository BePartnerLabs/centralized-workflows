// node --test scripts/
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import {
  changelogEntries,
  composeBody,
  countPending,
  isFirstVersion,
  patchArgs,
  readPackages,
  renderTable,
} from './packages-table.mjs'

const changelog = `# @scope/a

## 0.5.0

### Minor Changes

- d4d8258: Banner and provider.
- 57fd0c4: New package: consent with a
  log and a server read.

### Patch Changes

- Fix a typo.

## 0.4.0

No changes in this release.
`

describe('changelogEntries', () => {
  it('saca las entradas de la version, sin el commit y uniendo lineas', () => {
    assert.deepEqual(changelogEntries(changelog, '0.5.0'), [
      'Banner and provider.',
      'New package: consent with a log and a server read.',
      'Fix a typo.',
    ])
  })
  it('vacio si la version no tiene entradas o no esta', () => {
    assert.deepEqual(changelogEntries(changelog, '0.4.0'), [])
    assert.deepEqual(changelogEntries(changelog, '9.9.9'), [])
    assert.deepEqual(changelogEntries('', '0.5.0'), [])
  })
})

describe('changelogEntries con dependencias internas', () => {
  it('no cuenta como cambio la dependencia que subio con el grupo', () => {
    const log = '# x\n\n## 0.8.0\n\n### Minor Changes\n\n- ea6814d: Plugin.\n\n### Patch Changes\n\n- @scope/consent@0.8.0\n- Updated dependencies [abc1234]\n  - @scope/core@0.8.0\n'
    assert.deepEqual(changelogEntries(log, '0.8.0'), ['Plugin.'])
  })
})

describe('patchArgs', () => {
  it('manda siempre el tag del borrador', () => {
    const args = patchArgs({ repository: 'o/r', id: '1', body: 'b', tag: 'v1.0.0' })
    assert.deepEqual(args.slice(-2), ['-f', 'tag_name=v1.0.0'])
    assert.ok(!patchArgs({ repository: 'o/r', id: '1', body: 'b' }).some((a) => a.startsWith('tag_name')))
  })
})

describe('isFirstVersion', () => {
  it('nuevo si no hay una version anterior en el CHANGELOG', () => {
    assert.equal(isFirstVersion(changelog, '0.5.0'), false)
    assert.equal(isFirstVersion('# x\n\n## 0.5.0\n\n- a', '0.5.0'), true)
    assert.equal(isFirstVersion('', '0.5.0'), true)
  })
})

describe('renderTable', () => {
  const packages = [
    { name: '@s/a', version: '0.5.0', entries: ['One | two', 'Three'], first: true },
    { name: '@s/b', version: '0.5.0', entries: [], first: false },
  ]
  it('una fila por paquete, con nuevos y sin cambios', () => {
    const table = renderTable(packages)
    assert.match(table, /Publishes the packages at \*\*0\.5\.0\*\*\./)
    assert.match(table, /\| `@s\/a` \| 0\.5\.0 \| \*\*New\*\*: One \\\| two<br>Three \|/)
    assert.match(table, /\| `@s\/b` \| 0\.5\.0 \| No changes \|/)
    assert.doesNotMatch(table, /WARNING/)
    const bare = renderTable([{ name: '@s/n', version: '0.1.0', entries: [], first: true }])
    assert.match(bare, /\| `@s\/n` \| 0\.1\.0 \| \*\*New\*\* \|/)
  })
  it('avisa si quedan changesets sin aplicar', () => {
    assert.match(renderTable(packages, { pending: 2 }), /2 pending changesets: merge the version PR/)
  })
  it('sin version comun no inventa una', () => {
    const mixed = renderTable([...packages, { name: '@s/c', version: '1.0.0', entries: [], first: false }])
    assert.match(mixed, /at their versions below/)
  })
})

describe('composeBody', () => {
  it('pone la tabla arriba y no la duplica si el cuerpo ya la tenia', () => {
    const table = renderTable([{ name: '@s/a', version: '1.0.0', entries: [], first: false }])
    const once = composeBody(table, '## Features\n\n- feat: x (#1)')
    assert.ok(once.startsWith(table))
    assert.ok(once.includes('## Features'))
    assert.equal(composeBody(table, once), once)
  })
})

describe('readPackages y countPending', () => {
  it('lee los publicables y cuenta los changesets', () => {
    const root = mkdtempSync(join(tmpdir(), 'packages-table-'))
    const pkg = (dir, json, log) => {
      mkdirSync(join(root, 'packages', dir), { recursive: true })
      writeFileSync(join(root, 'packages', dir, 'package.json'), JSON.stringify(json))
      if (log) writeFileSync(join(root, 'packages', dir, 'CHANGELOG.md'), log)
    }
    pkg('b', { name: '@s/b', version: '0.5.0' }, changelog.replace('@scope/a', '@s/b'))
    pkg('a', { name: '@s/a', version: '0.5.0' })
    pkg('priv', { name: 'priv', version: '0.0.0', private: true })
    mkdirSync(join(root, '.changeset'))
    for (const f of ['README.md', 'config.json', 'one.md', 'two.md']) {
      writeFileSync(join(root, '.changeset', f), '')
    }
    assert.deepEqual(readPackages(join(root, 'packages')), [
      { name: '@s/a', version: '0.5.0', entries: [], first: true },
      {
        name: '@s/b',
        version: '0.5.0',
        entries: [
          'Banner and provider.',
          'New package: consent with a log and a server read.',
          'Fix a typo.',
        ],
        first: false,
      },
    ])
    assert.equal(countPending(join(root, '.changeset')), 2)
    assert.equal(countPending(join(root, 'missing')), 0)
  })
})
