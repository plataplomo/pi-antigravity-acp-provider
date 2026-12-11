# arco fork of pi-antigravity-acp-provider

Branch `arco` of `plataplomo/pi-antigravity-acp-provider` is the install line for the arco dev
containers (Pi git package pinned by commit). It is the latest upstream `zacbemis/main` plus only
those fork commits upstream still lacks: one commit and one regression test per fix. A fork commit
is dropped when upstream supersedes it, proven by `git merge-base --is-ancestor`, a grep for the
equivalent change and our regression test passing on pristine upstream.

Current base: upstream `main` `e5a2b0d` (tag v0.1.26: #129 per-model thinking levels, #162 native
agy tool bridge, #164 context window, #132, #145, #146, #153, #154, #156, #157, #163).
Previous base: `dcf7bdb` (v0.1.25 + #144), `arco` tip `973a872` kept as tag `arco-pre-rebase-973a872`.

## Fork commits ever carried

| Fork commit | Fix | Regression test | Upstream status |
|---|---|---|---|
| `5c5f48b` (2026-11-19) | A bridge call and a permission request raised by the same inference were resumed separately; the parked bridge call kept the 100 ms tool-batch timer armed and the next slice ended `toolUse` with no tool call (Pi: `incomplete final turn`). | `test/runtime-safety.test.ts` "resumes a bridge call and a permission request raised by the same inference together" (fake-agent prompt `bridge and permission`) | **Dropped.** Upstreamed as `b92953c` (ancestor of `main`); the same test exists upstream and passes on pristine `dcf7bdb`. |
| `e61c426` -> `ce6dcd8` -> `6897204` (re-authored on `dcf7bdb`, then `e5a2b0d`) | Upstream #113 `modelForAcpStream` drops a thinking map with any tier live discovery does not advertise, so the models.json override `gemini-4-neon` xhigh -> `gemini-4-neon-xhigh` (served, not advertised) was clamped to `gemini-4-neon-high`. Keep maps whose tiers all belong to the model's own family. | `test/models.test.ts` "modelForAcpStream > keeps a same-family override tier the catalog does not advertise (models.json neon xhigh)" | **Carried.** Not in upstream. #129 (`38ac8c8`, merged in v0.1.26) publishes the tiers the server advertises per model but does not supersede this: `modelForAcpStream` still drops an unadvertised same-family override. Fails on pristine `dcf7bdb` and on pristine `e5a2b0d`. |
| `f93da64` -> `6e3968a` -> `b72e831` (re-authored on `dcf7bdb`, then `e5a2b0d`) | Upstream #112 requires the auth.json marker `pi-antigravity-acp:managed-by-antigravity:<uuid>`; the bare pre-#112 marker (which old long-lived Pi processes can write back) was otherwise sent to the server as an API key. | `test/auth-marker.test.ts` "Google login marker" (2 tests) | **Carried.** Upstream `isGoogleLoginMarker` still requires the `:` suffix. Fails 2/2 on pristine `dcf7bdb` and on pristine `e5a2b0d`. |

History: the previous `arco` tips are kept as tags `arco-f93da640` (755259c + e61c426 + f93da64,
the pin rolled out 2026-11-27) and `arco-1f19cc3` (merge of upstream v0.1.25 into that line,
pushed 2026-12-03, never rolled out) and `arco-pre-rebase-973a872` (`dcf7bdb` + the three fork
commits, the pin rolled out 2026-12-05).

## Re-check after every upstream sync

1. `git merge-base --is-ancestor <fork-commit> upstream/main` and grep for the equivalent change.
2. Copy the fork's regression tests into a worktree of pristine upstream: a test that passes there
   means upstream fixed it; drop the commit.
3. CI-exact per `.github/workflows/ci.yml` on every Node version of the matrix:
   `npm ci`, `npm run check`, `npm run pack:check`, `npm run test:packed`,
   `npm audit --audit-level=moderate`.
4. Commit author: `plataplomo <43726571+plataplomo@users.noreply.github.com>`.
