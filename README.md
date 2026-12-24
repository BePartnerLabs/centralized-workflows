# BePartnerLabs Centralized Workflows

Reusable GitHub Actions workflows for all BePartnerLabs repositories.

## Available Workflows

| Workflow | Purpose |
|----------|---------|
| `release-drafter.yml` | Creates/updates a draft GitHub Release on every push to main using Release Drafter (pinned SHA) |
| `changesets-version.yml` | Repos with changesets: opens/updates the version PR on every push to main (`changeset version`, bump from pending changesets; changesets/action pinned SHA). Needs "Allow GitHub Actions to create and approve pull requests" |
| `labeler.yml` | Applies semantic labels to PRs based on branch prefix and PR title (`feat/`, `fix/`, etc.) |
| `plan-payload.yml` | Payload deploys: reads `payload_migrations` and outputs `hasMigrations` / `destructive` (drops or renames in a pending `up()`) so the caller skips lock, dump and migrate when nothing is pending |
| `vercel-maintenance.yml` | `lock` / `unlock` a Vercel project around a migration by toggling firewall custom rules (`maintenance-admin`, `maintenance-api`, optional `maintenance-site`) created once in the dashboard, disabled |
| `db-dump-payload.yml` | Encrypted `pg_dump` (gzip + gpg AES256 with `DB_DUMP_PASSPHRASE`) as an artifact, validated by closing mark, `min-tables` and a COPY block. Run before production migrations and by hand to restore data locally |
| `release-to-project.yml` | Moves the stories closed by a release's PRs to "Released" in a GitHub Project v2 and comments `Released in <tag>`. Optional `bump-issue` mode sets Work type = Bump |
| `cancel-closed-pr.yml` | Cancels a PR's queued/running `pull_request` checks when it is merged or closed, to save Actions minutes. Caller: `examples/cancel-closed-pr.yml` |
| `checks.yml` | Private repos: install once and run every check in a single job, because GitHub bills each job rounded up to the minute. Optional Postgres, and `local-ok-authors` to skip a PR whose description says `CI-local: ok`. Caller: `examples/ci-private.yml` |

See `examples/` for copy-pasteable callers.

### Payload production deploy

`plan` → `lock` + `dump` (only with pending migrations) → `migrate-payload` → `deploy-vercel` → `unlock` (`if: always()` after a lock). Close the public site only when `destructive == 'true'`. The caller grants `packages: read` and passes `npm-scope` when it installs private packages.

## Usage

Call from any BePartnerLabs repo:

```yaml
# .github/workflows/release-draft.yml
jobs:
  release:
    uses: BePartnerLabs/centralized-workflows/.github/workflows/release-drafter.yml@v1
    # with:
    #   commitish: master   # only if the default branch isn't main

# .github/workflows/labeler.yml
jobs:
  label:
    uses: BePartnerLabs/centralized-workflows/.github/workflows/labeler.yml@v1
```

## Release to Project

```yaml
jobs:
  released:
    uses: BePartnerLabs/centralized-workflows/.github/workflows/release-to-project.yml@v1
    with:
      project-owner: BePartnerLabs
      project-number: 5
      tag: v1.2.3
      # status-field: Status        (default)
      # released-option: Released   (default)
    secrets:
      project-token: ${{ secrets.PROJECT_TOKEN }}
```

- **No hardcoded IDs.** The project (from `project-owner` + `project-number`), the status field and its option are looked up by name on every run, so a recreated or copied project keeps working.
- **The script lives here.** The job checks out this repo at `job.workflow_sha` (the same commit as the `@v1` the caller resolved) and runs `scripts/release-to-project.mjs`. Callers don't carry a copy.
- **First release.** With no earlier published release, it scans the whole history reachable from the tag.
- **`project-token`.** `github.token` can't reach organization projects. Fine-grained PAT: Contents read, Issues read/write, Pull requests read, Projects read/write on the project's owner.
- **Bump mode.** `bump-issue: <n>` (ignores `tag`) sets `work-type-field`/`bump-option` (default `Work type`/`Bump`), and `site-field`/`site-option` when `site-option` is given.

Full caller with the `workflow_run` trigger after Deploy: `examples/release-to-project.yml`. Script tests: `node --test scripts/`.

## Release Drafter Config

The `release-drafter.yml` workflow reads `.github/release-drafter.yml` from the **calling repo's** default `.github` org config (`BePartnerLabs/.github`). Categories and version resolution are defined there. To name the draft after the calling repo's own version (e.g. a package monorepo), pass `version` (without `v`); it overrides the label-resolved version.

For changesets monorepos, pass `packages-table: true` (and `packages-dir` if the packages aren't in `packages/`): after Release Drafter writes the draft, `scripts/packages-table.mjs` puts a table on top with each published package's version and the entries of that version in its `CHANGELOG.md` ("**New**" on a package's first version, "No changes" otherwise), and a warning when `.changeset/` still has changesets, meaning the version PR isn't merged yet. It is rebuilt on every push, so the draft never needs editing by hand.

```yaml
jobs:
  version:
    runs-on: ubuntu-24.04
    outputs:
      version: ${{ steps.kit.outputs.version }}
    steps:
      - uses: actions/checkout@v7
      - id: kit
        run: echo "version=$(node -p "require('./packages/<any>/package.json').version")" >> "$GITHUB_OUTPUT"
  release:
    needs: version
    uses: BePartnerLabs/centralized-workflows/.github/workflows/release-drafter.yml@v1
    with:
      version: ${{ needs.version.outputs.version }}
      packages-table: true
```

## Updating the Pinned SHA

The `release-drafter/release-drafter` action is pinned to a commit SHA. To update:

1. Check the latest release at https://github.com/release-drafter/release-drafter/releases
2. Get the SHA: `gh api repos/release-drafter/release-drafter/git/ref/tags/vX | jq -r '.object.sha'`
3. Update the SHA in `.github/workflows/release-drafter.yml`
4. Commit with `chore: bump release-drafter SHA to vX`
