// Agrega arriba del borrador de release-drafter una tabla con los paquetes de un
// monorepo: version y cambios de cada uno, sacados de su package.json y de la
// seccion de esa version en su CHANGELOG.md (la que escribe `changeset version`).
//
//   node scripts/packages-table.mjs
//
// Lo corre `.github/workflows/release-drafter.yml` con `packages-table: true`, en
// el checkout del repo que llama. Configuracion por entorno:
//
//   GITHUB_REPOSITORY   owner/repo del release (obligatorio)
//   RELEASE_ID          id del borrador (output `id` de release-drafter)
//   RELEASE_BODY        cuerpo que acaba de escribir release-drafter
//   RELEASE_TAG         tag del borrador (output `tag_name`): editar un borrador sin
//                       mandar su tag se lo borra (queda "untagged-…" y el release
//                       se publica sin tag)
//   PACKAGES_DIR        carpeta de los paquetes (por defecto "packages")
//   CHANGESET_DIR       carpeta de changesets (por defecto ".changeset")
//   DRY_RUN             "true": imprime el cuerpo sin escribirlo
//
// release-drafter reescribe el cuerpo en cada push, asi que la tabla se rehace
// cada vez: nada que editar a mano. Las funciones puras se exportan para
// probarlas sin red; el resto habla con GitHub a traves de `gh`.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MARK = '<!-- packages-table -->'
const END = '<!-- /packages-table -->'

/** Las entradas de la seccion `## <version>` de un CHANGELOG de changesets. */
export function changelogEntries(changelog, version) {
  const lines = String(changelog).split('\n')
  const start = lines.findIndex((line) => line.trim() === `## ${version}`)
  if (start === -1) return []
  const entries = []
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break
    // "- abc1234: texto" (changesets antepone el commit) o "- texto"
    const item = line.match(/^- (?:[0-9a-f]{7,40}: )?(.*)$/)
    if (item) entries.push(item[1].trim())
    // continuacion de una entrada de varias lineas
    else if (/^ {2,}\S/.test(line) && entries.length > 0) {
      entries[entries.length - 1] += ` ${line.trim()}`
    }
  }
  // "- @scope/otro@1.2.0": changesets anota asi las dependencias internas que subio
  // con el grupo; no es un cambio del paquete.
  return entries.filter((e) => e && !/^@?[\w./-]+@\d[^\s]*$/.test(e) && !/^updated dependencies/i.test(e))
}

/** Si la version es la primera del paquete: su CHANGELOG no tiene otra anterior. */
export function isFirstVersion(changelog, version) {
  const versions = [...String(changelog).matchAll(/^## (\S+)/gm)].map((m) => m[1])
  return versions.length === 0 || versions.every((v) => v === version)
}

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')

/**
 * El encabezado y la tabla.
 * @param {{ name: string, version: string, entries: string[], first: boolean }[]} packages
 * @param {{ pending?: number }} [options]
 */
export function renderTable(packages, { pending = 0 } = {}) {
  const versions = [...new Set(packages.map((p) => p.version))]
  const lines = [MARK]
  lines.push(
    versions.length === 1
      ? `Publishes the packages at **${versions[0]}**.`
      : `Publishes the packages at their versions below.`,
  )
  if (pending > 0) {
    lines.push(
      '',
      `> [!WARNING]\n> ${pending} pending changeset${pending === 1 ? '' : 's'}: merge the version PR before publishing this release, or it ships the versions below without them.`,
    )
  }
  lines.push('', '| Package | Version | Changes |', '| --- | --- | --- |')
  for (const { name, version, entries, first } of packages) {
    const changes = entries.map(cell).join('<br>')
    const text = first ? (changes ? `**New**: ${changes}` : '**New**') : changes || 'No changes'
    lines.push(`| \`${name}\` | ${version} | ${text} |`)
  }
  lines.push(END)
  return lines.join('\n')
}

/** El cuerpo final: la tabla arriba del texto de release-drafter (sin duplicarla). */
export function composeBody(table, body) {
  let rest = String(body ?? '')
  // Si release-drafter no reescribio (mismo cuerpo), se reemplaza la tabla vieja.
  const start = rest.indexOf(MARK)
  const end = rest.indexOf(END)
  if (start !== -1 && end > start) rest = rest.slice(0, start) + rest.slice(end + END.length)
  return `${table}\n\n${rest.trim()}\n`
}

/** Los paquetes publicables de la carpeta, ordenados por nombre. */
export function readPackages(dir) {
  const packages = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const manifest = join(dir, entry.name, 'package.json')
    if (!entry.isDirectory() || !existsSync(manifest)) continue
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    if (pkg.private) continue
    const changelogPath = join(dir, entry.name, 'CHANGELOG.md')
    const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : ''
    packages.push({
      name: pkg.name,
      version: pkg.version,
      entries: changelogEntries(changelog, pkg.version).filter(
        (e) => !/^no changes in this release\.?$/i.test(e),
      ),
      first: isFirstVersion(changelog, pkg.version),
    })
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name))
}

/** Changesets sin aplicar: los .md de la carpeta salvo el README. */
export function countPending(dir) {
  if (!existsSync(dir)) return 0
  return readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .length
}

/** Los argumentos de `gh` para editar el borrador. Siempre con su tag: sin el, GitHub se lo quita. */
export function patchArgs({ repository, id, body, tag }) {
  return [
    'api',
    '-X',
    'PATCH',
    `repos/${repository}/releases/${id}`,
    '-f',
    `body=${body}`,
    ...(tag ? ['-f', `tag_name=${tag}`] : []),
  ]
}

function main() {
  const { GITHUB_REPOSITORY, RELEASE_ID, RELEASE_BODY, RELEASE_TAG, DRY_RUN } = process.env
  const packagesDir = process.env.PACKAGES_DIR || 'packages'
  const changesetDir = process.env.CHANGESET_DIR || '.changeset'
  const packages = readPackages(packagesDir)
  if (packages.length === 0) {
    console.log(`no hay paquetes publicables en ${packagesDir}: no toco el borrador`)
    return
  }
  const body = composeBody(
    renderTable(packages, { pending: countPending(changesetDir) }),
    RELEASE_BODY,
  )
  if (DRY_RUN === 'true') {
    console.log(body)
    return
  }
  if (!GITHUB_REPOSITORY || !RELEASE_ID) {
    console.error('faltan GITHUB_REPOSITORY o RELEASE_ID')
    process.exit(2)
  }
  if (!RELEASE_TAG) console.warn('sin RELEASE_TAG: el borrador puede quedar sin tag')
  execFileSync(
    'gh',
    patchArgs({ repository: GITHUB_REPOSITORY, id: RELEASE_ID, body, tag: RELEASE_TAG }),
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  console.log(`tabla de ${packages.length} paquetes en el borrador ${RELEASE_ID}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
