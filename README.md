# MotorNote

**An offline-first automotive maintenance, repair, inventory and workshop management application.**

MotorNote brings vehicle ownership, factory service references, maintenance planning, repair projects, parts management and workshop records into one mobile-first workspace. Its long-term goal is to help a person prepare, perform, verify and document a repair without having to assemble instructions and purchasing information across multiple applications.

## Product principles

- **One workspace:** keep vehicle records, repair projects, tools, stock, purchasing and factory references connected.
- **Mobile first:** prioritize usable controls, readable work instructions and context-preserving navigation on iPhone Safari.
- **Offline first:** retain local records and explicitly saved evidence; distinguish offline availability from live information.
- **Evidence before execution:** distinguish original factory information, extracted candidates, reviewed facts and user-entered observations. Never invent missing specifications.
- **Owner control:** keep personal records separate from application code; preserve backups, source provenance and explicit purchasing/receiving actions.
- **Internal-first navigation:** minimize external pages. External checkout or unsupported supplier retrieval may require an explicitly chosen handoff.

## Release status

This README describes the V22 release-candidate branch, not a guarantee that every capability is available in the production deployment. V22 is in final acceptance; merging and production publication require separate approval.

| Area | Implemented capabilities in the V22 candidate |
| --- | --- |
| Garage and Mission Control | Vehicle profiles, maintenance priorities, next actions, unified navigation, capture and search |
| Maintenance | Service schedules, predictive maintenance views, service history, import and completion records |
| Repair projects | Objectives, tasks, dependencies, milestones, requirements, costs, attachments and guided phases |
| Factory manual explorer | Vehicle-scoped navigation and search, original page rendering, repair-cart handoff and reference links |
| Inventory and tools | Parts stock, tool records, reservations, consumption, ledger, consumables and replenishment |
| Procurement records | Shopping requirements, order recording, receipt review, partial receiving, historical price information |
| Factory intelligence | Protected structured evidence, procedure and diagram candidates, diagnostics, cross-references, multi-source reconciliation and review warnings |
| Offline operation | Version-pinned Garage shell, local persisted records and explicitly saved factory candidate evidence |
| Backup and recovery | Portable JSON export with referenced attachments, validated restore, safety snapshots and read-only complete-file inspection |

### Important limitations

- The initial manual corpus covers the 2006 Scion xB and 2019 Subaru Crosstrek Limited. This is not universal vehicle coverage.
- Factory intelligence is **candidate-only**. Extracted torque values, part requirements, diagram associations and diagnostic branches require review; they do not automatically authorize repair execution or modify owner records.
- Offline factory saves include structured evidence, not a complete offline copy of original manual pages, images or cross-reference partitions.
- Backup inspection validates structure, references, stock consistency and embedded attachment encoding; it does not authenticate contents or guarantee exact equivalence or successful recovery. Inspection is limited to 64 MiB. Destructive database reset is disabled.
- Repository-wide historical privacy review, live infrastructure acceptance and final mobile visual acceptance remain open. Prior removal of personal defaults does not erase older commits or deployments.
- Cross-device synchronization, app-store distribution, automatic live supplier search and illustrated printable repair packets are not shipped features.

## How the application is organized

### Garage
The Garage is the primary ownership and workshop workspace. Repair and maintenance records link to the selected vehicle. Projects connect the objective, preparation requirements, verified procedures, work progress, stock, costs and completion evidence. The guided experience is a companion to the reviewed factory procedure, not a substitute for technical judgment.

### Manual explorer
The factory manual viewer serves authorized source documents and provides navigation, search, original illustrations and links into the repair workspace. V22 adds protected, structured candidate evidence without replacing the original documents or treating extraction as independent confirmation.

### Inventory and purchasing
Stock, tools, materials, consumables, repair requirements, orders and receiving use shared records. Planning or linking a requirement does not automatically consume inventory. Purchases and receipts are reviewed and recorded through explicit workflows; the ledger tracks stock changes.

### Data protection
Owner records are stored locally using IndexedDB, with limited legacy/localStorage support. Explicit exports and safety snapshots support recovery. The service worker caches a versioned, integrity-checked application shell and does not substitute cached content for HTTP authentication failures. Local saved evidence may remain accessible on the device without a live login; shared-device privacy and cleanup matter.

## Architecture

MotorNote uses a browser-based interface and a same-origin Cloudflare Worker rather than a large client-side application framework or an always-online backend.

```text
Mobile / desktop browser
  Garage, guided repairs, inventory, manual viewer
  Local IndexedDB + portable backups
  Versioned service-worker application shell
             |
             | Same-origin requests
             v
Cloudflare Worker
  Static assets / navigation / manual document routes
  Protected candidate-corpus gateway
             |
             v
Private R2 manual and structured-evidence storage
```

Application code and synthetic fixtures belong in this repository. Owner backups, private attachments, manual-derived packs, original diagrams and secrets do not.

| Location | Responsibility |
| --- | --- |
| `public/garage.html` | Garage, maintenance, projects, inventory and guided workspace |
| `public/manuals.html` | Manual explorer |
| `public/repair-planner.js`, `public/repair-workspace.js` | Repair planning and manual handoff |
| `public/inventory-*.js` | Stock, demand, purchasing, capture and price logic |
| `public/garage-backup.js` | Portable backup, restore validation and independent inspection |
| `public/factory-*.mjs` | Candidate retrieval, storage, knowledge and reconciliation |
| `factory-corpus-gateway.mjs` | Protected, revision-pinned corpus access |
| `worker.js`, `wrangler.jsonc` | Routing, asset serving and deployment configuration |
| `scripts/` | Build, browser smoke tests and preview verification |
| `tests/` | Automated regression tests |
| `.github/workflows/deploy-cloudflare.yml` | Validation and controlled deployment |

## Development and validation

Use a supported Node.js runtime with npm; consult the GitHub Actions workflow for the pinned CI environment and browser versions.

```sh
npm run build
npm test
```

The build prepares runtime assets, including the PDF-reader dependencies and versioned offline shell. Unit tests run with Node's test runner.

The CI workflow additionally installs pinned Playwright dependencies, builds a pinned recovery fixture and runs the Garage smoke suite in Chromium and WebKit. The browser suite requires that recovery fixture and its environment variable; use the workflow as the authoritative setup procedure rather than running the smoke script without its prerequisites.

Private R2 and Access configuration are required for live manual and corpus retrieval. Synthetic tests are not a substitute for live infrastructure or real-device acceptance.

### Release governance

1. Inspect the current branch, open pull requests and CI results before making changes.
2. Work on a feature branch and validate through the existing isolated preview workflow.
3. Investigate failures and correct them on the branch; do not weaken regression assertions merely to get a green build.
4. Verify mobile behavior, offline persistence, backups and protected-data boundaries.
5. Merge only with explicit approval.
6. Publish production only with separate explicit approval using the controlled manual workflow from `main` and its production environment.

Do not deploy a replacement Worker directly from a local shell or enable automatic production deployments. Do not delete branches, repositories, owner records or historical data as incidental cleanup.

## Security, privacy and source rights

- Protect application, manual and preview routes using the intended Access policies; never expose the manual bucket publicly.
- Candidate corpus access validates signed Access assertions, pins a corpus revision, allows only manifest-listed objects, verifies object hashes and denies unauthorized retrieval.
- Original manual documents use a restricted rendering context; do not enable embedded scripts or treat retrieved text as executable code.
- Keep credentials in the appropriate secret/configuration stores, not in documentation or source.
- Use synthetic fixtures for tests and diagnostics. Do not commit personal VINs, mileage, records or attachments.
- Private storage or access control does not confer redistribution rights. Obtain appropriate authorization for manual content, images, data feeds and commercial distribution.

## Product roadmap

The following are planned capabilities, not current release claims. Version numbers represent proposed development boundaries.

| Version | Goal | Acceptance requirements |
| --- | --- | --- |
| V22 | Factory intelligence and hardening | Complete privacy, infrastructure and mobile acceptance; preserve candidate-only restrictions and existing records |
| V23 | Complete repair intelligence | Exact parts, fitment and tool sizes; preparation-first instructions; verified original illustrations and specifications; beginner-friendly steps; quality checks; complete printable repair packet |
| V24 | Internal procurement intelligence | In-app web research and normalized quotes, local supplier comparisons, emergency/economy/quality ranking, explainable recommendations, explicit ordering and receiving |
| V25 | Offline supplier and service network | Shared local directory, online discovery, saved contacts and quotes, offline emergency sourcing, freshness indicators, and emergency resources in printed packets |

The first proposed complete repair-packet acceptance case is a combined alternator and drive-belt replacement for the 2006 Scion xB. Fitment variants, applicable service bulletins, socket sizes and technical specifications must be resolved with evidence rather than guessed.

Future procurement research should use permitted retrieval through a controlled same-origin service, avoid unnecessary paid automotive pricing APIs, retain provenance and unknown values, and minimize external navigation. Live prices and stock cannot be assumed when offline. Supplier contact records should remain locally accessible, with last-verified timestamps, user notes and manual quote capture.

See [the V22 implementation and follow-on requirements](docs/v22-factory-intelligence.md) for the detailed acceptance history, release risks and roadmap.

---

MotorNote is currently a developing automotive ownership and workshop application. No public app-store release or software/content redistribution license is asserted by this README.
